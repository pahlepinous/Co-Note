import { Timestamp, type Transaction } from 'firebase-admin/firestore';
import { adminDb } from './admin';
import {
  POINT_PACKAGES,
  PRO_DAILY_POINTS,
  PRO_SUBSCRIPTION_DAYS,
  calculateBucketDeduction,
  getDailyAllowance,
  getNextUtcMidnight,
  isProActive,
} from '../points';
import type {
  PointPackageId,
  PointTransactionType,
  SubscriptionTier,
} from '../../types';

export interface PointBalanceSnapshot {
  subscriptionTier: SubscriptionTier;
  subscriptionExpiresAtMs: number | null;
  dailyPoints: number;
  dailyResetAtMs: number;
  bonusPoints: number;
  totalPoints: number;
}

interface ResolvedPointState {
  userRef: FirebaseFirestore.DocumentReference;
  snapshot: PointBalanceSnapshot;
  updates: Record<string, unknown>;
  demoBillingUsedAtMs: number | null;
}

export class DemoPurchaseLimitError extends Error {
  constructor(message = 'Batas maksimal 1× simulasi pembelian per akun telah digunakan.') {
    super(message);
    this.name = 'DemoPurchaseLimitError';
  }
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function timestampToMs(value: unknown): number | null {
  if (
    typeof value === 'object' &&
    value !== null &&
    'toMillis' in value &&
    typeof (value as { toMillis: unknown }).toMillis === 'function'
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

function toSnapshot(
  tier: SubscriptionTier,
  expiresAtMs: number | null,
  dailyPoints: number,
  dailyResetAtMs: number,
  bonusPoints: number
): PointBalanceSnapshot {
  return {
    subscriptionTier: tier,
    subscriptionExpiresAtMs: expiresAtMs,
    dailyPoints,
    dailyResetAtMs,
    bonusPoints,
    totalPoints: dailyPoints + bonusPoints,
  };
}

function recordTransaction(
  tx: Transaction,
  params: {
    uid: string;
    type: PointTransactionType;
    amount: number;
    bucket: 'daily' | 'bonus' | 'mixed';
    description: string;
    notebookId?: string;
    now: Date;
  }
): void {
  const txRef = adminDb.collection('pointTransactions').doc();
  const payload: Record<string, unknown> = {
    id: txRef.id,
    uid: params.uid,
    type: params.type,
    amount: params.amount,
    bucket: params.bucket,
    description: params.description,
    createdAt: Timestamp.fromDate(params.now),
  };
  if (params.notebookId) {
    payload.notebookId = params.notebookId;
  }
  tx.set(txRef, payload);
}

/**
 * Loads the user's point fields inside a Firestore transaction, downgrades an
 * expired Pro subscription, and applies the lazy 00:00 UTC daily quota reset.
 */
async function resolveUserPointState(
  tx: Transaction,
  uid: string,
  now: Date
): Promise<ResolvedPointState> {
  const userRef = adminDb.collection('users').doc(uid);
  const snap = await tx.get(userRef);
  if (!snap.exists) {
    const nextMidnight = getNextUtcMidnight(now);
    const allowance = getDailyAllowance('free', null, now.getTime());
    const seedPayload: Record<string, unknown> = {
      uid,
      subscriptionTier: 'free',
      subscriptionExpiresAt: null,
      dailyPoints: allowance,
      dailyResetAt: Timestamp.fromDate(nextMidnight),
      bonusPoints: 0,
      demoBillingUsedAt: null,
      createdAt: Timestamp.fromDate(now),
      updatedAt: Timestamp.fromDate(now),
    };
    tx.set(userRef, seedPayload, { merge: true });
    recordTransaction(tx, {
      uid,
      type: 'daily_reset',
      amount: allowance,
      bucket: 'daily',
      description: 'Reset kuota harian (Gratis)',
      now,
    });
    return {
      userRef,
      updates: {},
      demoBillingUsedAtMs: null,
      snapshot: toSnapshot(
        'free',
        null,
        allowance,
        nextMidnight.getTime(),
        0,
      ),
    };
  }

  const data = snap.data() ?? {};
  const nowMs = now.getTime();
  const rawTier: SubscriptionTier =
    data.subscriptionTier === 'pro' ? 'pro' : 'free';
  const rawExpiresAtMs = timestampToMs(data.subscriptionExpiresAt);
  const proActive = isProActive(rawTier, rawExpiresAtMs, nowMs);

  const effectiveTier: SubscriptionTier = proActive ? 'pro' : 'free';
  const effectiveExpiresAtMs = proActive ? rawExpiresAtMs : null;

  const updates: Record<string, unknown> = {};
  if (rawTier === 'pro' && !proActive) {
    updates.subscriptionTier = 'free';
    updates.subscriptionExpiresAt = null;
  }

  let dailyPoints =
    typeof data.dailyPoints === 'number' && Number.isFinite(data.dailyPoints)
      ? Math.max(0, Math.floor(data.dailyPoints))
      : 0;
  const rawDailyResetAtMs = timestampToMs(data.dailyResetAt);
  const bonusPoints =
    typeof data.bonusPoints === 'number' && Number.isFinite(data.bonusPoints)
      ? Math.max(0, Math.floor(data.bonusPoints))
      : 0;

  let dailyResetAtMs: number;

  if (
    rawDailyResetAtMs === null ||
    nowMs >= rawDailyResetAtMs ||
    typeof data.dailyPoints !== 'number'
  ) {
    const allowance = getDailyAllowance(
      effectiveTier,
      effectiveExpiresAtMs,
      nowMs
    );
    const nextMidnight = getNextUtcMidnight(now);
    dailyPoints = allowance;
    dailyResetAtMs = nextMidnight.getTime();
    updates.dailyPoints = allowance;
    updates.dailyResetAt = Timestamp.fromDate(nextMidnight);

    if (typeof data.bonusPoints !== 'number') {
      updates.bonusPoints = bonusPoints;
    }

    recordTransaction(tx, {
      uid,
      type: 'daily_reset',
      amount: allowance,
      bucket: 'daily',
      description: `Reset kuota harian (${effectiveTier === 'pro' ? 'Pro' : 'Gratis'})`,
      now,
    });
  } else {
    dailyResetAtMs = rawDailyResetAtMs;
  }

  return {
    userRef,
    updates,
    demoBillingUsedAtMs: timestampToMs(data.demoBillingUsedAt),
    snapshot: toSnapshot(
      effectiveTier,
      effectiveExpiresAtMs,
      dailyPoints,
      dailyResetAtMs,
      bonusPoints
    ),
  };
}

/** Ensures daily quota reset / Pro expiry is reflected and returns balance + 1x demo usage flag. */
export async function getPointBalanceWithDemoStatus(uid: string): Promise<{
  balance: PointBalanceSnapshot;
  demoPurchaseUsed: boolean;
}> {
  const now = new Date();
  return adminDb.runTransaction(async (tx) => {
    const state = await resolveUserPointState(tx, uid, now);
    if (Object.keys(state.updates).length > 0) {
      tx.update(state.userRef, state.updates);
    }
    return {
      balance: state.snapshot,
      demoPurchaseUsed: state.demoBillingUsedAtMs !== null,
    };
  });
}

/** Ensures daily quota reset / Pro expiry is reflected and returns fresh balance. */
export async function ensureFreshDailyPoints(
  uid: string
): Promise<PointBalanceSnapshot> {
  const { balance } = await getPointBalanceWithDemoStatus(uid);
  return balance;
}

export interface PointReservation {
  amount: number;
  spentDaily: number;
  spentBonus: number;
  balance: PointBalanceSnapshot;
}

/**
 * Atomically reserves `minAmount` points from daily/bonus buckets inside a
 * transaction before running paid AI/transcription work to prevent concurrent races.
 */
export async function reservePoints(
  uid: string,
  minAmount: number = 1,
): Promise<
  | { ok: true; reservation: PointReservation }
  | { ok: false; balance: PointBalanceSnapshot }
> {
  const now = new Date();
  const amount = Math.max(1, Math.ceil(minAmount));

  return adminDb.runTransaction(async (tx) => {
    const state = await resolveUserPointState(tx, uid, now);
    const { snapshot, updates, userRef } = state;
    const deduction = calculateBucketDeduction(
      snapshot.dailyPoints,
      snapshot.bonusPoints,
      amount,
    );

    if (!deduction.ok) {
      if (Object.keys(updates).length > 0) {
        tx.update(userRef, updates);
      }
      return { ok: false, balance: snapshot };
    }

    updates.dailyPoints = deduction.dailyPointsAfter;
    updates.bonusPoints = deduction.bonusPointsAfter;
    tx.update(userRef, updates);

    return {
      ok: true,
      reservation: {
        amount,
        spentDaily: deduction.spentDaily,
        spentBonus: deduction.spentBonus,
        balance: toSnapshot(
          snapshot.subscriptionTier,
          snapshot.subscriptionExpiresAtMs,
          deduction.dailyPointsAfter,
          snapshot.dailyResetAtMs,
          deduction.bonusPointsAfter,
        ),
      },
    };
  });
}

/** Restores previously reserved points when upstream AI/storage persistence fails. */
export async function refundReservedPoints(
  uid: string,
  reservation: PointReservation,
): Promise<void> {
  const now = new Date();
  await adminDb
    .runTransaction(async (tx) => {
      const state = await resolveUserPointState(tx, uid, now);
      const { snapshot, updates, userRef } = state;
      updates.dailyPoints = snapshot.dailyPoints + reservation.spentDaily;
      updates.bonusPoints = snapshot.bonusPoints + reservation.spentBonus;
      tx.update(userRef, updates);
    })
    .catch((err) => {
      console.error('[admin-points] failed to refund reserved points:', err);
    });
}

/**
 * Settles a pre-reserved operation by deducting any remaining delta above
 * `reservation.amount` and recording a single `pointTransactions` ledger row.
 */
export async function settleReservedPoints(params: {
  uid: string;
  reservation: PointReservation;
  totalAmount: number;
  description: string;
  notebookId?: string;
}): Promise<{ deducted: number; balance: PointBalanceSnapshot }> {
  const now = new Date();
  const targetTotal = Number.isFinite(params.totalAmount)
    ? Math.max(params.reservation.amount, Math.ceil(params.totalAmount))
    : params.reservation.amount;
  const extraRequested = Math.max(0, targetTotal - params.reservation.amount);

  return adminDb.runTransaction(async (tx) => {
    const state = await resolveUserPointState(tx, params.uid, now);
    const { snapshot, updates, userRef } = state;

    const clampedExtra = Math.min(extraRequested, snapshot.totalPoints);
    const extraDeduction = calculateBucketDeduction(
      snapshot.dailyPoints,
      snapshot.bonusPoints,
      clampedExtra,
    );

    const dailyAfter = extraDeduction.ok
      ? extraDeduction.dailyPointsAfter
      : snapshot.dailyPoints;
    const bonusAfter = extraDeduction.ok
      ? extraDeduction.bonusPointsAfter
      : snapshot.bonusPoints;

    if (clampedExtra > 0) {
      updates.dailyPoints = dailyAfter;
      updates.bonusPoints = bonusAfter;
    }
    if (Object.keys(updates).length > 0) {
      tx.update(userRef, updates);
    }

    const totalDeducted = params.reservation.amount + clampedExtra;
    const usedDaily =
      params.reservation.spentDaily +
      (extraDeduction.ok ? extraDeduction.spentDaily : 0);
    const usedBonus =
      params.reservation.spentBonus +
      (extraDeduction.ok ? extraDeduction.spentBonus : 0);
    const bucket: 'daily' | 'bonus' | 'mixed' =
      usedDaily > 0 && usedBonus > 0 ? 'mixed' : usedBonus > 0 ? 'bonus' : 'daily';

    recordTransaction(tx, {
      uid: params.uid,
      type: 'deduct',
      amount: totalDeducted,
      bucket,
      description: params.description,
      notebookId: params.notebookId,
      now,
    });

    return {
      deducted: totalDeducted,
      balance: toSnapshot(
        snapshot.subscriptionTier,
        snapshot.subscriptionExpiresAtMs,
        dailyAfter,
        snapshot.dailyResetAtMs,
        bonusAfter,
      ),
    };
  });
}

/** Checks whether the user has at least `minRequired` points after lazy reset. */
export async function requireAvailablePoints(
  uid: string,
  minRequired: number = 1
): Promise<
  | { ok: true; balance: PointBalanceSnapshot }
  | { ok: false; balance: PointBalanceSnapshot }
> {
  const balance = await ensureFreshDailyPoints(uid);
  return balance.totalPoints >= minRequired
    ? { ok: true, balance }
    : { ok: false, balance };
}

/**
 * Atomically deducts points (dailyPoints first, then bonusPoints) and appends a
 * `pointTransactions` ledger entry. When `clampToAvailable` is true, post-response
 * AI settlement never fails or drives the user's balance below zero.
 */
export async function deductPoints(params: {
  uid: string;
  amount: number;
  description: string;
  notebookId?: string;
  clampToAvailable?: boolean;
}): Promise<
  | {
      ok: true;
      deducted: number;
      bucket: 'daily' | 'bonus' | 'mixed';
      balance: PointBalanceSnapshot;
    }
  | {
      ok: false;
      shortage: number;
      balance: PointBalanceSnapshot;
    }
> {
  const now = new Date();
  const requested = Number.isFinite(params.amount)
    ? Math.max(0, Math.ceil(params.amount))
    : 0;

  return adminDb.runTransaction(async (tx) => {
    const state = await resolveUserPointState(tx, params.uid, now);
    const { snapshot, updates, userRef } = state;

    const effectiveAmount = params.clampToAvailable
      ? Math.min(requested, snapshot.totalPoints)
      : requested;

    if (effectiveAmount === 0) {
      if (Object.keys(updates).length > 0) {
        tx.update(userRef, updates);
      }
      return { ok: true, deducted: 0, bucket: 'daily', balance: snapshot };
    }

    const deduction = calculateBucketDeduction(
      snapshot.dailyPoints,
      snapshot.bonusPoints,
      effectiveAmount
    );

    if (!deduction.ok) {
      if (Object.keys(updates).length > 0) {
        tx.update(userRef, updates);
      }
      return { ok: false, shortage: deduction.shortage, balance: snapshot };
    }

    updates.dailyPoints = deduction.dailyPointsAfter;
    updates.bonusPoints = deduction.bonusPointsAfter;
    tx.update(userRef, updates);

    recordTransaction(tx, {
      uid: params.uid,
      type: 'deduct',
      amount: effectiveAmount,
      bucket: deduction.bucket,
      description: params.description,
      notebookId: params.notebookId,
      now,
    });

    return {
      ok: true,
      deducted: effectiveAmount,
      bucket: deduction.bucket,
      balance: toSnapshot(
        snapshot.subscriptionTier,
        snapshot.subscriptionExpiresAtMs,
        deduction.dailyPointsAfter,
        snapshot.dailyResetAtMs,
        deduction.bonusPointsAfter
      ),
    };
  });
}

/** Applies a top-up bonus package or Pro monthly subscription inside a transaction. */
export async function applyPointPackage(
  uid: string,
  packageId: PointPackageId
): Promise<PointBalanceSnapshot> {
  const pkg = POINT_PACKAGES[packageId];
  const now = new Date();
  const nowMs = now.getTime();

  return adminDb.runTransaction(async (tx) => {
    const state = await resolveUserPointState(tx, uid, now);
    if (state.demoBillingUsedAtMs !== null) {
      throw new DemoPurchaseLimitError();
    }
    const { snapshot, updates, userRef } = state;
    updates.demoBillingUsedAt = Timestamp.fromDate(now);

    if (pkg.kind === 'subscription') {
      const durationDays = pkg.durationDays ?? PRO_SUBSCRIPTION_DAYS;
      const baseMs =
        snapshot.subscriptionTier === 'pro' &&
        snapshot.subscriptionExpiresAtMs !== null &&
        snapshot.subscriptionExpiresAtMs > nowMs
          ? snapshot.subscriptionExpiresAtMs
          : nowMs;
      const nextExpiresAt = new Date(baseMs + durationDays * MS_PER_DAY);
      const targetQuota = pkg.dailyQuotaAfter ?? PRO_DAILY_POINTS;
      const nextDailyPoints = Math.max(snapshot.dailyPoints, targetQuota);

      updates.subscriptionTier = 'pro';
      updates.subscriptionExpiresAt = Timestamp.fromDate(nextExpiresAt);
      updates.dailyPoints = nextDailyPoints;
      tx.update(userRef, updates);

      recordTransaction(tx, {
        uid,
        type: 'subscription',
        amount: targetQuota,
        bucket: 'daily',
        description: `Aktivasi paket ${pkg.label}`,
        now,
      });

      return toSnapshot(
        'pro',
        nextExpiresAt.getTime(),
        nextDailyPoints,
        snapshot.dailyResetAtMs,
        snapshot.bonusPoints
      );
    }

    const nextBonusPoints = snapshot.bonusPoints + pkg.bonusPointsAdded;
    updates.bonusPoints = nextBonusPoints;
    tx.update(userRef, updates);

    recordTransaction(tx, {
      uid,
      type: 'topup',
      amount: pkg.bonusPointsAdded,
      bucket: 'bonus',
      description: `Top up ${pkg.label}`,
      now,
    });

    return toSnapshot(
      snapshot.subscriptionTier,
      snapshot.subscriptionExpiresAtMs,
      snapshot.dailyPoints,
      snapshot.dailyResetAtMs,
      nextBonusPoints
    );
  });
}
