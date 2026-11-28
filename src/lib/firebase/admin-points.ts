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
    throw new Error('Profil pengguna tidak ditemukan.');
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
    snapshot: toSnapshot(
      effectiveTier,
      effectiveExpiresAtMs,
      dailyPoints,
      dailyResetAtMs,
      bonusPoints
    ),
  };
}

/** Ensures daily quota reset / Pro expiry is reflected and returns fresh balance. */
export async function ensureFreshDailyPoints(
  uid: string
): Promise<PointBalanceSnapshot> {
  const now = new Date();
  return adminDb.runTransaction(async (tx) => {
    const state = await resolveUserPointState(tx, uid, now);
    if (Object.keys(state.updates).length > 0) {
      tx.update(state.userRef, state.updates);
    }
    return state.snapshot;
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
    const { snapshot, updates, userRef } = state;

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
