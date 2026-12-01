import type { PointPackageId, SourceType, SubscriptionTier } from '../types';

export const FREE_DAILY_POINTS = 30;
export const PRO_DAILY_POINTS = 150;
export const MAX_FREE_AUDIO_VIDEO_SECONDS = 3000;
export const TRANSCRIPTION_OVER_LIMIT_COST = 1;
export const PRO_SUBSCRIPTION_DAYS = 30;
export const STUDIO_SUMMARY_COST = 1;
export const STUDIO_AUDIO_COST = 3;

export interface PointPackage {
  id: PointPackageId;
  label: string;
  kind: 'topup' | 'subscription';
  bonusPointsAdded: number;
  dailyQuotaAfter?: number;
  durationDays?: number;
  priceIdr: number;
}

export const POINT_PACKAGES: Record<PointPackageId, PointPackage> = {
  topup_100: {
    id: 'topup_100',
    label: '100 Poin Bonus',
    kind: 'topup',
    bonusPointsAdded: 100,
    priceIdr: 15000,
  },
  topup_500: {
    id: 'topup_500',
    label: '500 Poin Bonus',
    kind: 'topup',
    bonusPointsAdded: 500,
    priceIdr: 59000,
  },
  pro_monthly: {
    id: 'pro_monthly',
    label: 'CoNote Pro (30 Hari)',
    kind: 'subscription',
    bonusPointsAdded: 0,
    dailyQuotaAfter: PRO_DAILY_POINTS,
    durationDays: PRO_SUBSCRIPTION_DAYS,
    priceIdr: 49000,
  },
};

export function formatIdr(amount: number): string {
  return `Rp ${amount.toLocaleString('id-ID')}`;
}

export interface BucketDeductionSuccess {
  ok: true;
  dailyPointsAfter: number;
  bonusPointsAfter: number;
  totalAfter: number;
  spentDaily: number;
  spentBonus: number;
  bucket: 'daily' | 'bonus' | 'mixed';
}

export interface BucketDeductionFailure {
  ok: false;
  shortage: number;
}

export type BucketDeductionResult =
  | BucketDeductionSuccess
  | BucketDeductionFailure;

/** Returns the next 00:00:00.000 UTC instant after `now`. */
export function getNextUtcMidnight(now: Date = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0),
  );
}

/** Checks whether a user's Pro subscription is currently active. */
export function isProActive(
  tier: SubscriptionTier,
  subscriptionExpiresAtMs: number | null,
  nowMs: number = Date.now(),
): boolean {
  return (
    tier === 'pro' &&
    subscriptionExpiresAtMs !== null &&
    subscriptionExpiresAtMs > nowMs
  );
}

/** Returns the effective daily point allowance for a tier and expiry timestamp. */
export function getDailyAllowance(
  tier: SubscriptionTier,
  subscriptionExpiresAtMs: number | null,
  nowMs: number = Date.now(),
): number {
  return isProActive(tier, subscriptionExpiresAtMs, nowMs)
    ? PRO_DAILY_POINTS
    : FREE_DAILY_POINTS;
}

/** Computes post-response AI prompt cost: 0 on cache hit, else linear ceil(tokens / 1000) >= 1. */
export function calculatePromptPointCost(
  totalTokens: number,
  options?: { cacheHit?: boolean },
): number {
  if (options?.cacheHit) {
    return 0;
  }
  const safeTokens = Number.isFinite(totalTokens) ? Math.max(0, totalTokens) : 0;
  return Math.max(1, Math.ceil(safeTokens / 1000));
}

/** Computes transcription cost: 1 point only when audio/video exceeds 50 minutes (3000s). */
export function calculateMediaTranscriptionCost(
  sourceType: SourceType,
  durationSeconds?: number | null,
): number {
  const isAudioOrVideo =
    sourceType === 'audio' || sourceType === 'video' || sourceType === 'mp3';
  if (!isAudioOrVideo) {
    return 0;
  }
  const safeDuration =
    typeof durationSeconds === 'number' && Number.isFinite(durationSeconds)
      ? durationSeconds
      : 0;
  return safeDuration > MAX_FREE_AUDIO_VIDEO_SECONDS
    ? TRANSCRIPTION_OVER_LIMIT_COST
    : 0;
}

/** Deducts `amount` from daily points first, then bonus points, without going negative. */
export function calculateBucketDeduction(
  dailyPoints: number,
  bonusPoints: number,
  amount: number,
): BucketDeductionResult {
  const safeDaily = Number.isFinite(dailyPoints)
    ? Math.max(0, Math.floor(dailyPoints))
    : 0;
  const safeBonus = Number.isFinite(bonusPoints)
    ? Math.max(0, Math.floor(bonusPoints))
    : 0;
  const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.ceil(amount)) : 0;

  if (safeDaily + safeBonus < safeAmount) {
    return { ok: false, shortage: safeAmount - (safeDaily + safeBonus) };
  }

  const spentDaily = Math.min(safeDaily, safeAmount);
  const spentBonus = safeAmount - spentDaily;
  const dailyPointsAfter = safeDaily - spentDaily;
  const bonusPointsAfter = safeBonus - spentBonus;
  const bucket: 'daily' | 'bonus' | 'mixed' =
    spentDaily > 0 && spentBonus > 0
      ? 'mixed'
      : spentBonus > 0
        ? 'bonus'
        : 'daily';

  return {
    ok: true,
    dailyPointsAfter,
    bonusPointsAfter,
    totalAfter: dailyPointsAfter + bonusPointsAfter,
    spentDaily,
    spentBonus,
    bucket,
  };
}
