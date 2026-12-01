import { randomUUID } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import {
  buildChatCacheKey,
  generateGroundedAnswer,
  type ChatHistoryTurn,
  type SourceContextItem,
} from '@/lib/ai/chat';
import { AiServiceError } from '@/lib/ai/gemini-client';
import { adminDb } from '@/lib/firebase/admin';
import {
  refundReservedPoints,
  reservePoints,
  settleReservedPoints,
  type PointReservation,
} from '@/lib/firebase/admin-points';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import { calculatePromptPointCost } from '@/lib/points';
import { isValidFirestoreDocId } from '@/lib/supabase/storage';
import type { Citation, SourceType } from '@/types';

export const maxDuration = 60;

const LOCK_TTL_MS = 150_000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MINUTE_LIMIT = 10;
const DAILY_LIMIT = 200;

interface ChatRequestBody {
  notebookId?: unknown;
  question?: unknown;
}

interface SenderIdentity {
  displayName: string;
  avatarUrl: string | null;
}

async function resolveSenderIdentity(
  notebookId: string,
  uid: string,
): Promise<SenderIdentity> {
  const [memberSnap, userSnap] = await Promise.all([
    adminDb.collection('notebooks').doc(notebookId).collection('members').doc(uid).get(),
    adminDb.collection('users').doc(uid).get(),
  ]);

  const m = memberSnap.data() ?? {};
  const u = userSnap.data() ?? {};

  const displayName =
    (typeof m.displayName === 'string' && m.displayName.trim()) ||
    (typeof u.displayName === 'string' && u.displayName.trim()) ||
    (typeof u.email === 'string' ? u.email.split('@')[0] : '') ||
    'Anggota';

  const avatarUrl =
    (typeof m.avatarUrl === 'string' && m.avatarUrl) ||
    (typeof u.avatarUrl === 'string' && u.avatarUrl) ||
    (typeof u.photoURL === 'string' && u.photoURL) ||
    null;

  return { displayName, avatarUrl };
}

async function checkAndIncrementRateLimit(
  uid: string,
): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
  const nowMs = Date.now();
  const oneMinuteAgoMs = nowMs - 60_000;
  const nextUtcMidnightMs = Date.UTC(
    new Date(nowMs).getUTCFullYear(),
    new Date(nowMs).getUTCMonth(),
    new Date(nowMs).getUTCDate() + 1,
    0,
    0,
    0,
    0,
  );
  const limitRef = adminDb.collection('rateLimits').doc(uid);

  return adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(limitRef);
    const data = snap.data() ?? {};
    const resetAtMs =
      data.dailyResetAt && typeof data.dailyResetAt.toMillis === 'function'
        ? (data.dailyResetAt.toMillis() as number)
        : 0;

    const dailyCount = resetAtMs > nowMs && typeof data.dailyCount === 'number'
      ? data.dailyCount
      : 0;
    const effectiveResetMs = resetAtMs > nowMs ? resetAtMs : nextUtcMidnightMs;

    const rawTimestamps = Array.isArray(data.minuteTimestamps)
      ? data.minuteTimestamps
      : [];
    const recentMs = rawTimestamps
      .map((ts) =>
        ts && typeof ts.toMillis === 'function' ? (ts.toMillis() as number) : 0,
      )
      .filter((ms) => ms > oneMinuteAgoMs);

    if (recentMs.length >= MINUTE_LIMIT) {
      const oldestMs = Math.min(...recentMs);
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldestMs + 60_000 - nowMs) / 1000),
      );
      return { allowed: false, retryAfterSeconds };
    }

    if (dailyCount >= DAILY_LIMIT) {
      const retryAfterSeconds = Math.max(
        60,
        Math.ceil((effectiveResetMs - nowMs) / 1000),
      );
      return { allowed: false, retryAfterSeconds };
    }

    const updatedMinutes = [
      ...recentMs.map((ms) => Timestamp.fromMillis(ms)),
      Timestamp.fromMillis(nowMs),
    ];

    tx.set(limitRef, {
      dailyCount: dailyCount + 1,
      dailyResetAt: Timestamp.fromMillis(effectiveResetMs),
      minuteTimestamps: updatedMinutes,
    });

    return { allowed: true };
  });
}

