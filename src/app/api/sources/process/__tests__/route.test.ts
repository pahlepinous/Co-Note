import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_SOURCE_FILE_SIZE_BYTES } from '@/types';

const verifyAuthTokenMock = vi.fn();
const extractSourceFromFileMock = vi.fn();
const extractSourceFromUrlMock = vi.fn();
const requireAvailablePointsMock = vi.fn();
const deductPointsMock = vi.fn();

const fileMetadataMock = vi.fn();
const fileDownloadMock = vi.fn();
const fileDeleteMock = vi.fn();
const sourceSetMock = vi.fn();

const adminDbMock = {
  collection: vi.fn(() => ({
    doc: vi.fn(() => ({
      get: vi.fn(async () => ({
        exists: true,
        data: () => ({ memberIds: ['user-1'] }),
      })),
      collection: vi.fn(() => ({
        doc: vi.fn(() => ({
          id: 'src-new',
          set: sourceSetMock,
        })),
      })),
    })),
  })),
};

const adminStorageMock = {
  bucket: vi.fn(() => ({
    file: vi.fn(() => ({
      getMetadata: fileMetadataMock,
      download: fileDownloadMock,
      delete: fileDeleteMock,
    })),
  })),
};

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'SERVER_TS' },
}));
vi.mock('@/lib/firebase/admin', () => ({
  adminDb: adminDbMock,
  adminStorage: adminStorageMock,
}));
vi.mock('@/lib/firebase/verify-token', () => ({ verifyAuthToken: verifyAuthTokenMock }));
vi.mock('@/lib/firebase/admin-points', () => ({
  requireAvailablePoints: requireAvailablePointsMock,
  deductPoints: deductPointsMock,
}));
vi.mock('@/lib/sources/transcribe', () => ({
  detectSourceType: vi.fn(() => 'pdf'),
  extractSourceFromFile: extractSourceFromFileMock,
  extractSourceFromUrl: extractSourceFromUrlMock,
}));

function makeRequest(body: Record<string, unknown>) {
  return new Request('http://localhost/api/sources/process', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/sources/process', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    verifyAuthTokenMock.mockResolvedValue({ uid: 'user-1' });
    fileMetadataMock.mockResolvedValue([{ size: 1024 }]);
    fileDownloadMock.mockResolvedValue([Buffer.from('mock-pdf')]);
    fileDeleteMock.mockResolvedValue(undefined);
    sourceSetMock.mockResolvedValue(undefined);
  });

  it('returns 401 when unauthenticated', async () => {
    verifyAuthTokenMock.mockResolvedValueOnce(null);
    const { POST } = await import('../route');
    const res = await POST(makeRequest({ notebookId: 'nb-1', url: 'https://example.com' }));
    expect(res.status).toBe(401);
  });

  it('rejects storagePath outside the user scoped prefix or with traversal', async () => {
    const { POST } = await import('../route');
    const res = await POST(
      makeRequest({
        notebookId: 'nb-1',
        storagePath: 'sources-temp/nb-1/user-2/../secret.pdf',
      }),
    );

    expect(res.status).toBe(400);
    expect(fileDeleteMock).not.toHaveBeenCalled();
  });

  it('returns 413 when uploaded object exceeds 50 MB and still deletes temp Storage file', async () => {
    fileMetadataMock.mockResolvedValueOnce([{ size: MAX_SOURCE_FILE_SIZE_BYTES + 1 }]);
    const { POST } = await import('../route');
    const res = await POST(
      makeRequest({
        notebookId: 'nb-1',
        sourceId: 'src-1',
        storagePath: 'sources-temp/nb-1/user-1/src-1/big.pdf',
      }),
    );

    expect(res.status).toBe(413);
    expect(fileDeleteMock).toHaveBeenCalledWith({ ignoreNotFound: true });
    expect(sourceSetMock).not.toHaveBeenCalled();
  });

  it('saves extracted text-only doc and deletes temp Storage file on success', async () => {
    extractSourceFromFileMock.mockResolvedValueOnce({
      sourceType: 'pdf',
      content: 'Teks hasil ekstraksi PDF',
      contentChunks: ['Teks hasil ekstraksi PDF'],
      metadata: { fileSize: 1024, mimeType: 'application/pdf', pageCount: 3 },
    });

    const { POST } = await import('../route');
    const res = await POST(
      makeRequest({
        notebookId: 'nb-1',
        sourceId: 'src-1',
        fileName: 'modul.pdf',
        mimeType: 'application/pdf',
        storagePath: 'sources-temp/nb-1/user-1/src-1/modul.pdf',
      }),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.storageDeleted).toBe(true);
    expect(sourceSetMock).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Teks hasil ekstraksi PDF',
        storagePath: null,
        storageDeleted: true,
        status: 'ready',
      }),
    );
    expect(fileDeleteMock).toHaveBeenCalledWith({ ignoreNotFound: true });
  });

  it('still deletes temp Storage file in finally when transcription throws (422)', async () => {
    extractSourceFromFileMock.mockRejectedValueOnce(new Error('File rusak'));
    const { POST } = await import('../route');
    const res = await POST(
      makeRequest({
        notebookId: 'nb-1',
        sourceId: 'src-1',
        fileName: 'corrupt.pdf',
        mimeType: 'application/pdf',
        storagePath: 'sources-temp/nb-1/user-1/src-1/corrupt.pdf',
      }),
    );

    expect(res.status).toBe(422);
    expect(fileDeleteMock).toHaveBeenCalledWith({ ignoreNotFound: true });
  });
});
