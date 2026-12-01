import { beforeEach, describe, expect, it, vi } from 'vitest';

const verifyAuthTokenMock = vi.fn();
const reservePointsMock = vi.fn();
const refundReservedPointsMock = vi.fn();
const settleReservedPointsMock = vi.fn();
const generateGroundedAnswerMock = vi.fn();

interface MockState {
  notebookData: Record<string, unknown>;
  sources: Array<{ id: string; data: Record<string, unknown> }>;
  cacheDoc: Record<string, unknown> | null;
  batchSets: Array<Record<string, unknown>>;
  lockUpdates: Array<Record<string, unknown>>;
}

const state: MockState = {
  notebookData: { memberIds: ['user-1'], aiLock: null },
  sources: [],
  cacheDoc: null,
  batchSets: [],
  lockUpdates: [],
};

const adminDbMock = {
  collection: vi.fn((colName: string) => {
    if (colName === 'notebooks') {
      return {
        doc: vi.fn(() => {
          const docRef = {
            get: vi.fn(async () => ({
              exists: true,
              data: () => state.notebookData,
            })),
            update: vi.fn(async (patch: Record<string, unknown>) => {
              state.lockUpdates.push(patch);
              state.notebookData = { ...state.notebookData, ...patch };
            }),
            collection: vi.fn((sub: string) => {
              if (sub === 'members') {
                return {
                  doc: vi.fn(() => ({
                    get: vi.fn(async () => ({
                      exists: true,
                      data: () => ({ displayName: 'Budi', avatarUrl: 'https://img/budi.png' }),
                    })),
                  })),
                };
              }
              if (sub === 'sources') {
                return {
                  get: vi.fn(async () => ({
                    docs: state.sources.map((s) => ({ id: s.id, data: () => s.data })),
                  })),
                };
              }
              if (sub === 'aiCache') {
                return {
                  doc: vi.fn(() => ({
                    get: vi.fn(async () => ({
                      exists: state.cacheDoc !== null,
                      data: () => state.cacheDoc,
                    })),
                    set: vi.fn(async () => undefined),
                  })),
                };
              }
              if (sub === 'aiMessages') {
                return {
                  doc: vi.fn(() => ({ id: `msg-${Math.random().toString(36).slice(2, 7)}` })),
                  orderBy: vi.fn(() => ({
                    limit: vi.fn(() => ({
                      get: vi.fn(async () => ({ docs: [] })),
                    })),
                  })),
                };
              }
              return { doc: vi.fn(() => ({ get: vi.fn(async () => ({ exists: false })) })) };
            }),
          };
          return docRef;
        }),
      };
    }
    if (colName === 'rateLimits' || colName === 'users') {
      return {
        doc: vi.fn(() => ({
          get: vi.fn(async () => ({ exists: false, data: () => ({}) })),
        })),
      };
    }
    return { doc: vi.fn() };
  }),
  runTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      get: vi.fn(async (ref: { get?: () => Promise<unknown> }) =>
        ref.get ? ref.get() : { exists: false, data: () => ({}) },
      ),
      update: vi.fn((_ref: unknown, patch: Record<string, unknown>) => {
        state.lockUpdates.push(patch);
        state.notebookData = { ...state.notebookData, ...patch };
      }),
      set: vi.fn(),
    };
    return fn(tx);
  }),
  batch: vi.fn(() => ({
    set: vi.fn((_ref: unknown, payload: Record<string, unknown>) => {
      state.batchSets.push(payload);
    }),
    commit: vi.fn(async () => undefined),
  })),
};

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'SERVER_TS' },
  Timestamp: { fromMillis: (ms: number) => ({ toMillis: () => ms }) },
}));
vi.mock('@/lib/firebase/admin', () => ({ adminDb: adminDbMock }));
vi.mock('@/lib/firebase/verify-token', () => ({ verifyAuthToken: verifyAuthTokenMock }));
vi.mock('@/lib/firebase/admin-points', () => ({
  reservePoints: reservePointsMock,
  refundReservedPoints: refundReservedPointsMock,
  settleReservedPoints: settleReservedPointsMock,
}));
vi.mock('@/lib/ai/chat', () => ({
  buildChatCacheKey: () => 'cache-key-1',
  generateGroundedAnswer: generateGroundedAnswerMock,
}));

