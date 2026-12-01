import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const verifyAuthTokenMock = vi.fn();
const getPointBalanceWithDemoStatusMock = vi.fn();
const getOrderedTransactionsMock = vi.fn();
const getFallbackTransactionsMock = vi.fn();

vi.mock('@/lib/firebase/verify-token', () => ({
  verifyAuthToken: verifyAuthTokenMock,
}));

vi.mock('@/lib/firebase/admin-points', () => ({
  getPointBalanceWithDemoStatus: getPointBalanceWithDemoStatusMock,
  timestampToMs: () => 1700000000000,
}));

vi.mock('@/lib/firebase/admin', () => ({
  adminDb: {
    collection: vi.fn(() => ({
      where: vi.fn(() => ({
        orderBy: vi.fn(() => ({
          limit: vi.fn(() => ({
            get: getOrderedTransactionsMock,
          })),
        })),
        limit: vi.fn(() => ({
          get: getFallbackTransactionsMock,
        })),
      })),
    })),
  },
}));

describe('GET /api/points', () => {
  const originalDemoFlag = process.env.ENABLE_DEMO_BILLING;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.ENABLE_DEMO_BILLING;
    verifyAuthTokenMock.mockResolvedValue({ uid: 'user-1' });
    getPointBalanceWithDemoStatusMock.mockResolvedValue({
      balance: {
        subscriptionTier: 'free',
        subscriptionExpiresAtMs: null,
        dailyPoints: 30,
        dailyResetAtMs: 1700086400000,
        bonusPoints: 0,
        totalPoints: 30,
      },
      demoPurchaseUsed: false,
    });
    getOrderedTransactionsMock.mockResolvedValue({ docs: [] });
    getFallbackTransactionsMock.mockResolvedValue({ docs: [] });
  });

  afterEach(() => {
    if (originalDemoFlag === undefined) {
      delete process.env.ENABLE_DEMO_BILLING;
    } else {
      process.env.ENABLE_DEMO_BILLING = originalDemoFlag;
    }
  });

  it('returns balance alongside demoBilling enabled/used flags', async () => {
    const { GET } = await import('../route');

    const disabledRes = await GET(
      new Request('http://localhost/api/points', {
        headers: { Authorization: 'Bearer token' },
      }),
    );
    expect(disabledRes.status).toBe(200);
    const disabledBody = (await disabledRes.json()) as {
      demoBilling?: { enabled: boolean; used: boolean };
    };
    expect(disabledBody.demoBilling).toEqual({ enabled: false, used: false });

    process.env.ENABLE_DEMO_BILLING = 'true';
    getPointBalanceWithDemoStatusMock.mockResolvedValueOnce({
      balance: {
        subscriptionTier: 'pro',
        subscriptionExpiresAtMs: 1702592000000,
        dailyPoints: 150,
        dailyResetAtMs: 1700086400000,
        bonusPoints: 0,
        totalPoints: 150,
      },
      demoPurchaseUsed: true,
    });
    const usedRes = await GET(
      new Request('http://localhost/api/points', {
        headers: { Authorization: 'Bearer token' },
      }),
    );
    expect(usedRes.status).toBe(200);
    const usedBody = (await usedRes.json()) as {
      demoBilling?: { enabled: boolean; used: boolean };
    };
    expect(usedBody.demoBilling).toEqual({ enabled: true, used: true });
  });

  it('falls back cleanly to bounded uid query when composite index is missing', async () => {
    const { GET } = await import('../route');

    const indexErr = Object.assign(new Error('9 FAILED_PRECONDITION: The query requires an index'), {
      code: 9,
    });
    getOrderedTransactionsMock.mockRejectedValueOnce(indexErr);
    getFallbackTransactionsMock.mockResolvedValueOnce({
      docs: [
        {
          id: 'tx-1',
          data: () => ({
            uid: 'user-1',
            type: 'deduct',
            amount: -2,
            bucket: 'daily',
            description: 'AI Chat',
          }),
        },
      ],
    });

    const res = await GET(
      new Request('http://localhost/api/points', {
        headers: { Authorization: 'Bearer token' },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { transactions: Array<{ id: string }> };
    expect(body.transactions).toHaveLength(1);
    expect(body.transactions[0].id).toBe('tx-1');
  });
});