async function persistConversationTurn(params: {
  notebookId: string;
  uid: string;
  sender: SenderIdentity;
  question: string;
  answer: string;
  citations: Citation[];
  pointsUsed: number;
}): Promise<void> {
  const aiMessagesRef = adminDb
    .collection('notebooks')
    .doc(params.notebookId)
    .collection('aiMessages');
  const nowMs = Date.now();
  const userDoc = aiMessagesRef.doc();
  const assistantDoc = aiMessagesRef.doc();
  const batch = adminDb.batch();

  batch.set(userDoc, {
    id: userDoc.id,
    role: 'user',
    content: params.question,
    citations: [],
    askedBy: params.uid,
    askedByName: params.sender.displayName,
    askedByAvatar: params.sender.avatarUrl,
    createdAt: Timestamp.fromMillis(nowMs),
  });

  batch.set(assistantDoc, {
    id: assistantDoc.id,
    role: 'assistant',
    content: params.answer,
    citations: params.citations,
    pointsUsed: params.pointsUsed,
    askedBy: params.uid,
    askedByName: params.sender.displayName,
    askedByAvatar: params.sender.avatarUrl,
    createdAt: Timestamp.fromMillis(nowMs + 1),
  });

  await batch.commit();
}

export async function POST(req: Request): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: ChatRequestBody;
  try {
    body = (await req.json()) as ChatRequestBody;
  } catch {
    return NextResponse.json({ error: 'Payload JSON tidak valid.' }, { status: 400 });
  }

  const notebookId = typeof body.notebookId === 'string' ? body.notebookId.trim() : '';
  const question = typeof body.question === 'string' ? body.question.trim() : '';

  if (!isValidFirestoreDocId(notebookId)) {
    return NextResponse.json({ error: 'ID notebook tidak valid.' }, { status: 400 });
  }
  if (!question || question.length > 2000) {
    return NextResponse.json(
      { error: 'Pertanyaan harus antara 1 hingga 2000 karakter.' },
      { status: 400 },
    );
  }

  const notebookRef = adminDb.collection('notebooks').doc(notebookId);
  const initialSnap = await notebookRef.get();
  if (!initialSnap.exists) {
    return NextResponse.json({ error: 'Notebook tidak ditemukan.' }, { status: 404 });
  }

  const initialMembers = initialSnap.data()?.memberIds;
  if (!Array.isArray(initialMembers) || !initialMembers.includes(auth.uid)) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki akses ke notebook ini.' },
      { status: 403 },
    );
  }

  const sender = await resolveSenderIdentity(notebookId, auth.uid);
  const lockNowMs = Date.now();
  const lockId = randomUUID();

  const lockResult = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(notebookRef);
    const data = snap.data() ?? {};
    const existingLock = data.aiLock as
      | { displayName?: string; expiresAtMs?: number }
      | null
      | undefined;

    if (
      existingLock &&
      typeof existingLock.expiresAtMs === 'number' &&
      existingLock.expiresAtMs > lockNowMs
    ) {
      return {
        acquired: false as const,
        lockedBy: existingLock.displayName || 'Anggota lain',
      };
    }

    tx.update(notebookRef, {
      aiLock: {
        lockId,
        uid: auth.uid,
        displayName: sender.displayName,
        avatarUrl: sender.avatarUrl,
        questionPreview: question.slice(0, 120),
        startedAtMs: lockNowMs,
        expiresAtMs: lockNowMs + LOCK_TTL_MS,
      },
    });
    return { acquired: true as const };
  });

  if (!lockResult.acquired) {
    return NextResponse.json(
      {
        error: `${lockResult.lockedBy} sedang memproses pertanyaan AI. Tunggu hingga selesai.`,
        code: 'AI_BUSY',
        lockedBy: lockResult.lockedBy,
      },
      { status: 409 },
    );
  }

  let reservation: PointReservation | null = null;
  try {
    const sourcesSnap = await notebookRef.collection('sources').get();
    const readySources: SourceContextItem[] = sourcesSnap.docs
      .map((d) => {
        const s = d.data();
        return {
          docId: d.id,
          data: s,
        };
      })
      .filter(
        ({ data: s }) =>
          s.status === 'ready' &&
          s.isSelected !== false &&
          typeof s.content === 'string',
      )
      .map(({ docId, data: s }) => ({
        id: typeof s.id === 'string' && s.id ? s.id : docId,
        title: typeof s.title === 'string' ? s.title : 'Sumber',
        type: (typeof s.type === 'string' ? s.type : 'text') as SourceType,
        content: s.content as string,
        contentChunks: Array.isArray(s.contentChunks)
          ? (s.contentChunks.filter((c) => typeof c === 'string') as string[])
          : [],
      }))
      .filter((s) => s.id.length > 0 && s.content.trim().length > 0);

    if (readySources.length === 0) {
      return NextResponse.json(
        {
          error:
            'Belum ada sumber belajar aktif. Unggah atau centang minimal 1 sumber di panel Sumber terlebih dahulu.',
          code: 'NO_ACTIVE_SOURCES',
        },
        { status: 400 },
      );
    }

    const rateCheck = await checkAndIncrementRateLimit(auth.uid);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `Terlalu banyak permintaan. Coba lagi dalam ${rateCheck.retryAfterSeconds} detik.`,
          code: 'RATE_LIMITED',
          retryAfterSeconds: rateCheck.retryAfterSeconds,
        },
        { status: 429 },
      );
    }

    const recentSnap = await notebookRef
      .collection('aiMessages')
      .orderBy('createdAt', 'desc')
      .limit(20)
      .get();

    const history: ChatHistoryTurn[] = recentSnap.docs
      .map((d) => d.data())
      .reverse()
      .filter(
        (m) =>
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.content === 'string',
      )
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content as string,
      }));

    const cacheKey = buildChatCacheKey(question, readySources, history);
    const cacheRef = notebookRef.collection('aiCache').doc(cacheKey);
    const cacheSnap = await cacheRef.get();
    const cacheData = cacheSnap.data();

    if (
      cacheSnap.exists &&
      cacheData &&
      cacheData.ttl &&
      typeof cacheData.ttl.toMillis === 'function' &&
      cacheData.ttl.toMillis() > Date.now() &&
      typeof cacheData.answer === 'string'
    ) {
      const cachedCitations = Array.isArray(cacheData.citations)
        ? (cacheData.citations as Citation[])
        : [];
      await persistConversationTurn({
        notebookId,
        uid: auth.uid,
        sender,
        question,
        answer: cacheData.answer,
        citations: cachedCitations,
        pointsUsed: 0,
      });

      return NextResponse.json(
        {
          ok: true,
          cacheHit: true,
          pointsUsed: 0,
          answer: cacheData.answer,
          citations: cachedCitations,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const reserved = await reservePoints(auth.uid, 1);
    if (!reserved.ok) {
      return NextResponse.json(
        {
          error: 'Saldo poin Anda habis. Top-up atau upgrade Pro untuk melanjutkan.',
          code: 'INSUFFICIENT_POINTS',
          balance: reserved.balance,
        },
        { status: 402 },
      );
    }
    reservation = reserved.reservation;

    const aiResult = await generateGroundedAnswer({
      question,
      sources: readySources,
      history,
    });

    const rawCost = calculatePromptPointCost(aiResult.totalTokens, {
      cacheHit: false,
    });
    const activeReservation = reservation;
    reservation = null;
    const settled = await settleReservedPoints({
      uid: auth.uid,
      reservation: activeReservation,
      totalAmount: rawCost,
      description: `Tanya AI: ${question.slice(0, 50)}`,
      notebookId,
    });

    const pointsUsed = settled.deducted;

    await Promise.all([
      cacheRef.set({
        question,
        answer: aiResult.answer,
        citations: aiResult.citations,
        createdAt: FieldValue.serverTimestamp(),
        ttl: Timestamp.fromMillis(Date.now() + CACHE_TTL_MS),
      }),
      persistConversationTurn({
        notebookId,
        uid: auth.uid,
        sender,
        question,
        answer: aiResult.answer,
        citations: aiResult.citations,
        pointsUsed,
      }),
    ]);

    return NextResponse.json(
      {
        ok: true,
        cacheHit: false,
        pointsUsed,
        answer: aiResult.answer,
        citations: aiResult.citations,
        balance: settled.balance,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    if (reservation) {
      await refundReservedPoints(auth.uid, reservation);
    }
    console.error('[POST /api/chat]', error);
    if (error instanceof AiServiceError) {
      return NextResponse.json(
        {
          error: error.message,
          ...(error.code ? { code: error.code } : {}),
        },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: 'Terjadi gangguan saat memproses pertanyaan AI.' },
      { status: 500 },
    );
  } finally {
    await adminDb
      .runTransaction(async (tx) => {
        const snap = await tx.get(notebookRef);
        const currentLock = snap.data()?.aiLock as { lockId?: string } | null | undefined;
        if (currentLock?.lockId === lockId) {
          tx.update(notebookRef, { aiLock: null });
        }
      })
      .catch((err) => {
        console.error('[POST /api/chat] failed to release aiLock:', err);
      });
  }
}
