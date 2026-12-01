import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockAuth,
  mockDb,
  mockTimestamp,
  collectionMock,
  docMock,
  updateDocMock,
  writeBatchMock,
  batchSetMock,
  batchUpdateMock,
  batchDeleteMock,
  batchCommitMock,
  serverTimestampMock,
  arrayUnionMock,
  arrayRemoveMock,
} = vi.hoisted(() => {
  const dbObj = { type: 'firestore' };
  const tsObj = { _methodName: 'serverTimestamp' };
  const batchSet = vi.fn();
  const batchUpdate = vi.fn();
  const batchDelete = vi.fn();
  const batchCommit = vi.fn().mockResolvedValue(undefined);

  return {
    mockAuth: {
      currentUser: {
        getIdToken: vi.fn().mockResolvedValue('mock-id-token'),
      },
    },
    mockDb: dbObj,
    mockTimestamp: tsObj,
    collectionMock: vi.fn((_db: unknown, ...segments: string[]) => ({
      path: segments.join('/'),
    })),
    docMock: vi.fn((_parent: unknown, ...segments: string[]) => {
      if (segments.length === 0) {
        return { path: 'notebooks/nb-generated', id: 'nb-generated' };
      }
      return {
        path: segments.join('/'),
        id: segments[segments.length - 1],
      };
    }),
    updateDocMock: vi.fn().mockResolvedValue(undefined),
    batchSetMock: batchSet,
    batchUpdateMock: batchUpdate,
    batchDeleteMock: batchDelete,
    batchCommitMock: batchCommit,
    writeBatchMock: vi.fn(() => ({
      set: batchSet,
      update: batchUpdate,
      delete: batchDelete,
      commit: batchCommit,
    })),
    serverTimestampMock: vi.fn(() => tsObj),
    arrayUnionMock: vi.fn((...items: unknown[]) => ({ _op: 'arrayUnion', items })),
    arrayRemoveMock: vi.fn((...items: unknown[]) => ({ _op: 'arrayRemove', items })),
  };
});

vi.mock('firebase/firestore', () => ({
  collection: collectionMock,
  doc: docMock,
  updateDoc: updateDocMock,
  writeBatch: writeBatchMock,
  serverTimestamp: serverTimestampMock,
  arrayUnion: arrayUnionMock,
  arrayRemove: arrayRemoveMock,
}));

vi.mock('../config', () => ({
  auth: mockAuth,
  db: mockDb,
}));

import {
  createNotebook,
  renameNotebook,
  updateNotebookCover,
  inviteFriendToNotebook,
  leaveNotebook,
  deleteNotebook,
} from '../notebooks';

