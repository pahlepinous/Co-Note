import { describe, it, expect } from 'vitest';
import {
  FREE_DAILY_POINTS,
  MAX_FREE_AUDIO_VIDEO_SECONDS,
  POINT_PACKAGES,
  PRO_DAILY_POINTS,
  TRANSCRIPTION_OVER_LIMIT_COST,
  calculateBucketDeduction,
  calculateMediaTranscriptionCost,
  calculatePromptPointCost,
  getDailyAllowance,
  getNextUtcMidnight,
  isProActive,
} from '../points';

describe('POINT_PACKAGES', () => {
  it('defines expected topup and subscription packages', () => {
    expect(POINT_PACKAGES.topup_100.bonusPointsAdded).toBe(100);
    expect(POINT_PACKAGES.topup_500.bonusPointsAdded).toBe(500);
    expect(POINT_PACKAGES.pro_monthly.kind).toBe('subscription');
    expect(POINT_PACKAGES.pro_monthly.dailyQuotaAfter).toBe(PRO_DAILY_POINTS);
  });
});

describe('getNextUtcMidnight', () => {
  it('returns next 00:00 UTC on the following day', () => {
    const now = new Date('2026-11-27T14:35:10.500Z');
    const next = getNextUtcMidnight(now);
    expect(next.toISOString()).toBe('2026-11-28T00:00:00.000Z');
  });

  it('advances a full day when already at exact 00:00 UTC', () => {
    const midnight = new Date('2026-11-27T00:00:00.000Z');
    expect(getNextUtcMidnight(midnight).toISOString()).toBe(
      '2026-11-28T00:00:00.000Z'
    );
  });

  it('handles year rollover cleanly in UTC', () => {
    const newYearEve = new Date('2026-12-31T23:59:59.999Z');
    expect(getNextUtcMidnight(newYearEve).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z'
    );
  });
});

describe('isProActive and getDailyAllowance', () => {
  const now = Date.UTC(2026, 10, 27, 12, 0, 0);

  it('treats free tier as inactive and grants FREE_DAILY_POINTS', () => {
    const future = now + 86_400_000;
    expect(isProActive('free', future, now)).toBe(false);
    expect(getDailyAllowance('free', future, now)).toBe(FREE_DAILY_POINTS);
  });

  it('treats active pro subscription as PRO_DAILY_POINTS', () => {
    const future = now + 86_400_000;
    expect(isProActive('pro', future, now)).toBe(true);
    expect(getDailyAllowance('pro', future, now)).toBe(PRO_DAILY_POINTS);
  });

  it('falls back to FREE_DAILY_POINTS when pro subscription is expired or missing expiry', () => {
    expect(isProActive('pro', now, now)).toBe(false);
    expect(isProActive('pro', now - 1000, now)).toBe(false);
    expect(isProActive('pro', null, now)).toBe(false);
    expect(getDailyAllowance('pro', now - 1000, now)).toBe(FREE_DAILY_POINTS);
  });
});

describe('calculatePromptPointCost', () => {
  it('charges 0 points on context cache hit', () => {
    expect(calculatePromptPointCost(5000, { cacheHit: true })).toBe(0);
    expect(calculatePromptPointCost(0, { cacheHit: true })).toBe(0);
  });

  it('charges minimum 1 point and scales linearly by 1000 tokens without cap', () => {
    expect(calculatePromptPointCost(0)).toBe(1);
    expect(calculatePromptPointCost(-50)).toBe(1);
    expect(calculatePromptPointCost(1)).toBe(1);
    expect(calculatePromptPointCost(1000)).toBe(1);
    expect(calculatePromptPointCost(1001)).toBe(2);
    expect(calculatePromptPointCost(3500)).toBe(4);
    expect(calculatePromptPointCost(10_000)).toBe(10);
  });
});

describe('calculateMediaTranscriptionCost', () => {
  it('charges 0 points for document, text, and url sources regardless of duration', () => {
    expect(calculateMediaTranscriptionCost('pdf', 9999)).toBe(0);
    expect(calculateMediaTranscriptionCost('docx', 9999)).toBe(0);
    expect(calculateMediaTranscriptionCost('text', 9999)).toBe(0);
    expect(calculateMediaTranscriptionCost('url', 9999)).toBe(0);
  });

  it('charges 0 points for audio/video within 50 minutes and 1 point above 50 minutes', () => {
    expect(calculateMediaTranscriptionCost('audio', null)).toBe(0);
    expect(
      calculateMediaTranscriptionCost('audio', MAX_FREE_AUDIO_VIDEO_SECONDS)
    ).toBe(0);
    expect(
      calculateMediaTranscriptionCost('mp3', MAX_FREE_AUDIO_VIDEO_SECONDS)
    ).toBe(0);
    expect(
      calculateMediaTranscriptionCost('video', MAX_FREE_AUDIO_VIDEO_SECONDS)
    ).toBe(0);

    expect(
      calculateMediaTranscriptionCost(
        'audio',
        MAX_FREE_AUDIO_VIDEO_SECONDS + 1
      )
    ).toBe(TRANSCRIPTION_OVER_LIMIT_COST);
    expect(
      calculateMediaTranscriptionCost('mp3', MAX_FREE_AUDIO_VIDEO_SECONDS + 1)
    ).toBe(TRANSCRIPTION_OVER_LIMIT_COST);
    expect(
      calculateMediaTranscriptionCost(
        'video',
        MAX_FREE_AUDIO_VIDEO_SECONDS + 1
      )
    ).toBe(TRANSCRIPTION_OVER_LIMIT_COST);
  });
});

describe('calculateBucketDeduction', () => {
  it('deducts from dailyPoints first without touching bonusPoints when sufficient', () => {
    expect(calculateBucketDeduction(30, 100, 12)).toEqual({
      ok: true,
      dailyPointsAfter: 18,
      bonusPointsAfter: 100,
      totalAfter: 118,
      spentDaily: 12,
      spentBonus: 0,
      bucket: 'daily',
    });
  });

  it('spills over into bonusPoints and tags mixed bucket when dailyPoints is exhausted', () => {
    expect(calculateBucketDeduction(5, 100, 12)).toEqual({
      ok: true,
      dailyPointsAfter: 0,
      bonusPointsAfter: 93,
      totalAfter: 93,
      spentDaily: 5,
      spentBonus: 7,
      bucket: 'mixed',
    });
  });

  it('deducts exclusively from bonusPoints when dailyPoints is 0', () => {
    expect(calculateBucketDeduction(0, 50, 10)).toEqual({
      ok: true,
      dailyPointsAfter: 0,
      bonusPointsAfter: 40,
      totalAfter: 40,
      spentDaily: 0,
      spentBonus: 10,
      bucket: 'bonus',
    });
  });

  it('returns insufficient balance shortage without partial mutation', () => {
    expect(calculateBucketDeduction(3, 4, 10)).toEqual({
      ok: false,
      shortage: 3,
    });
  });

  it('handles zero or negative deduction amounts cleanly', () => {
    expect(calculateBucketDeduction(10, 20, 0)).toEqual({
      ok: true,
      dailyPointsAfter: 10,
      bonusPointsAfter: 20,
      totalAfter: 30,
      spentDaily: 0,
      spentBonus: 0,
      bucket: 'daily',
    });
  });
});
