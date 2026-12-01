import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORIGINAL_ENV = { ...process.env };

describe('supabase storage helper', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    process.env = {
      ...ORIGINAL_ENV,
      SUPABASE_URL: 'https://demo-project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_key_123',
      SUPABASE_STORAGE_BUCKET: 'CoNote',
    };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('throws clear error when Supabase env vars are missing', async () => {
    delete process.env.SUPABASE_URL;
    const { createSignedUploadUrl } = await import('../storage');
    await expect(createSignedUploadUrl('avatars/u1')).rejects.toThrow(/SUPABASE_URL/i);
  });

  it('signs and verifies public-display media paths for avatars, notebook-covers, and studio-audio', async () => {
    const { buildSignedMediaUrl, verifyMediaPathSignature } = await import('../storage');

    const avatarUrl = buildSignedMediaUrl('avatars/user-1', '123');
    const parsed = new URL(avatarUrl, 'http://localhost');
    expect(parsed.pathname).toBe('/api/storage/media');
    expect(parsed.searchParams.get('path')).toBe('avatars/user-1');
    const sig = parsed.searchParams.get('sig') ?? '';
    expect(sig.length).toBeGreaterThan(16);

    expect(verifyMediaPathSignature('avatars/user-1', sig)).toBe(true);
    expect(verifyMediaPathSignature('avatars/user-2', sig)).toBe(false);
    expect(verifyMediaPathSignature('avatars/user-1', 'tampered')).toBe(false);

    const studioUrl = buildSignedMediaUrl('studio-audio/nb-1/out-1.wav');
    const studioParsed = new URL(studioUrl, 'http://localhost');
    const studioSig = studioParsed.searchParams.get('sig') ?? '';
    expect(verifyMediaPathSignature('studio-audio/nb-1/out-1.wav', studioSig)).toBe(true);

    expect(() => buildSignedMediaUrl('sources-temp/nb/u1/s1/a.pdf')).toThrow(/prefix|tidak diizinkan/i);
    expect(() => buildSignedMediaUrl('avatars/../secret')).toThrow();
    expect(verifyMediaPathSignature('sources-temp/nb/u1/s1/a.pdf', sig)).toBe(false);
  });

  it('creates signed upload URL and forwards AbortSignal', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ url: '/object/upload/sign/CoNote/sources-temp/a.pdf?token=tok-1' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { createSignedUploadUrl } = await import('../storage');
    const ac = new AbortController();
    const res = await createSignedUploadUrl('sources-temp/a.pdf', {
      upsert: true,
      signal: ac.signal,
    });

    expect(res.storagePath).toBe('sources-temp/a.pdf');
    expect(res.signedUploadUrl).toBe(
      'https://demo-project.supabase.co/storage/v1/object/upload/sign/CoNote/sources-temp/a.pdf?token=tok-1',
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://demo-project.supabase.co/storage/v1/object/upload/sign/CoNote/sources-temp/a.pdf',
      expect.objectContaining({
        method: 'POST',
        signal: ac.signal,
        headers: expect.objectContaining({
          apikey: 'sb_secret_test_key_123',
          Authorization: 'Bearer sb_secret_test_key_123',
          'x-upsert': 'true',
        }),
      }),
    );
  });

  it('downloads authenticated object bytes and deletes temp objects', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(Buffer.from('pdf-bytes'), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf', 'Content-Length': '9' },
        }),
      )
      .mockResolvedValueOnce(new Response('[]', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const { downloadStorageObject, deleteStorageObjects } = await import('../storage');
    const dl = await downloadStorageObject('sources-temp/a.pdf');
    expect(dl.buffer.toString()).toBe('pdf-bytes');
    expect(dl.contentType).toBe('application/pdf');
    expect(dl.size).toBe(9);

    await deleteStorageObjects(['sources-temp/a.pdf']);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://demo-project.supabase.co/storage/v1/object/CoNote',
      expect.objectContaining({
        method: 'DELETE',
        body: JSON.stringify({ prefixes: ['sources-temp/a.pdf'] }),
      }),
    );
  });

  it('lists objects under a storage prefix', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify([
          { name: 'out-1.wav', id: '1' },
          { name: 'nested', id: null },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { listStoragePaths } = await import('../storage');
    const paths = await listStoragePaths('studio-audio/nb-1');
    expect(paths).toEqual(['studio-audio/nb-1/out-1.wav']);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://demo-project.supabase.co/storage/v1/object/list/CoNote',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ prefix: 'studio-audio/nb-1/', limit: 100 }),
      }),
    );
  });

  it('forwards Range header to Supabase when downloading byte slices', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(Buffer.from('0123'), {
        status: 206,
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Length': '4',
          'Content-Range': 'bytes 0-3/10',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { downloadStorageObject } = await import('../storage');
    const slice = await downloadStorageObject('studio-audio/nb-1/a.wav', undefined, 'bytes=0-3');
    expect(slice.status).toBe(206);
    expect(slice.contentRange).toBe('bytes 0-3/10');
    expect(slice.buffer.toString()).toBe('0123');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://demo-project.supabase.co/storage/v1/object/authenticated/CoNote/studio-audio/nb-1/a.wav',
      expect.objectContaining({
        headers: expect.objectContaining({ Range: 'bytes=0-3' }),
      }),
    );
  });
});
