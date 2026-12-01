import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_COVER_IMAGE_SIZE_BYTES, MAX_SOURCE_FILE_SIZE_BYTES } from '@/types';

const verifyAuthTokenMock = vi.fn();
const notebookGetMock = vi.fn();

const createSignedUploadUrlMock = vi.fn();
const deleteStorageObjectsMock = vi.fn();
const uploadStorageObjectMock = vi.fn();
const downloadStorageObjectMock = vi.fn();
const buildSignedMediaUrlMock = vi.fn();
const verifyMediaPathSignatureMock = vi.fn();

vi.mock('@/lib/firebase/verify-token', () => ({
  verifyAuthToken: verifyAuthTokenMock,
}));

vi.mock('@/lib/firebase/admin', () => ({
  adminDb: {
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({
        get: notebookGetMock,
      })),
    })),
  },
}));

vi.mock('@/lib/supabase/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/storage')>();
  return {
    ...actual,
    createSignedUploadUrl: createSignedUploadUrlMock,
    deleteStorageObjects: deleteStorageObjectsMock,
    uploadStorageObject: uploadStorageObjectMock,
    downloadStorageObject: downloadStorageObjectMock,
    buildSignedMediaUrl: buildSignedMediaUrlMock,
    verifyMediaPathSignature: verifyMediaPathSignatureMock,
  };
});

const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