describe('notebooks service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('createNotebook', () => {
    it('rejects empty or whitespace-only title', async () => {
      await expect(
        createNotebook(
          { uid: 'owner-1', displayName: 'Andi', avatarUrl: null },
          '   ',
          'Catatan kuliah',
        ),
      ).rejects.toThrow();

      expect(writeBatchMock).not.toHaveBeenCalled();
    });

    it('creates notebook doc with ownerId in memberIds and owner member doc in a writeBatch', async () => {
      const id = await createNotebook(
        { uid: 'owner-1', displayName: 'Andi', avatarUrl: 'https://img/andi.png' },
        '  Algoritma Lanjut  ',
        '  Ringkasan materi minggu 1  ',
      );

      expect(id).toBe('nb-generated');
      expect(writeBatchMock).toHaveBeenCalledWith(mockDb);
      expect(batchSetMock).toHaveBeenCalledWith(
        { path: 'notebooks/nb-generated', id: 'nb-generated' },
        {
          title: 'Algoritma Lanjut',
          description: 'Ringkasan materi minggu 1',
          ownerId: 'owner-1',
          memberIds: ['owner-1'],
          coverType: 'preset',
          coverValue: 'cobalt',
          createdAt: mockTimestamp,
          updatedAt: mockTimestamp,
        },
      );
      expect(batchSetMock).toHaveBeenCalledWith(
        { path: 'notebooks/nb-generated/members/owner-1', id: 'owner-1' },
        {
          role: 'owner',
          joinedAt: mockTimestamp,
          displayName: 'Andi',
          avatarUrl: 'https://img/andi.png',
        },
      );
      expect(batchCommitMock).toHaveBeenCalledTimes(1);
    });

    it('stores explicit cover preset or trimmed image URL when provided', async () => {
      await createNotebook(
        { uid: 'owner-1', displayName: 'Andi', avatarUrl: null },
        'Basis Data',
        'Normalisasi',
        { coverType: 'image', coverValue: '  https://cdn.example/cover.png  ' },
      );

      expect(batchSetMock).toHaveBeenCalledWith(
        { path: 'notebooks/nb-generated', id: 'nb-generated' },
        expect.objectContaining({
          coverType: 'image',
          coverValue: 'https://cdn.example/cover.png',
        }),
      );
    });

    it('rejects invalid cover preset without writing to Firestore', async () => {
      await expect(
        createNotebook(
          { uid: 'owner-1', displayName: 'Andi', avatarUrl: null },
          'Jaringan Komputer',
          'TCP/IP',
          { coverType: 'preset', coverValue: 'magenta' },
        ),
      ).rejects.toThrow('Preset cover notebook tidak valid.');

      expect(writeBatchMock).not.toHaveBeenCalled();
    });
  });

  describe('renameNotebook', () => {
    it('rejects empty title', async () => {
      await expect(renameNotebook('nb-1', '   ')).rejects.toThrow();
      expect(updateDocMock).not.toHaveBeenCalled();
    });

    it('updates title and optional description with updatedAt', async () => {
      await renameNotebook('nb-1', '  Struktur Data  ', '  Bab 1-4  ');

      expect(updateDocMock).toHaveBeenCalledWith(
        { path: 'notebooks/nb-1', id: 'nb-1' },
        {
          title: 'Struktur Data',
          description: 'Bab 1-4',
          updatedAt: mockTimestamp,
        },
      );
    });
  });

  describe('updateNotebookCover', () => {
    it('rejects empty notebook id', async () => {
      await expect(
        updateNotebookCover('   ', { coverType: 'preset', coverValue: 'emerald' }),
      ).rejects.toThrow('ID notebook tidak boleh kosong.');
      expect(updateDocMock).not.toHaveBeenCalled();
    });

    it('rejects empty image URL', async () => {
      await expect(
        updateNotebookCover('nb-1', { coverType: 'image', coverValue: '   ' }),
      ).rejects.toThrow('URL cover notebook tidak boleh kosong.');
      expect(updateDocMock).not.toHaveBeenCalled();
    });

    it('updates coverType, coverValue, and updatedAt', async () => {
      await updateNotebookCover('  nb-1  ', {
        coverType: 'preset',
        coverValue: 'emerald',
      });

      expect(updateDocMock).toHaveBeenCalledWith(
        { path: 'notebooks/nb-1', id: 'nb-1' },
        {
          coverType: 'preset',
          coverValue: 'emerald',
          updatedAt: mockTimestamp,
        },
      );
    });
  });

  describe('inviteFriendToNotebook', () => {
    it('adds friend uid to memberIds via arrayUnion and writes collaborator member doc in a writeBatch', async () => {
      await inviteFriendToNotebook('nb-1', {
        uid: 'friend-2',
        displayName: 'Budi',
        avatarUrl: null,
      });

      expect(writeBatchMock).toHaveBeenCalledWith(mockDb);
      expect(arrayUnionMock).toHaveBeenCalledWith('friend-2');
      expect(batchUpdateMock).toHaveBeenCalledWith(
        { path: 'notebooks/nb-1', id: 'nb-1' },
        {
          memberIds: { _op: 'arrayUnion', items: ['friend-2'] },
          updatedAt: mockTimestamp,
        },
      );
      expect(batchSetMock).toHaveBeenCalledWith(
        { path: 'notebooks/nb-1/members/friend-2', id: 'friend-2' },
        {
          role: 'collaborator',
          joinedAt: mockTimestamp,
          displayName: 'Budi',
          avatarUrl: null,
        },
      );
      expect(batchCommitMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('leaveNotebook', () => {
    it('removes uid from memberIds via arrayRemove and deletes member doc in a writeBatch', async () => {
      await leaveNotebook('nb-1', 'friend-2');

      expect(writeBatchMock).toHaveBeenCalledWith(mockDb);
      expect(arrayRemoveMock).toHaveBeenCalledWith('friend-2');
      expect(batchUpdateMock).toHaveBeenCalledWith(
        { path: 'notebooks/nb-1', id: 'nb-1' },
        {
          memberIds: { _op: 'arrayRemove', items: ['friend-2'] },
          updatedAt: mockTimestamp,
        },
      );
      expect(batchDeleteMock).toHaveBeenCalledWith({
        path: 'notebooks/nb-1/members/friend-2',
        id: 'friend-2',
      });
      expect(batchCommitMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('deleteNotebook', () => {
    it('calls DELETE /api/notebooks/[id] with Bearer token and throws server error on failure', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ok: true }), { status: 200 }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ error: 'Hanya pemilik notebook yang dapat menghapus notebook ini.' }),
            { status: 403 },
          ),
        );

      await deleteNotebook('nb-1');

      expect(fetchSpy).toHaveBeenCalledWith('/api/notebooks/nb-1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer mock-id-token' },
      });

      await expect(deleteNotebook('nb-1')).rejects.toThrow(
        'Hanya pemilik notebook yang dapat menghapus notebook ini.',
      );
      fetchSpy.mockRestore();
    });
  });
});
