import { beforeEach, describe, expect, it, vi } from 'vitest';

const userDocData = {
  value: null as Record<string, unknown> | null,
};

const txSetCalls: Array<{ path: string; data: Record<string, unknown>; options?: unknown }> = [];
const txUpdateCalls: Array<{ path: string; data: Record<string, unknown> }> = [];
let txDocSeq = 0;

vi.mock('firebase-admin/firestore', () => {
  class MockTimestamp {
    private readonly ms: number;
    constructor(ms: number) {
      this.ms = ms;
    }
    toMillis() {
      return this.ms;
    }
    static fromDate(date: Date) {
      return new MockTimestamp(date.getTime());
    }
  }
  return { Timestamp: MockTimestamp };
});

vi.mock('../admin', () => ({
  adminDb: {
    collection: vi.fn((colName: string) => ({
      doc: vi.fn((docId?: string) => {
        const id = docId ?? `tx-${++txDocSeq}`;
        return { id, path: `${colName}/${id}` };
      }),
    })),
    runTransaction: vi.fn(
      async <T>(
        fn: (tx: {
          get: (ref: { path: string }) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
          set: (ref: { path: string }, data: Record<string, unknown>, options?: unknown) => void;
          update: (ref: { path: string }, data: Record<string, unknown>) => void;
        }) => Promise<T>,
      ) => {
        const tx = {
          get: async () => ({
            exists: userDocData.value !== null,
            data: () => userDocData.value ?? undefined,
          }),
          set: (ref: { path: string }, data: Record<string, unknown>, options?: unknown) => {
            txSetCalls.push({ path: ref.path, data, options });
          },
          update: (ref: { path: string }, data: Record<string, unknown>) => {
            txUpdateCalls.push({ path: ref.path, data });
          },
        };
        return fn(tx);
      },
    ),
  },
}));

describe('admin-points transaction helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    txSetCalls.length = 0;
    txUpdateCalls.length = 0;
    txDocSeq = 0;
    userDocData.value = {
      subscriptionTier: 'free',
      subscriptionExpiresAt: null,
      dailyPoints: 20,
      dailyResetAt: Date.now() + 3_600_000,
      bonusPoints: 10,
      demoBillingUsedAt: null,
    };
  });

  it('seeds missing user doc with free daily quota and ledger entry inside transaction', async () => {
    userDocData.value = null;
    const { getPointBalanceWithDemoStatus } = await import('../admin-points');

    const result = await getPointBalanceWithDemoStatus('new-user');

    expect(result.demoPurchaseUsed).toBe(false);
    expect(result.balance.subscriptionTier).toBe('free');
    expect(result.balance.dailyPoints).toBe(30);
    expect(result.balance.bonusPoints).toBe(0);
    expect(result.balance.totalPoints).toBe(30);
    expect(txSetCalls.some((c) => c.path === 'users/new-user' && c.data.dailyPoints === 30)).toBe(true);
    expect(txSetCalls.some((c) => c.path.startsWith('pointTransactions/') && c.data.type === 'daily_reset')).toBe(true);
  });

  it('reserves, refunds, and settles reserved points across daily and bonus buckets', async () => {
    const { reservePoints, refundReservedPoints, settleReservedPoints } = await import('../admin-points');

    // Reserve 25 points from 20 daily + 10 bonus -> 0 daily, 5 bonus left
    const res = await reservePoints('u1', 25);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.reservation.spentDaily).toBe(20);
    expect(res.reservation.spentBonus).toBe(5);
    expect(res.reservation.balance.dailyPoints).toBe(0);
    expect(res.reservation.balance.bonusPoints).toBe(5);

    // Refund restores reserved daily & bonus points
    userDocData.value = {
      ...userDocData.value,
      dailyPoints: 0,
      bonusPoints: 5,
    };
    await refundReservedPoints('u1', res.reservation);
    expect(txUpdateCalls.at(-1)?.data).toMatchObject({
      dailyPoints: 20,
      bonusPoints: 10,
    });

    // Settle extra 3 points above initial reservation -> records single mixed transaction for 28 pts
    txSetCalls.length = 0;
    userDocData.value = {
      ...userDocData.value,
      dailyPoints: 0,
      bonusPoints: 5,
    };
    const settled = await settleReservedPoints({
      uid: 'u1',
      reservation: res.reservation,
      totalAmount: 28,
      description: 'Transkripsi audio',
      notebookId: 'nb-1',
    });
    expect(settled.deducted).toBe(28);
    expect(settled.balance.bonusPoints).toBe(2);
    expect(txSetCalls).toHaveLength(1);
    expect(txSetCalls[0].data).toMatchObject({
      type: 'deduct',
      amount: 28,
      bucket: 'mixed',
      notebookId: 'nb-1',
    });

    // Reject reservation when total points < minAmount
    userDocData.value = { ...userDocData.value, dailyPoints: 1, bonusPoints: 0 };
    const lowRes = await reservePoints('u1', 5);
    expect(lowRes.ok).toBe(false);
  });

  it('handles deductPoints shortage and clampToAvailable behavior', async () => {
    const { deductPoints } = await import('../admin-points');
    userDocData.value = { ...userDocData.value, dailyPoints: 2, bonusPoints: 1 };

    const denied = await deductPoints({
      uid: 'u1',
      amount: 5,
      description: 'Chat AI',
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.shortage).toBe(2);
    }

    const clamped = await deductPoints({
      uid: 'u1',
      amount: 5,
      description: 'Chat AI',
      clampToAvailable: true,
    });
    expect(clamped.ok).toBe(true);
    if (clamped.ok) {
      expect(clamped.deducted).toBe(3);
      expect(clamped.bucket).toBe('mixed');
      expect(clamped.balance.totalPoints).toBe(0);
    }
  });

  it('applies top-up & pro subscription packages and enforces 1x demo purchase limit', async () => {
    const { applyPointPackage, DemoPurchaseLimitError } = await import('../admin-points');

    const topupBalance = await applyPointPackage('u1', 'topup_500');
    expect(topupBalance.bonusPoints).toBe(510);
    expect(txSetCalls.at(-1)?.data).toMatchObject({ type: 'topup', amount: 500, bucket: 'bonus' });

    const proBalance = await applyPointPackage('u1', 'pro_monthly');
    expect(proBalance.subscriptionTier).toBe('pro');
    expect(proBalance.dailyPoints).toBe(150);
    expect(proBalance.subscriptionExpiresAtMs).toBeGreaterThan(Date.now());
    expect(txSetCalls.at(-1)?.data).toMatchObject({ type: 'subscription', amount: 150 });

    userDocData.value = { ...userDocData.value, demoBillingUsedAt: Date.now() - 1000 };
    await expect(applyPointPackage('u1', 'topup_100')).rejects.toBeInstanceOf(
      DemoPurchaseLimitError,
    );
  });
});