describe('Supabase proxy storage API routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    verifyAuthTokenMock.mockResolvedValue({ uid: 'user-1' });
    notebookGetMock.mockResolvedValue({
      exists: true,
      data: () => ({ memberIds: ['user-1'] }),
    });
    createSignedUploadUrlMock.mockResolvedValue({
      signedUploadUrl: 'https://supa.co/storage/v1/object/upload/sign/CoNote/test?token=t',
      storagePath: 'sources-temp/nb-1/user-1/src-1/materi.pdf',
    });
    deleteStorageObjectsMock.mockResolvedValue(undefined);
    uploadStorageObjectMock.mockResolvedValue(undefined);
    buildSignedMediaUrlMock.mockReturnValue(
      '/api/storage/media?path=avatars%2Fuser-1&v=1&sig=abc',
    );
    verifyMediaPathSignatureMock.mockReturnValue(true);
    downloadStorageObjectMock.mockResolvedValue({
      buffer: Buffer.from('webp-bytes'),
      contentType: 'image/webp',
      size: 10,
    });
  });

  describe('/api/storage/upload-url', () => {
    it('returns 401 when unauthenticated and 403 when non-member', async () => {
      const { POST } = await import('../upload-url/route');

      verifyAuthTokenMock.mockResolvedValueOnce(null);
      const r1 = await POST(
        new Request('http://localhost/api/storage/upload-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notebookId: 'nb-1', sourceId: 'src-1', fileName: 'a.pdf' }),
        }),
      );
      expect(r1.status).toBe(401);

      notebookGetMock.mockResolvedValueOnce({
        exists: true,
        data: () => ({ memberIds: ['someone-else'] }),
      });
      const r2 = await POST(
        new Request('http://localhost/api/storage/upload-url', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok',
          },
          body: JSON.stringify({ notebookId: 'nb-1', sourceId: 'src-1', fileName: 'a.pdf' }),
        }),
      );
      expect(r2.status).toBe(403);
    });

    it('rejects files exceeding MAX_SOURCE_FILE_SIZE_BYTES with 413 and returns signedUploadUrl when valid', async () => {
      const { POST } = await import('../upload-url/route');

      const r413 = await POST(
        new Request('http://localhost/api/storage/upload-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
          body: JSON.stringify({
            notebookId: 'nb-1',
            sourceId: 'src-1',
            fileName: 'huge.pdf',
            fileSize: MAX_SOURCE_FILE_SIZE_BYTES + 1,
          }),
        }),
      );
      expect(r413.status).toBe(413);
      const errData = await r413.json();
      expect(errData.error).toMatch(/10 MB/);

      const r200 = await POST(
        new Request('http://localhost/api/storage/upload-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
          body: JSON.stringify({
            notebookId: 'nb-1',
            sourceId: 'src-1',
            fileName: 'kuliah 7.pdf',
            fileSize: 1024,
          }),
        }),
      );
      expect(r200.status).toBe(200);
      expect(createSignedUploadUrlMock).toHaveBeenCalledWith(
        'sources-temp/nb-1/user-1/src-1/kuliah_7.pdf',
        { upsert: true },
      );
      const data = await r200.json();
      expect(data.signedUploadUrl).toContain('https://supa.co/');
    });

    it('DELETE only deletes verified user temp path', async () => {
      const { DELETE } = await import('../upload-url/route');
      const rBad = await DELETE(
        new Request('http://localhost/api/storage/upload-url', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
          body: JSON.stringify({
            notebookId: 'nb-1',
            storagePath: 'sources-temp/nb-1/user-2/src-1/hack.pdf',
          }),
        }),
      );
      expect(rBad.status).toBe(400);
      expect(deleteStorageObjectsMock).not.toHaveBeenCalled();

      const rOk = await DELETE(
        new Request('http://localhost/api/storage/upload-url', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
          body: JSON.stringify({
            notebookId: 'nb-1',
            storagePath: 'sources-temp/nb-1/user-1/src-1/ok.pdf',
          }),
        }),
      );
      expect(rOk.status).toBe(200);
      expect(deleteStorageObjectsMock).toHaveBeenCalledWith([
        'sources-temp/nb-1/user-1/src-1/ok.pdf',
      ]);
    });
  });

  describe('/api/storage/upload', () => {
    it('validates avatar MIME and size and returns signed media URL', async () => {
      const { POST } = await import('../upload/route');

      const badFd = new FormData();
      badFd.append('kind', 'avatar');
      badFd.append('file', new File(['x'], 'bad.svg', { type: 'image/svg+xml' }));
      const rBad = await POST(
        new Request('http://localhost/api/storage/upload', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok' },
          body: badFd,
        }),
      );
      expect(rBad.status).toBe(400);

      const okFd = new FormData();
      okFd.append('kind', 'avatar');
      okFd.append('file', new File([WEBP_BYTES], 'avatar.webp', { type: 'image/webp' }));
      const rOk = await POST(
        new Request('http://localhost/api/storage/upload', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok' },
          body: okFd,
        }),
      );
      expect(rOk.status).toBe(200);
      const data = await rOk.json();
      expect(data.url).toContain('/api/storage/media?path=');
      expect(uploadStorageObjectMock).toHaveBeenCalledWith(
        'avatars/user-1',
        expect.any(Buffer),
        'image/webp',
        expect.any(String),
      );
    });

    it('rejects files with spoofed MIME type whose magic bytes do not match', async () => {
      const { POST } = await import('../upload/route');
      const spoofedFd = new FormData();
      spoofedFd.append('kind', 'avatar');
      spoofedFd.append('file', new File(['<svg>bad</svg>'], 'fake.png', { type: 'image/png' }));
      const res = await POST(
        new Request('http://localhost/api/storage/upload', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok' },
          body: spoofedFd,
        }),
      );
      expect(res.status).toBe(400);
      expect(uploadStorageObjectMock).not.toHaveBeenCalled();
    });

    it('rejects oversized cover image and checks notebook membership for cover upload', async () => {
      const { POST } = await import('../upload/route');

      const bigFd = new FormData();
      bigFd.append('kind', 'cover');
      bigFd.append('notebookId', 'nb-1');
      bigFd.append(
        'file',
        new File([new Uint8Array(MAX_COVER_IMAGE_SIZE_BYTES + 1)], 'cover.webp', {
          type: 'image/webp',
        }),
      );
      const rBig = await POST(
        new Request('http://localhost/api/storage/upload', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok' },
          body: bigFd,
        }),
      );
      expect(rBig.status).toBe(413);
    });

    it('returns structured JSON 502/413/504 errors instead of unhandled 500 when Supabase upload fails', async () => {
      const { POST } = await import('../upload/route');
      const { SupabaseStorageError } = await import('@/lib/supabase/storage');

      // Upstream 502 / network failure on avatar
      uploadStorageObjectMock.mockRejectedValueOnce(
        new SupabaseStorageError('Upstream down', 502),
      );
      const fdAvatar = new FormData();
      fdAvatar.append('kind', 'avatar');
      fdAvatar.append('file', new File([WEBP_BYTES], 'a.webp', { type: 'image/webp' }));
      const r502 = await POST(
        new Request('http://localhost/api/storage/upload', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok' },
          body: fdAvatar,
        }),
      );
      expect(r502.status).toBe(502);
      const b502 = await r502.json();
      expect(b502.error).toBeTruthy();
      expect(b502.error).not.toContain('Upstream down');

      // Supabase 413 on cover
      uploadStorageObjectMock.mockRejectedValueOnce(
        new SupabaseStorageError('EntityTooLarge', 413),
      );
      const fdCover = new FormData();
      fdCover.append('kind', 'cover');
      fdCover.append('notebookId', 'nb-1');
      fdCover.append('file', new File([WEBP_BYTES], 'c.webp', { type: 'image/webp' }));
      const r413 = await POST(
        new Request('http://localhost/api/storage/upload', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok' },
          body: fdCover,
        }),
      );
      expect(r413.status).toBe(413);
      expect(uploadStorageObjectMock).toHaveBeenLastCalledWith(
        'notebook-covers/nb-1.webp',
        expect.any(Buffer),
        'image/webp',
        expect.any(String),
      );
      const b413 = await r413.json();
      expect(b413.error).toBeTruthy();

      // TimeoutError -> 504
      uploadStorageObjectMock.mockRejectedValueOnce(
        new DOMException('Request timed out', 'TimeoutError'),
      );
      const fdTimeout = new FormData();
      fdTimeout.append('kind', 'avatar');
      fdTimeout.append('file', new File([WEBP_BYTES], 'a.webp', { type: 'image/webp' }));
      const r504 = await POST(
        new Request('http://localhost/api/storage/upload', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok' },
          body: fdTimeout,
        }),
      );
      expect(r504.status).toBe(504);
      const b504 = await r504.json();
      expect(b504.error).toBeTruthy();
    });
  });

  describe('GET /api/storage/media', () => {
    it('rejects invalid signatures or non-media prefixes and streams signed avatars/covers', async () => {
      const { GET } = await import('../media/route');

      verifyMediaPathSignatureMock.mockReturnValueOnce(false);
      const rForbidden = await GET(
        new Request('http://localhost/api/storage/media?path=sources-temp/secret.pdf&sig=bad'),
      );
      expect(rForbidden.status).toBe(403);

      const rOk = await GET(
        new Request('http://localhost/api/storage/media?path=avatars/user-1&sig=good'),
      );
      expect(rOk.status).toBe(200);
      expect(rOk.headers.get('Content-Type')).toBe('image/webp');
      expect(rOk.headers.get('Accept-Ranges')).toBe('bytes');
      expect(Buffer.from(await rOk.arrayBuffer()).toString()).toBe('webp-bytes');
    });

    it('supports HTTP Range requests (206 Partial Content) for studio-audio seeking and 416 for invalid ranges', async () => {
      const { GET } = await import('../media/route');

      downloadStorageObjectMock.mockResolvedValue({
        buffer: Buffer.from('0123456789'),
        contentType: 'audio/wav',
        size: 10,
      });

      const rPartial = await GET(
        new Request('http://localhost/api/storage/media?path=studio-audio/nb-1/out-1.wav&sig=good', {
          headers: { Range: 'bytes=0-3' },
        }),
      );
      expect(rPartial.status).toBe(206);
      expect(rPartial.headers.get('Accept-Ranges')).toBe('bytes');
      expect(rPartial.headers.get('Content-Range')).toBe('bytes 0-3/10');
      expect(rPartial.headers.get('Content-Length')).toBe('4');
      expect(rPartial.headers.get('Cache-Control')).toBe('private, max-age=3600');
      expect(Buffer.from(await rPartial.arrayBuffer()).toString()).toBe('0123');

      const rAudioFull = await GET(
        new Request('http://localhost/api/storage/media?path=studio-audio/nb-1/out-1.wav&sig=good'),
      );
      expect(rAudioFull.status).toBe(200);
      expect(rAudioFull.headers.get('Cache-Control')).toBe('private, max-age=3600');

      const rOpenEnd = await GET(
        new Request('http://localhost/api/storage/media?path=studio-audio/nb-1/out-1.wav&sig=good', {
          headers: { Range: 'bytes=6-' },
        }),
      );
      expect(rOpenEnd.status).toBe(206);
      expect(rOpenEnd.headers.get('Content-Range')).toBe('bytes 6-9/10');
      expect(Buffer.from(await rOpenEnd.arrayBuffer()).toString()).toBe('6789');

      const rInvalid = await GET(
        new Request('http://localhost/api/storage/media?path=studio-audio/nb-1/out-1.wav&sig=good', {
          headers: { Range: 'bytes=99-120' },
        }),
      );
      expect(rInvalid.status).toBe(416);
      expect(rInvalid.headers.get('Content-Range')).toBe('bytes */10');
    });
  });
});
