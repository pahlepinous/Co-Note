import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const verifyAuthTokenMock = vi.fn();

interface MockUserDoc {
  subscriptionTier: 'free' | 'pro';
  subscriptionExpiresAt: null;
  dailyPoints: number;
  dailyResetAt: { toMillis: () => number };
  bonusPoints: number;
  demoBillingUsedAt?: { toMillis: () => number } | null;
}

const state: {
  userDoc: MockUserDoc;
  txWrites: Array<Record<string, unknown>>;
} = {
  userDoc: {
    subscriptionTier: 'free',
    subscriptionExpiresAt: null,
    dailyPoints: 30,
    dailyResetAt: { toMillis: () => Date.now() + 60_000 },
    bonusPoints: 0,
    demoBillingUsedAt: null,
  },
  txWrites: [],
};

const adminDbMock = {
  collection: vi.fn((colName: string) => {
    if (colName === 'users') {
      return {
        doc: vi.fn(() => ({ kind: 'userRef' })),
      };
    }
    if (colName === 'pointTransactions') {
      return {
        doc: vi.fn(() => ({ id: `tx-${Math.random().toString(36).slice(2, 7)}`, kind: 'txRef' })),
      };
    }
    return { doc: vi.fn() };
  }),
  runTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      get: vi.fn(async () => ({
        exists: true,
        data: () => state.userDoc,
      })),
      update: vi.fn((_ref: unknown, patch: Record<string, unknown>) => {
        state.txWrites.push(patch);
        state.userDoc = {
          ...state.userDoc,
          ...(patch as Partial<MockUserDoc>),
        };
      }),
      set: vi.fn(),
    };
    return fn(tx);
  }),
};

vi.mock('firebase-admin/firestore', () => ({
  Timestamp: {
    fromDate: (d: Date) => ({ toMillis: () => d.getTime() }),
  },
}));
vi.mock('@/lib/firebase/admin', () => ({ adminDb: adminDbMock }));
vi.mock('@/lib/firebase/verify-token', () => ({ verifyAuthToken: verifyAuthTokenMock }));

function makeRequest(packageId: string) {
  return new Request('http://localhost/api/points/purchase', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
    body: JSON.stringify({ packageId }),
  });
}

describe('POST /api/points/purchase hardening', () => {
  const originalDemoFlag = process.env.ENABLE_DEMO_BILLING;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.ENABLE_DEMO_BILLING;
    state.userDoc = {
      subscriptionTier: 'free',
      subscriptionExpiresAt: null,
      dailyPoints: 30,
      dailyResetAt: { toMillis: () => Date.now() + 60_000 },
      bonusPoints: 0,
      demoBillingUsedAt: null,
    };
    state.txWrites = [];
    verifyAuthTokenMock.mockResolvedValue({ uid: 'user-1' });
  });

  afterEach(() => {
    if (originalDemoFlag === undefined) {
      delete process.env.ENABLE_DEMO_BILLING;
    } else {
      process.env.ENABLE_DEMO_BILLING = originalDemoFlag;
    }
  });

  it('returns 403 DEMO_BILLING_DISABLED when ENABLE_DEMO_BILLING is not true', async () => {
    const { POST } = await import('../route');
    const res = await POST(makeRequest('topup_500'));
    const data = await res.json();

    expect(res.status).toBe(403);
    expect(data.code).toBe('DEMO_BILLING_DISABLED');
    expect(adminDbMock.runTransaction).not.toHaveBeenCalled();
  });

  it('allows at most 1 demo simulation per account when ENABLE_DEMO_BILLING=true and rejects repeats with 403', async () => {
    process.env.ENABLE_DEMO_BILLING = 'true';
    const { POST } = await import('../route');

    const first = await POST(makeRequest('topup_100'));
    const firstJson = await first.json();
    expect(first.status).toBe(200);
    expect(firstJson.ok).toBe(true);
    expect(firstJson.balance.bonusPoints).toBe(100);

    const second = await POST(makeRequest('pro_monthly'));
    const secondJson = await second.json();
    expect(second.status).toBe(403);
    expect(secondJson.code).toBe('DEMO_PURCHASE_LIMIT');
    expect(state.userDoc.subscriptionTier).toBe('free');
    expect(state.userDoc.bonusPoints).toBe(100);
  });
});
