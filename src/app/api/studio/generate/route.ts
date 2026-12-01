import { randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import type { SourceContextItem } from '@/lib/ai/chat';
import { AiServiceError } from '@/lib/ai/gemini-client';
import {
  buildStudioSourceSignature,
  generateAudioOverview,
  generateStructuredSummary,
} from '@/lib/ai/studio';
import { adminDb } from '@/lib/firebase/admin';
import {
  refundReservedPoints,
  reservePoints,
  settleReservedPoints,
  type PointReservation,
} from '@/lib/firebase/admin-points';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import { STUDIO_AUDIO_COST, STUDIO_SUMMARY_COST } from '@/lib/points';
import {
  buildSignedMediaUrl,
  deleteStorageObjects,
  isValidFirestoreDocId,
  uploadStorageObject,
} from '@/lib/supabase/storage';
import type { SourceType, StudioOutputType } from '@/types';

export const maxDuration = 60;

const LOCK_TTL_MS = 70_000;

interface GenerateRequestBody {
  notebookId?: unknown;
  type?: unknown;
  forceRegenerate?: unknown;
}

async function resolveDisplayName(notebookId: string, uid: string): Promise<string> {
  const [memberSnap, userSnap] = await Promise.all([
    adminDb.collection('notebooks').doc(notebookId).collection('members').doc(uid).get(),
    adminDb.collection('users').doc(uid).get(),
  ]);
  const m = memberSnap.data() ?? {};
  const u = userSnap.data() ?? {};

  return (
    (typeof m.displayName === 'string' && m.displayName.trim()) ||
    (typeof u.displayName === 'string' && u.displayName.trim()) ||
    (typeof u.email === 'string' ? u.email.split('@')[0] : '') ||
    'Anggota'
  );
}

export async function GET(req: Request): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const notebookId = searchParams.get('notebookId')?.trim() ?? '';
  if (!isValidFirestoreDocId(notebookId)) {
    return NextResponse.json({ error: 'Parameter notebookId tidak valid.' }, { status: 400 });
  }

  try {
    const notebookRef = adminDb.collection('notebooks').doc(notebookId);
    const snap = await notebookRef.get();
    if (!snap.exists) {
      return NextResponse.json({ error: 'Notebook tidak ditemukan.' }, { status: 404 });
    }

    const memberIds = Array.isArray(snap.data()?.memberIds) ? snap.data()?.memberIds : [];
    if (!memberIds.includes(auth.uid)) {
      return NextResponse.json({ error: 'Anda bukan anggota notebook ini.' }, { status: 403 });
    }

    const outputsSnap = await notebookRef.collection('studioOutputs').get();
    const outputs = outputsSnap.docs
      .map((d) => {
        const data = d.data();
        const createdAtMs =
          data.createdAt && typeof data.createdAt.toMillis === 'function'
            ? (data.createdAt.toMillis() as number)
            : 0;
        const audioUrl =
          data.type === 'audio' && typeof data.audioPath === 'string'
            ? buildSignedMediaUrl(data.audioPath)
            : (data.audioUrl ?? null);

        return {
          ...data,
          id: d.id,
          createdAtMs,
          ...(data.type === 'audio' ? { audioUrl } : {}),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    return NextResponse.json(
      { ok: true, outputs },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[GET /api/studio/generate]', error);
    return NextResponse.json({ error: 'Gagal memuat output Studio.' }, { status: 500 });
  }
}

export async function POST(req: Request): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: GenerateRequestBody;
  try {
    body = (await req.json()) as GenerateRequestBody;
  } catch {
    return NextResponse.json({ error: 'Payload JSON tidak valid.' }, { status: 400 });
  }

  const notebookId = typeof body.notebookId === 'string' ? body.notebookId.trim() : '';
  const type = body.type === 'summary' || body.type === 'audio' ? (body.type as StudioOutputType) : null;
  const forceRegenerate = body.forceRegenerate === true;

  if (!isValidFirestoreDocId(notebookId) || !type) {
    return NextResponse.json(
      { error: 'Parameter notebookId atau jenis output Studio tidak valid.' },
      { status: 400 },
    );
  }

  const notebookRef = adminDb.collection('notebooks').doc(notebookId);
  const initialSnap = await notebookRef.get();
  if (!initialSnap.exists) {
    return NextResponse.json({ error: 'Notebook tidak ditemukan.' }, { status: 404 });
  }

  const initialData = initialSnap.data() ?? {};
  const memberIds = Array.isArray(initialData.memberIds) ? initialData.memberIds : [];
  if (!memberIds.includes(auth.uid)) {
    return NextResponse.json(
      { error: 'Anda bukan anggota notebook ini.' },
      { status: 403 },
    );
  }

  const displayName = await resolveDisplayName(notebookId, auth.uid);
  const notebookTitle =
    typeof initialData.title === 'string' && initialData.title.trim()
      ? initialData.title.trim()
      : 'Notebook';

  const sourcesSnap = await notebookRef.collection('sources').get();
  const readySources: SourceContextItem[] = sourcesSnap.docs
    .map((d) => ({ docId: d.id, data: d.data() }))
    .filter(
      ({ data: s }) =>
        s.status === 'ready' && s.isSelected !== false && typeof s.content === 'string',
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

  const sourceSignature = buildStudioSourceSignature(readySources);
  const outputsCol = notebookRef.collection('studioOutputs');

  if (!forceRegenerate) {
    const existingSnap = await outputsCol.get();
    const cachedDoc = existingSnap.docs
      .map((d) => ({ id: d.id, data: d.data() }))
      .find(
        ({ data }) =>
          data.type === type && data.sourceSignature === sourceSignature,
      );

    if (cachedDoc) {
      const refreshedUrl =
        type === 'audio' && typeof cachedDoc.data.audioPath === 'string'
          ? buildSignedMediaUrl(cachedDoc.data.audioPath)
          : cachedDoc.data.audioUrl ?? null;

      return NextResponse.json(
        {
          ok: true,
          cacheHit: true,
          pointsUsed: 0,
          output: {
            id: cachedDoc.id,
            ...cachedDoc.data,
            ...(type === 'audio' ? { audioUrl: refreshedUrl } : {}),
          },
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  const lockId = randomUUID();
  const lockNowMs = Date.now();
  const lockResult = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(notebookRef);
    const data = snap.data() ?? {};
    const existing = data.studioLock as
      | { displayName?: string; expiresAtMs?: number; uid?: string }
      | null
      | undefined;

    if (
      existing &&
      typeof existing.expiresAtMs === 'number' &&
      existing.expiresAtMs > lockNowMs
    ) {
      return {
        acquired: false as const,
        lockedBy: existing.displayName || 'Anggota lain',
      };
    }

    tx.update(notebookRef, {
      studioLock: {
        lockId,
        uid: auth.uid,
        displayName,
        type,
        startedAtMs: lockNowMs,
        expiresAtMs: lockNowMs + LOCK_TTL_MS,
      },
    });
    return { acquired: true as const };
  });

  if (!lockResult.acquired) {
    return NextResponse.json(
      {
        error: `${lockResult.lockedBy} sedang membuat materi Studio. Tunggu hingga selesai.`,
        code: 'STUDIO_BUSY',
        lockedBy: lockResult.lockedBy,
      },
      { status: 409 },
    );
  }

  let reservation: PointReservation | null = null;
  let uploadedAudioPath: string | null = null;

  try {

    const cost = type === 'audio' ? STUDIO_AUDIO_COST : STUDIO_SUMMARY_COST;
    const reserved = await reservePoints(auth.uid, cost);
    if (!reserved.ok) {
      return NextResponse.json(
        {
          error: `Saldo poin tidak cukup (butuh ${cost} poin). Top-up atau tunggu reset harian.`,
          code: 'INSUFFICIENT_POINTS',
          balance: reserved.balance,
        },
        { status: 402 },
      );
    }
    reservation = reserved.reservation;

    const outputRef = outputsCol.doc();
    const nowMs = Date.now();
    const sourceIds = readySources.map((s) => s.id);
    const sourceTitles = readySources.map((s) => s.title);

    let payloadToStore: Record<string, unknown>;

    if (type === 'summary') {
      const summary = await generateStructuredSummary({
        notebookTitle,
        sources: readySources,
      });

      payloadToStore = {
        id: outputRef.id,
        type: 'summary',
        title: summary.title,
        sourceIds,
        sourceTitles,
        sourceSignature,
        summary,
        pointsUsed: cost,
        createdBy: auth.uid,
        createdByName: displayName,
        createdAt: Timestamp.fromMillis(nowMs),
      };
    } else {
      const audioOverview = await generateAudioOverview({
        notebookTitle,
        sources: readySources,
      });

      const audioPath = `studio-audio/${notebookId}/${outputRef.id}.wav`;
      await uploadStorageObject(audioPath, audioOverview.audioBuffer, audioOverview.mimeType);
      uploadedAudioPath = audioPath;
      const audioUrl = buildSignedMediaUrl(audioPath, String(nowMs));

      payloadToStore = {
        id: outputRef.id,
        type: 'audio',
        title: audioOverview.title,
        sourceIds,
        sourceTitles,
        sourceSignature,
        dialogue: audioOverview.dialogue,
        audioPath,
        audioUrl,
        pointsUsed: cost,
        createdBy: auth.uid,
        createdByName: displayName,
        createdAt: Timestamp.fromMillis(nowMs),
      };
    }

    await outputRef.set(payloadToStore);

    const activeReservation = reservation;
    reservation = null;
    const settled = await settleReservedPoints({
      uid: auth.uid,
      reservation: activeReservation,
      totalAmount: cost,
      description:
        type === 'audio'
          ? `Studio Ringkasan Audio: ${notebookTitle.slice(0, 40)}`
          : `Studio Rangkuman PDF: ${notebookTitle.slice(0, 40)}`,
      notebookId,
    });

    return NextResponse.json(
      {
        ok: true,
        cacheHit: false,
        pointsUsed: settled.deducted,
        balance: settled.balance,
        output: payloadToStore,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    if (reservation) {
      await refundReservedPoints(auth.uid, reservation);
    }
    if (uploadedAudioPath) {
      await deleteStorageObjects([uploadedAudioPath]).catch(() => undefined);
    }
    console.error('[POST /api/studio/generate]', error);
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
      { error: 'Terjadi gangguan saat membuat materi Studio.' },
      { status: 500 },
    );
  } finally {
    await adminDb
      .runTransaction(async (tx) => {
        const snap = await tx.get(notebookRef);
        const currentLock = snap.data()?.studioLock as { lockId?: string } | null | undefined;
        if (currentLock?.lockId === lockId) {
          tx.update(notebookRef, { studioLock: null });
        }
      })
      .catch((err) => {
        console.error('[POST /api/studio/generate] failed to release studioLock:', err);
      });
  }
}
