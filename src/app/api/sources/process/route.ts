import { FieldValue } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import { AiServiceError } from '@/lib/ai/gemini-client';
import { adminDb } from '@/lib/firebase/admin';
import {
  refundReservedPoints,
  reservePoints,
  settleReservedPoints,
  type PointReservation,
} from '@/lib/firebase/admin-points';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import { calculateMediaTranscriptionCost } from '@/lib/points';
import {
  detectSourceType,
  estimateMediaDurationSeconds,
  extractSourceFromFile,
  extractSourceFromUrl,
} from '@/lib/sources/transcribe';
import {
  deleteStorageObjects,
  downloadStorageObject,
  isSafeUserTempPath,
  isValidFirestoreDocId,
} from '@/lib/supabase/storage';
import { MAX_SOURCE_FILE_SIZE_BYTES, MAX_SOURCE_FILE_SIZE_MB } from '@/types';

export const maxDuration = 60;

interface ProcessRequestBody {
  notebookId?: unknown;
  sourceId?: unknown;
  title?: unknown;
  fileName?: unknown;
  mimeType?: unknown;
  storagePath?: unknown;
  durationSeconds?: unknown;
  url?: unknown;
}

function asTrimmedString(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

export async function POST(req: Request): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: ProcessRequestBody;
  try {
    body = (await req.json()) as ProcessRequestBody;
  } catch {
    return NextResponse.json(
      { error: 'Payload JSON tidak valid.' },
      { status: 400 },
    );
  }

  const notebookId = asTrimmedString(body.notebookId);
  const rawSourceId = asTrimmedString(body.sourceId);
  const storagePath = asTrimmedString(body.storagePath);
  const rawUrl = asTrimmedString(body.url);

  if (!isValidFirestoreDocId(notebookId)) {
    return NextResponse.json(
      { error: 'ID notebook tidak valid.' },
      { status: 400 },
    );
  }
  if (rawSourceId && !isValidFirestoreDocId(rawSourceId)) {
    return NextResponse.json(
      { error: 'ID sumber tidak valid.' },
      { status: 400 },
    );
  }
  if (!storagePath && !rawUrl) {
    return NextResponse.json(
      { error: 'Berikan file yang diunggah atau URL sumber.' },
      { status: 400 },
    );
  }

  const notebookRef = adminDb.collection('notebooks').doc(notebookId);
  const notebookSnap = await notebookRef.get();
  if (!notebookSnap.exists) {
    return NextResponse.json(
      { error: 'Notebook tidak ditemukan.' },
      { status: 404 },
    );
  }

  const memberIds = notebookSnap.data()?.memberIds;
  if (!Array.isArray(memberIds) || !memberIds.includes(auth.uid)) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki akses ke notebook ini.' },
      { status: 403 },
    );
  }

  const sourcesCollection = notebookRef.collection('sources');
  const sourceId = rawSourceId || sourcesCollection.doc().id;
  const sourceRef = sourcesCollection.doc(sourceId);

  if (storagePath) {
    if (!isSafeUserTempPath(storagePath, notebookId, auth.uid)) {
      return NextResponse.json(
        { error: 'Path penyimpanan file sumber tidak valid.' },
        { status: 400 },
      );
    }

    const fileName = asTrimmedString(body.fileName) || 'materi';
    const title = asTrimmedString(body.title) || fileName;
    const mimeType = asTrimmedString(body.mimeType) || 'application/octet-stream';
    const clientDuration =
      typeof body.durationSeconds === 'number' &&
      Number.isFinite(body.durationSeconds)
        ? Math.max(0, Math.floor(body.durationSeconds))
        : 0;

    let reservation: PointReservation | null = null;
    try {
      const downloaded = await downloadStorageObject(storagePath);
      if (downloaded.size > MAX_SOURCE_FILE_SIZE_BYTES) {
        return NextResponse.json(
          { error: `Ukuran file melebihi batas maksimal ${MAX_SOURCE_FILE_SIZE_MB} MB.` },
          { status: 413 },
        );
      }

      const detectedType = detectSourceType(mimeType, fileName, null);
      const serverDuration = estimateMediaDurationSeconds(
        downloaded.buffer,
        mimeType,
        fileName,
      );
      const effectiveDuration = Math.max(clientDuration, serverDuration ?? 0);
      const transcriptionCost = calculateMediaTranscriptionCost(
        detectedType,
        effectiveDuration,
      );

      if (transcriptionCost > 0) {
        const reserved = await reservePoints(auth.uid, transcriptionCost);
        if (!reserved.ok) {
          return NextResponse.json(
            {
              error:
                'Poin tidak mencukupi untuk transkripsi media berdurasi lebih dari 50 menit.',
              code: 'INSUFFICIENT_POINTS',
              balance: reserved.balance,
            },
            { status: 402 },
          );
        }
        reservation = reserved.reservation;
      }

      const extracted = await extractSourceFromFile({
        buffer: downloaded.buffer,
        mimeType,
        fileName,
      });

      const metadata: Record<string, unknown> = { ...extracted.metadata };
      if (effectiveDuration > 0) {
        metadata.duration = effectiveDuration;
      }

      await sourceRef.set({
        id: sourceId,
        title,
        type: extracted.sourceType,
        originalUrl: null,
        storagePath: null,
        content: extracted.content,
        contentChunks: extracted.contentChunks,
        metadata,
        status: 'ready',
        errorMessage: null,
        isSelected: true,
        storageDeleted: true,
        addedBy: auth.uid,
        createdAt: FieldValue.serverTimestamp(),
      });

      let pointsUsed = 0;
      if (reservation) {
        const activeReservation = reservation;
        reservation = null;
        const settled = await settleReservedPoints({
          uid: auth.uid,
          reservation: activeReservation,
          totalAmount: transcriptionCost,
          description: `Transkripsi media (> 50 menit): ${title}`,
          notebookId,
        });
        pointsUsed = settled.deducted;
      }

      return NextResponse.json(
        {
          ok: true,
          sourceId,
          sourceType: extracted.sourceType,
          storageDeleted: true,
          pointsUsed,
          chunkCount: extracted.contentChunks.length,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    } catch (error) {
      if (reservation) {
        await refundReservedPoints(auth.uid, reservation);
      }
      console.error('[POST /api/sources/process] file error:', error);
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
        { error: 'Gagal memproses file sumber. Pastikan format file valid dan tidak rusak.' },
        { status: 422 },
      );
    } finally {
      // Mandatory auto-delete: remove temporary uploaded file from Storage after text extraction
      await deleteStorageObjects([storagePath]).catch((delErr) => {
        console.error(
          '[POST /api/sources/process] failed deleting temp file:',
          storagePath,
          delErr,
        );
      });
    }
  }

  try {
    const extracted = await extractSourceFromUrl(rawUrl);
    const title =
      asTrimmedString(body.title) ||
      extracted.metadata.domain ||
      rawUrl;

    await sourceRef.set({
      id: sourceId,
      title,
      type: 'url',
      originalUrl: rawUrl,
      storagePath: null,
      content: extracted.content,
      contentChunks: extracted.contentChunks,
      metadata: extracted.metadata,
      status: 'ready',
      errorMessage: null,
      isSelected: true,
      storageDeleted: true,
      addedBy: auth.uid,
      createdAt: FieldValue.serverTimestamp(),
    });

    return NextResponse.json(
      {
        ok: true,
        sourceId,
        sourceType: 'url',
        storageDeleted: true,
        pointsUsed: 0,
        chunkCount: extracted.contentChunks.length,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[POST /api/sources/process] url error:', error);
    const rawMsg = error instanceof Error ? error.message : '';
    const isSafeUrlMsg =
      rawMsg.startsWith('Format URL') ||
      rawMsg.startsWith('URL harus') ||
      rawMsg.startsWith('Alamat ') ||
      rawMsg.startsWith('Domain URL') ||
      rawMsg.startsWith('Ukuran halaman web') ||
      rawMsg.startsWith('Halaman gagal diakses') ||
      rawMsg.startsWith('Konten teks tidak ditemukan');
    return NextResponse.json(
      { error: isSafeUrlMsg ? rawMsg : 'URL tidak dapat diakses atau diproses saat ini.' },
      { status: 422 },
    );
  }
}
