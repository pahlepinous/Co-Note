import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockDb,
  mockTimestamp,
  collectionMock,
  docMock,
  queryMock,
  whereMock,
  limitMock,
  getDocsMock,
  getDocMock,
  addDocMock,
  updateDocMock,
  writeBatchMock,
  batchUpdateMock,
  batchSetMock,
  batchDeleteMock,
  batchCommitMock,
  serverTimestampMock,
} = vi.hoisted(() => {
  const dbObj = { type: 'firestore' };
  const tsObj = { _methodName: 'serverTimestamp' };
  const batchUpdate = vi.fn();
  const batchSet = vi.fn();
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
    limitMock: vi.fn((n: number) => ({ limit: n })),
    getDocsMock: vi.fn(),
    getDocMock: vi.fn(),
    addDocMock: vi.fn(),
    updateDocMock: vi.fn().mockResolvedValue(undefined),
    batchUpdateMock: batchUpdate,
    batchSetMock: batchSet,
    batchDeleteMock: batchDelete,
    batchCommitMock: batchCommit,
    writeBatchMock: vi.fn(() => ({
      update: batchUpdate,
      set: batchSet,
      delete: batchDelete,
      commit: batchCommit,
    })),
    serverTimestampMock: vi.fn(() => tsObj),
  };
});

vi.mock('firebase/firestore', () => ({
  collection: collectionMock,
  doc: docMock,
  query: queryMock,
  where: whereMock,
  limit: limitMock,
  getDocs: getDocsMock,
  getDoc: getDocMock,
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
    it('normalizes email and returns matching user profile', async () => {
      getDocsMock.mockResolvedValueOnce({
        empty: false,
        docs: [
          {
            id: 'user-2',
            data: () => ({
              email: 'budi@example.com',
              displayName: 'Budi',
              avatarUrl: null,
            }),
          },
        ],
      });

      const result = await searchUserByEmail('  Budi@Example.COM ');

      expect(whereMock).toHaveBeenCalledWith('email', '==', 'budi@example.com');
      expect(result).toMatchObject({
        uid: 'user-2',
        email: 'budi@example.com',
        displayName: 'Budi',
      });
    });

    it('returns null when email is blank or not found', async () => {
      expect(await searchUserByEmail('   ')).toBeNull();
      expect(getDocsMock).not.toHaveBeenCalled();

      getDocsMock.mockResolvedValueOnce({ empty: true, docs: [] });
      expect(await searchUserByEmail('nobody@example.com')).toBeNull();
    });
  });

  describe('sendFriendRequest', () => {
    it('rejects self-request', async () => {
      await expect(sendFriendRequest('uid-1', 'uid-1')).rejects.toThrow();
      expect(addDocMock).not.toHaveBeenCalled();
    });

    it('rejects duplicate pending or accepted friendship in either direction', async () => {
      // Forward direction has pending
      getDocsMock
        .mockResolvedValueOnce({
          docs: [{ id: 'fs-1', data: () => ({ status: 'pending' }) }],
        })
        .mockResolvedValueOnce({ docs: [] });

      await expect(sendFriendRequest('uid-1', 'uid-2')).rejects.toThrow();
      expect(addDocMock).not.toHaveBeenCalled();

      // Reverse direction has accepted
      getDocsMock
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({
          docs: [{ id: 'fs-2', data: () => ({ status: 'accepted' }) }],
        });

      await expect(sendFriendRequest('uid-1', 'uid-2')).rejects.toThrow();
      expect(addDocMock).not.toHaveBeenCalled();
    });

    it('creates a pending friendship doc when no active friendship exists', async () => {
      getDocsMock
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({ docs: [] });
      addDocMock.mockResolvedValueOnce({ id: 'fs-new' });

      const id = await sendFriendRequest('uid-1', 'uid-2');

      expect(id).toBe('fs-new');
      expect(addDocMock).toHaveBeenCalledWith(
        { path: 'friendships' },
        {
          fromUid: 'uid-1',
          toUid: 'uid-2',
          status: 'pending',
          createdAt: mockTimestamp,
          updatedAt: mockTimestamp,
        },
      );
    });
  });

  describe('acceptFriendRequest', () => {
    it('updates friendship status to accepted and writes both users friends subcollections in a batch', async () => {
      getDocMock
        .mockResolvedValueOnce({
          exists: () => true,
          data: () => ({ displayName: 'Andi', avatarUrl: 'https://img/andi.png' }),
        })
        .mockResolvedValueOnce({
          exists: () => true,
          data: () => ({ displayName: 'Budi', avatarUrl: null }),
        });

      await acceptFriendRequest('fs-1', 'uid-1', 'uid-2');

      expect(writeBatchMock).toHaveBeenCalledWith(mockDb);
      expect(batchUpdateMock).toHaveBeenCalledWith(
        { path: 'friendships/fs-1', id: 'fs-1' },
        { status: 'accepted', updatedAt: mockTimestamp },
      );
      expect(batchSetMock).toHaveBeenCalledWith(
        { path: 'users/uid-1/friends/uid-2', id: 'uid-2' },
        {
          displayName: 'Budi',
          avatarUrl: null,
          addedAt: mockTimestamp,
        },
      );
      expect(batchSetMock).toHaveBeenCalledWith(
        { path: 'users/uid-2/friends/uid-1', id: 'uid-1' },
        {
          displayName: 'Andi',
          avatarUrl: 'https://img/andi.png',
          addedAt: mockTimestamp,
        },
      );
      expect(batchCommitMock).toHaveBeenCalledTimes(1);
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
