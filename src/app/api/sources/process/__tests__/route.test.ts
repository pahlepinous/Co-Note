import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_SOURCE_FILE_SIZE_BYTES } from '@/types';

const verifyAuthTokenMock = vi.fn();
const extractSourceFromFileMock = vi.fn();
const extractSourceFromUrlMock = vi.fn();
const estimateMediaDurationSecondsMock = vi.fn();
const reservePointsMock = vi.fn();
const refundReservedPointsMock = vi.fn();
const settleReservedPointsMock = vi.fn();

const downloadStorageObjectMock = vi.fn();
const deleteStorageObjectsMock = vi.fn();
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

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'SERVER_TS' },
}));
vi.mock('@/lib/firebase/admin', () => ({
  adminDb: adminDbMock,
}));
vi.mock('@/lib/supabase/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/storage')>();
  return {
    ...actual,
    downloadStorageObject: downloadStorageObjectMock,
    deleteStorageObjects: deleteStorageObjectsMock,
  };
});
vi.mock('@/lib/firebase/verify-token', () => ({ verifyAuthToken: verifyAuthTokenMock }));
vi.mock('@/lib/firebase/admin-points', () => ({
  reservePoints: reservePointsMock,
  refundReservedPoints: refundReservedPointsMock,
  settleReservedPoints: settleReservedPointsMock,
}));
vi.mock('@/lib/sources/transcribe', () => ({
  detectSourceType: vi.fn((mime: string) => (mime.startsWith('audio/') ? 'audio' : 'pdf')),
  estimateMediaDurationSeconds: estimateMediaDurationSecondsMock,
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
    downloadStorageObjectMock.mockResolvedValue({
      buffer: Buffer.from('mock-pdf'),
      size: 1024,
      contentType: 'application/pdf',
    });
    deleteStorageObjectsMock.mockResolvedValue(undefined);
    sourceSetMock.mockResolvedValue(undefined);
    estimateMediaDurationSecondsMock.mockReturnValue(null);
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
    expect(deleteStorageObjectsMock).not.toHaveBeenCalled();
  });

  it('returns 413 when uploaded object exceeds 10 MB and still deletes temp Storage file', async () => {
    downloadStorageObjectMock.mockResolvedValueOnce({
      buffer: Buffer.alloc(0),
      size: MAX_SOURCE_FILE_SIZE_BYTES + 1,
      contentType: 'application/pdf',
    });
    const { POST } = await import('../route');
    const res = await POST(
      makeRequest({
        notebookId: 'nb-1',
        sourceId: 'src-1',
        storagePath: 'sources-temp/nb-1/user-1/src-1/big.pdf',
      }),
    );

    expect(res.status).toBe(413);
    const data = await res.json();
    expect(data.error).toMatch(/10 MB/);
    expect(deleteStorageObjectsMock).toHaveBeenCalledWith([
      'sources-temp/nb-1/user-1/src-1/big.pdf',
    ]);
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
    expect(deleteStorageObjectsMock).toHaveBeenCalledWith([
      'sources-temp/nb-1/user-1/src-1/modul.pdf',
    ]);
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
    expect(deleteStorageObjectsMock).toHaveBeenCalledWith([
      'sources-temp/nb-1/user-1/src-1/corrupt.pdf',
    ]);
  });

  it('maps AiServiceError 503 cleanly and still deletes temp Storage file in finally', async () => {
    const { AiServiceError } = await import('@/lib/ai/gemini-client');
    extractSourceFromFileMock.mockRejectedValueOnce(
      new AiServiceError('Layanan AI sedang sibuk. Coba lagi sebentar.', 503, 'AI_UNAVAILABLE'),
    );
    const { POST } = await import('../route');
    const res = await POST(
      makeRequest({
        notebookId: 'nb-1',
        sourceId: 'src-1',
        fileName: 'scan.pdf',
        mimeType: 'application/pdf',
        storagePath: 'sources-temp/nb-1/user-1/src-1/scan.pdf',
      }),
    );

    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.code).toBe('AI_UNAVAILABLE');
    expect(deleteStorageObjectsMock).toHaveBeenCalledWith([
      'sources-temp/nb-1/user-1/src-1/scan.pdf',
    ]);
  });

  it('rejects invalid notebookId/sourceId with 400 and enforces server-measured duration + refunds on persistence failure', async () => {
    const { POST } = await import('../route');
    const badIdRes = await POST(
      makeRequest({ notebookId: 'nb-1/evil', url: 'https://example.com' }),
    );
    expect(badIdRes.status).toBe(400);

    const reservation = {
      amount: 1,
      spentDaily: 1,
      spentBonus: 0,
      balance: { totalPoints: 29 },
    };
    estimateMediaDurationSecondsMock.mockReturnValueOnce(3600);
    reservePointsMock.mockResolvedValueOnce({ ok: true, reservation });
    extractSourceFromFileMock.mockResolvedValueOnce({
      sourceType: 'audio',
      content: 'Transkrip audio panjang',
      contentChunks: ['Transkrip audio panjang'],
      metadata: { fileSize: 2048, mimeType: 'audio/wav' },
    });
    sourceSetMock.mockRejectedValueOnce(new Error('Firestore write failed'));

    const res = await POST(
      makeRequest({
        notebookId: 'nb-1',
        sourceId: 'src-2',
        fileName: 'long.wav',
        mimeType: 'audio/wav',
        storagePath: 'sources-temp/nb-1/user-1/src-2/long.wav',
        durationSeconds: 0,
      }),
    );

    expect(res.status).toBe(422);
    expect(reservePointsMock).toHaveBeenCalledWith('user-1', 1);
    expect(refundReservedPointsMock).toHaveBeenCalledWith('user-1', reservation);
    expect(settleReservedPointsMock).not.toHaveBeenCalled();
  });
});
