import { beforeEach, describe, expect, it, vi } from 'vitest';

const verifyAuthTokenMock = vi.fn();
const recursiveDeleteMock = vi.fn().mockResolvedValue(undefined);
const docGetMock = vi.fn();
const deleteStorageObjectsMock = vi.fn().mockResolvedValue(undefined);
const listStoragePathsMock = vi.fn().mockResolvedValue(['studio-audio/nb-1/out-1.wav']);

const notebookRefObj = { id: 'nb-1', kind: 'notebookRef' };

vi.mock('@/lib/firebase/admin', () => ({
  adminDb: {
    collection: vi.fn(() => ({
      doc: vi.fn((id: string) => ({ ...notebookRefObj, id, get: docGetMock })),
    })),
    recursiveDelete: recursiveDeleteMock,
  },
}));

vi.mock('@/lib/firebase/verify-token', () => ({
  verifyAuthToken: verifyAuthTokenMock,
}));

vi.mock('@/lib/supabase/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/storage')>();
  return {
    ...actual,
    deleteStorageObjects: deleteStorageObjectsMock,
    listStoragePaths: listStoragePathsMock,
  };
});

describe('DELETE /api/notebooks/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    verifyAuthTokenMock.mockResolvedValue({ uid: 'owner-1' });
    docGetMock.mockResolvedValue({
      exists: true,
      data: () => ({ ownerId: 'owner-1' }),
    });
  });

  it('returns 401 unauthenticated, 403 for non-owner, and calls recursiveDelete for owner', async () => {
    const { DELETE } = await import('../route');

    verifyAuthTokenMock.mockResolvedValueOnce(null);
    const unauthRes = await DELETE(new Request('http://localhost/api/notebooks/nb-1', { method: 'DELETE' }), {
      params: Promise.resolve({ id: 'nb-1' }),
    });
    expect(unauthRes.status).toBe(401);

    docGetMock.mockResolvedValueOnce({
      exists: true,
      data: () => ({ ownerId: 'other-owner' }),
    });
    const forbiddenRes = await DELETE(
      new Request('http://localhost/api/notebooks/nb-1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer tok' },
      }),
      { params: Promise.resolve({ id: 'nb-1' }) },
    );
    expect(forbiddenRes.status).toBe(403);
    expect(recursiveDeleteMock).not.toHaveBeenCalled();

    docGetMock.mockResolvedValueOnce({
      exists: true,
      data: () => ({
        ownerId: 'owner-1',
        coverValue: '/api/storage/media?path=notebook-covers%2Fowner-1%2Fnb-1-99.webp&sig=abc',
      }),
    });

    const okRes = await DELETE(
      new Request('http://localhost/api/notebooks/nb-1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer tok' },
      }),
      { params: Promise.resolve({ id: 'nb-1' }) },
    );
    expect(okRes.status).toBe(200);
    expect(recursiveDeleteMock).toHaveBeenCalledWith(expect.objectContaining({ id: 'nb-1' }));
    expect(listStoragePathsMock).toHaveBeenCalledWith('studio-audio/nb-1');
    expect(deleteStorageObjectsMock).toHaveBeenCalledWith([
      'notebook-covers/nb-1.webp',
      'notebook-covers/owner-1/nb-1-99.webp',
      'studio-audio/nb-1/out-1.wav',
    ]);
  });
});
