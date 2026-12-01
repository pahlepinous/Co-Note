import { beforeEach, describe, expect, it, vi } from 'vitest';

const docMock = vi.fn(() => ({ id: 'src-auto' }));
const collectionMock = vi.fn(() => ({ doc: docMock }));
const setDocMock = vi.fn();
const updateProfileMock = vi.fn();

vi.mock('firebase/firestore', () => ({
  collection: collectionMock,
  doc: docMock,
  onSnapshot: vi.fn(),
  orderBy: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  setDoc: setDocMock,
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
}));

vi.mock('firebase/auth', () => ({
  updateProfile: updateProfileMock,
}));

vi.mock('@/lib/firebase/config', () => ({
  auth: { currentUser: { uid: 'user-1', getIdToken: vi.fn(async () => 'tok-1') } },
  db: {},
}));

describe('client source & avatar Supabase uploads + AbortSignal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('uploadAndProcessSource uploads via signed URL to Supabase, processes, and supports stages', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            signedUploadUrl: 'https://supa.test/upload/sign/CoNote/sources-temp/nb/u/s/a.pdf?token=t',
            storagePath: 'sources-temp/nb/u/s/a.pdf',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response('{"Key":"CoNote/..."}', { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            sourceId: 'src-auto',
            sourceType: 'pdf',
            storageDeleted: true,
            pointsUsed: 0,
            chunkCount: 3,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const { uploadAndProcessSource } = await import('../sources');
    const stages: string[] = [];
    const file = new File(['%PDF-1.4'], 'modul.pdf', { type: 'application/pdf' });

    const result = await uploadAndProcessSource({
      notebookId: 'nb-1',
      uid: 'user-1',
      file,
      idToken: 'tok-1',
      onStage: (s) => stages.push(s),
    });

    expect(result.sourceId).toBe('src-auto');
    expect(stages).toEqual(['uploading', 'transcribing', 'cleaning', 'done']);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/storage/upload-url',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://supa.test/upload/sign/CoNote/sources-temp/nb/u/s/a.pdf?token=t',
      expect.objectContaining({ method: 'PUT' }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/sources/process',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('aborts in-flight upload cleanly with AbortError and triggers temp cleanup when aborted after signed PUT', async () => {
    const ac = new AbortController();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            signedUploadUrl: 'https://supa.test/sign?token=t',
            storagePath: 'sources-temp/nb/u/s/a.pdf',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockImplementationOnce(async (_url, init) => {
        const sig = init?.signal as AbortSignal | undefined;
        ac.abort();
        if (sig?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        return new Response('{}', { status: 200 });
      })
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const { uploadAndProcessSource } = await import('../sources');
    const file = new File(['%PDF-1.4'], 'modul.pdf', { type: 'application/pdf' });

    await expect(
      uploadAndProcessSource({
        notebookId: 'nb-1',
        uid: 'user-1',
        file,
        idToken: 'tok-1',
        signal: ac.signal,
      }),
    ).rejects.toThrow(/aborted|dibatalkan/i);

    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      '/api/storage/upload-url',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('maps Supabase HTTP 400 EntityTooLarge and HTTP 413 errors cleanly on PUT without hanging', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            signedUploadUrl: 'https://supa.test/sign?token=t',
            storagePath: 'sources-temp/nb/u/s/a.pdf',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            statusCode: '413',
            error: 'Payload too large',
            message: 'The object exceeded the maximum allowed size',
            code: 'EntityTooLarge',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const { uploadAndProcessSource, SourceProcessError } = await import('../sources');
    const file = new File(['%PDF-1.4'], 'huge.pdf', { type: 'application/pdf' });

    await expect(
      uploadAndProcessSource({
        notebookId: 'nb-1',
        uid: 'user-1',
        file,
        idToken: 'tok-1',
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof SourceProcessError &&
        err.status === 413 &&
        err.message.includes('10 MB'),
    );
  });

  it('rejects files larger than 10 MB before hitting upload APIs', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { uploadAndProcessSource } = await import('../sources');
    const oversized = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'oversized.pdf', {
      type: 'application/pdf',
    });

    await expect(
      uploadAndProcessSource({
        notebookId: 'nb-1',
        uid: 'user-1',
        file: oversized,
        idToken: 'tok-1',
      }),
    ).rejects.toThrow(/10 MB/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('exports shared avatar validation constants and uploads avatar via /api/storage/upload', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ url: '/api/storage/media?path=avatars%2Fu1&v=1&sig=x' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { ALLOWED_AVATAR_MIME_TYPES, MAX_AVATAR_BYTES, uploadAvatar } = await import(
      '../storage'
    );
    expect(ALLOWED_AVATAR_MIME_TYPES.has('image/webp')).toBe(true);
    expect(MAX_AVATAR_BYTES).toBe(5 * 1024 * 1024);

    const avatarFile = new File(['img'], 'me.webp', { type: 'image/webp' });
    const ac = new AbortController();
    const url = await uploadAvatar('user-1', avatarFile, {
      idToken: 'tok-1',
      signal: ac.signal,
    });

    expect(url).toBe('/api/storage/media?path=avatars%2Fu1&v=1&sig=x');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/storage/upload',
      expect.objectContaining({ method: 'POST', signal: expect.any(AbortSignal) }),
    );
  });
});
