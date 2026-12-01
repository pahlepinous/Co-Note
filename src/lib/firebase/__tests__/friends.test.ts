import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockDb,
  mockTimestamp,
  collectionMock,
  docMock,
  queryMock,
  whereMock,
  getDocsMock,
  addDocMock,
  updateDocMock,
  writeBatchMock,
  batchDeleteMock,
  batchCommitMock,
  serverTimestampMock,
  fetchMock,
} = vi.hoisted(() => {
  const dbObj = { type: 'firestore' };
  const tsObj = { _methodName: 'serverTimestamp' };
  const batchDelete = vi.fn();
  const batchCommit = vi.fn().mockResolvedValue(undefined);

  return {
    mockDb: dbObj,
    mockTimestamp: tsObj,
    collectionMock: vi.fn((_db: unknown, name: string) => ({ path: name })),
    docMock: vi.fn((_db: unknown, ...segments: string[]) => ({
      path: segments.join('/'),
      id: segments[segments.length - 1],
    })),
    queryMock: vi.fn((...args: unknown[]) => ({ args })),
    whereMock: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    getDocsMock: vi.fn(),
    addDocMock: vi.fn(),
    updateDocMock: vi.fn().mockResolvedValue(undefined),
    batchDeleteMock: batchDelete,
    batchCommitMock: batchCommit,
    writeBatchMock: vi.fn(() => ({
      delete: batchDelete,
      commit: batchCommit,
    })),
    serverTimestampMock: vi.fn(() => tsObj),
    fetchMock: vi.fn(),
  };
});

vi.stubGlobal('fetch', fetchMock);

vi.mock('firebase/firestore', () => ({
  collection: collectionMock,
  doc: docMock,
  query: queryMock,
  where: whereMock,
  getDocs: getDocsMock,
  addDoc: addDocMock,
  updateDoc: updateDocMock,
  writeBatch: writeBatchMock,
  serverTimestamp: serverTimestampMock,
}));

vi.mock('../config', () => ({
  db: mockDb,
}));

import {
  searchUserByEmail,
  sendFriendRequest,
  acceptFriendRequest,
  rejectFriendRequest,
  unfriend,
} from '../friends';

describe('friends service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('searchUserByEmail', () => {
    it('calls POST /api/friends/search with normalized email and Bearer token', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          user: {
            uid: 'user-2',
            email: 'budi@example.com',
            displayName: 'Budi',
            avatarUrl: null,
            photoURL: null,
          },
        }),
      });

      const result = await searchUserByEmail('  Budi@Example.COM ', 'tok-1');

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/friends/search',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({ Authorization: 'Bearer tok-1' }),
          body: JSON.stringify({ email: 'budi@example.com' }),
        }),
      );
      expect(result).toMatchObject({
        uid: 'user-2',
        email: 'budi@example.com',
        displayName: 'Budi',
      });
    });

    it('returns null when email/token is blank or user is not found', async () => {
      expect(await searchUserByEmail('   ', 'tok-1')).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();

      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ user: null }),
      });
      expect(await searchUserByEmail('nobody@example.com', 'tok-1')).toBeNull();
    });
  });

  describe('sendFriendRequest', () => {
    it('rejects self-request', async () => {
      await expect(sendFriendRequest('uid-1', 'uid-1')).rejects.toThrow();
      expect(addDocMock).not.toHaveBeenCalled();
    });

    it('rejects duplicate pending or accepted friendship in either direction', async () => {
      getDocsMock
        .mockResolvedValueOnce({
          docs: [{ id: 'fs-1', data: () => ({ status: 'pending' }) }],
        })
        .mockResolvedValueOnce({ docs: [] });

      await expect(sendFriendRequest('uid-1', 'uid-2')).rejects.toThrow();
      expect(addDocMock).not.toHaveBeenCalled();

      getDocsMock
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({
          docs: [{ id: 'fs-2', data: () => ({ status: 'accepted' }) }],
        });

      await expect(sendFriendRequest('uid-1', 'uid-2')).rejects.toThrow();
      expect(addDocMock).not.toHaveBeenCalled();
    });

    it('creates a pending friendship doc with optional sender snapshot', async () => {
      getDocsMock
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({ docs: [] });
      addDocMock.mockResolvedValueOnce({ id: 'fs-new' });

      const id = await sendFriendRequest('uid-1', 'uid-2', {
        displayName: 'Andi',
        avatarUrl: null,
      });

      expect(id).toBe('fs-new');
      expect(addDocMock).toHaveBeenCalledWith(
        { path: 'friendships' },
        {
          fromUid: 'uid-1',
          toUid: 'uid-2',
          status: 'pending',
          fromDisplayName: 'Andi',
          fromAvatarUrl: null,
          createdAt: mockTimestamp,
          updatedAt: mockTimestamp,
        },
      );
    });
  });

  describe('acceptFriendRequest', () => {
    it('posts friendshipId to /api/friends/accept with Bearer token', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true }),
      });

      await acceptFriendRequest('fs-1', 'tok-2');

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/friends/accept',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({ Authorization: 'Bearer tok-2' }),
          body: JSON.stringify({ friendshipId: 'fs-1' }),
        }),
      );
    });
  });

  describe('rejectFriendRequest', () => {
    it('updates friendship status to rejected', async () => {
      await rejectFriendRequest('fs-1');

      expect(updateDocMock).toHaveBeenCalledWith(
        { path: 'friendships/fs-1', id: 'fs-1' },
        { status: 'rejected', updatedAt: mockTimestamp },
      );
    });
  });

  describe('unfriend', () => {
    it('deletes both users friends entries and matching friendship docs in a batch', async () => {
      getDocsMock
        .mockResolvedValueOnce({
          docs: [{ id: 'fs-1', data: () => ({ fromUid: 'uid-1', toUid: 'uid-2' }) }],
        })
        .mockResolvedValueOnce({
          docs: [],
        });

      await unfriend('uid-1', 'uid-2');

      expect(writeBatchMock).toHaveBeenCalledWith(mockDb);
      expect(batchDeleteMock).toHaveBeenCalledWith({
        path: 'users/uid-1/friends/uid-2',
        id: 'uid-2',
      });
      expect(batchDeleteMock).toHaveBeenCalledWith({
        path: 'users/uid-2/friends/uid-1',
        id: 'uid-1',
      });
      expect(batchDeleteMock).toHaveBeenCalledWith({
        path: 'friendships/fs-1',
        id: 'fs-1',
      });
      expect(batchCommitMock).toHaveBeenCalledTimes(1);
    });
  });
});