function makeRequest(body: Record<string, unknown>) {
  return new Request('http://localhost/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/chat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.notebookData = { memberIds: ['user-1', 'user-2'], aiLock: null };
    state.sources = [
      { id: 'src-1', data: { id: 'src-1', title: 'Bab 1', status: 'ready', isSelected: true, content: 'Isi' } },
    ];
    state.cacheDoc = null;
    state.batchSets = [];
    state.lockUpdates = [];
    verifyAuthTokenMock.mockResolvedValue({ uid: 'user-1' });
  });

  it('returns 401 when unauthenticated', async () => {
    verifyAuthTokenMock.mockResolvedValueOnce(null);
    const { POST } = await import('../route');
    const res = await POST(makeRequest({ notebookId: 'nb-1', question: 'Halo?' }));
    expect(res.status).toBe(401);
  });

  it('returns 409 AI_BUSY when another member holds active aiLock', async () => {
    state.notebookData.aiLock = {
      lockId: 'other-lock',
      uid: 'user-2',
      displayName: 'Nadia',
      expiresAtMs: Date.now() + 60_000,
    };
    const { POST } = await import('../route');
    const res = await POST(makeRequest({ notebookId: 'nb-1', question: 'Halo?' }));
    const data = await res.json();

    expect(res.status).toBe(409);
    expect(data.code).toBe('AI_BUSY');
    expect(reservePointsMock).not.toHaveBeenCalled();
  });

  it('rejects invalid notebookId containing slashes with 400', async () => {
    const { POST } = await import('../route');
    const res = await POST(makeRequest({ notebookId: 'nb-1/bad', question: 'Halo?' }));
    expect(res.status).toBe(400);
  });

  it('returns 400 when no active source exists and releases its own lockId', async () => {
    state.sources = [];
    const { POST } = await import('../route');
    const res = await POST(makeRequest({ notebookId: 'nb-1', question: 'Jelaskan' }));
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.code).toBe('NO_ACTIVE_SOURCES');
    expect(state.notebookData.aiLock).toBeNull();
  });

  it('returns 200 with 0 pointsUsed on cache hit without calling AI or deducting points', async () => {
    state.cacheDoc = {
      answer: 'Jawaban tersimpan [1].',
      citations: [{ sourceId: 'src-1', sourceTitle: 'Bab 1', snippet: 'Isi', chunkIndex: 0 }],
      ttl: { toMillis: () => Date.now() + 60_000 },
    };
    const { POST } = await import('../route');
    const res = await POST(makeRequest({ notebookId: 'nb-1', question: 'Apa isi Bab 1?' }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.cacheHit).toBe(true);
    expect(data.pointsUsed).toBe(0);
    expect(generateGroundedAnswerMock).not.toHaveBeenCalled();
    expect(reservePointsMock).not.toHaveBeenCalled();
    expect(settleReservedPointsMock).not.toHaveBeenCalled();
    expect(state.batchSets).toHaveLength(2);
    expect(state.batchSets[0].askedByName).toBe('Budi');
    expect(state.notebookData.aiLock).toBeNull();
  });

  it('returns 402 when points are insufficient on cache miss', async () => {
    reservePointsMock.mockResolvedValueOnce({
      ok: false,
      balance: { totalPoints: 0 },
    });
    const { POST } = await import('../route');
    const res = await POST(makeRequest({ notebookId: 'nb-1', question: 'Soal baru?' }));
    const data = await res.json();

    expect(res.status).toBe(402);
    expect(data.code).toBe('INSUFFICIENT_POINTS');
    expect(generateGroundedAnswerMock).not.toHaveBeenCalled();
    expect(state.notebookData.aiLock).toBeNull();
  });

  it('refunds reserved point and releases aiLock when AI throws AiServiceError(503)', async () => {
    const { AiServiceError } = await import('@/lib/ai/gemini-client');
    const reservation = {
      amount: 1,
      spentDaily: 1,
      spentBonus: 0,
      balance: { totalPoints: 29 },
    };
    reservePointsMock.mockResolvedValueOnce({ ok: true, reservation });
    generateGroundedAnswerMock.mockRejectedValueOnce(
      new AiServiceError('Layanan AI sedang sibuk. Coba lagi sebentar.', 503, 'AI_UNAVAILABLE'),
    );
    const { POST } = await import('../route');
    const res = await POST(makeRequest({ notebookId: 'nb-1', question: 'Apa itu AI?' }));
    const data = await res.json();

    expect(res.status).toBe(503);
    expect(data.code).toBe('AI_UNAVAILABLE');
    expect(data.error).toContain('sibuk');
    expect(refundReservedPointsMock).toHaveBeenCalledWith('user-1', reservation);
    expect(settleReservedPointsMock).not.toHaveBeenCalled();
    expect(state.notebookData.aiLock).toBeNull();
  });
});
