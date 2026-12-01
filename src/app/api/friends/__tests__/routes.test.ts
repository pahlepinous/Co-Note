import { beforeEach, describe, expect, it, vi } from 'vitest';

const verifyAuthTokenMock = vi.fn();

const state: {
  searchedUsers: Array<{ id: string; data: Record<string, unknown> }>;
  friendshipDoc: Record<string, unknown> | null;
  usersById: Record<string, Record<string, unknown>>;
  txUpdates: Array<{ ref: unknown; data: Record<string, unknown> }>;
  txSets: Array<{ ref: unknown; data: Record<string, unknown> }>;
} = {
  searchedUsers: [],
  friendshipDoc: null,
  usersById: {},
  txUpdates: [],
  txSets: [],
};

const adminDbMock = {
  collection: vi.fn((colName: string) => {
    if (colName === 'users') {
      return {
        where: vi.fn(() => ({
          limit: vi.fn(() => ({
            get: vi.fn(async () => ({
              empty: state.searchedUsers.length === 0,
              docs: state.searchedUsers.map((u) => ({ id: u.id, data: () => u.data })),
            })),
          })),
        })),
        doc: vi.fn((uid: string) => ({
          kind: 'user',
          uid,
          collection: vi.fn((sub: string) => ({
            doc: vi.fn((friendUid: string) => ({ kind: `user/${uid}/${sub}/${friendUid}`, uid, friendUid })),
          })),
        })),
      };
    }
    if (colName === 'friendships') {
      return {
        doc: vi.fn((id: string) => ({ kind: 'friendship', id })),
      };
    }
    return { doc: vi.fn() };
  }),
  runTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      get: vi.fn(async (ref: { kind: string; uid?: string }) => {
        if (ref.kind === 'friendship') {
          return {
            exists: state.friendshipDoc !== null,
            data: () => state.friendshipDoc,
          };
        }
        if (ref.kind === 'user' && ref.uid) {
          const data = state.usersById[ref.uid];
          return { exists: Boolean(data), data: () => data };
        }
        return { exists: false };
      }),
      update: vi.fn((ref: unknown, data: Record<string, unknown>) => {
        state.txUpdates.push({ ref, data });
      }),
      set: vi.fn((ref: unknown, data: Record<string, unknown>) => {
        state.txSets.push({ ref, data });
      }),
    };
    return fn(tx);
  }),
};

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'SERVER_TS' },
}));
vi.mock('@/lib/firebase/admin', () => ({ adminDb: adminDbMock }));
vi.mock('@/lib/firebase/verify-token', () => ({ verifyAuthToken: verifyAuthTokenMock }));

describe('/api/friends routes security', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.searchedUsers = [];
    state.friendshipDoc = null;
    state.usersById = {};
    state.txUpdates = [];
    state.txSets = [];
    verifyAuthTokenMock.mockResolvedValue({ uid: 'uid-recipient' });
  });

  it('search returns 401 when unauthenticated and projects only safe public user fields', async () => {
    verifyAuthTokenMock.mockResolvedValueOnce(null);
    const { POST } = await import('../search/route');
    const unauth = await POST(
      new Request('http://localhost/api/friends/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'budi@example.com' }),
      }),
    );
    expect(unauth.status).toBe(401);

    state.searchedUsers = [
      {
        id: 'uid-budi',
        data: {
          email: 'budi@example.com',
          displayName: 'Budi',
          avatarUrl: null,
          photoURL: null,
          dailyPoints: 999,
          subscriptionTier: 'pro',
        },
      },
    ];
    const okRes = await POST(
      new Request('http://localhost/api/friends/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({ email: '  Budi@Example.COM ' }),
      }),
    );
    const json = await okRes.json();
    expect(okRes.status).toBe(200);
    expect(json.user).toEqual({
      uid: 'uid-budi',
      email: 'budi@example.com',
      displayName: 'Budi',
      avatarUrl: null,
      photoURL: null,
    });
    expect(json.user.dailyPoints).toBeUndefined();
    expect(json.user.subscriptionTier).toBeUndefined();
  });

  it('accept rejects sender trying to self-accept pending request (403) and accepts cleanly for recipient (200)', async () => {
    state.friendshipDoc = {
      fromUid: 'uid-sender',
      toUid: 'uid-recipient',
      status: 'pending',
    };
    state.usersById = {
      'uid-sender': { displayName: 'Sender', avatarUrl: null },
      'uid-recipient': { displayName: 'Recipient', avatarUrl: 'https://img/r.png' },
    };

    const { POST } = await import('../accept/route');

    // Attacker (sender) tries to self-accept
    verifyAuthTokenMock.mockResolvedValueOnce({ uid: 'uid-sender' });
    const hijack = await POST(
      new Request('http://localhost/api/friends/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({ friendshipId: 'fs-1' }),
      }),
    );
    expect(hijack.status).toBe(403);
    expect(state.txSets).toHaveLength(0);

    // Legitimate recipient accepts
    const acceptRes = await POST(
      new Request('http://localhost/api/friends/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({ friendshipId: 'fs-1' }),
      }),
    );
    expect(acceptRes.status).toBe(200);
    expect(state.txUpdates).toHaveLength(1);
    expect(state.txSets).toHaveLength(2);
  });
});
