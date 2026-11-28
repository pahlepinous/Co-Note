import { FieldValue } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import { adminDb, adminStorage } from '@/lib/firebase/admin';
import {
  deductPoints,
  requireAvailablePoints,
} from '@/lib/firebase/admin-points';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import { calculateMediaTranscriptionCost } from '@/lib/points';
import {
  detectSourceType,
  extractSourceFromFile,
  extractSourceFromUrl,
} from '@/lib/sources/transcribe';
import { MAX_SOURCE_FILE_SIZE_BYTES } from '@/types';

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

function isSafeUserTempPath(
  storagePath: string,
  notebookId: string,
  uid: string,
): boolean {
  const expectedPrefix = `sources-temp/${notebookId}/${uid}/`;
  return (
    storagePath.startsWith(expectedPrefix) &&
    !storagePath.includes('..') &&
    storagePath.length > expectedPrefix.length
  );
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
  const storagePath = asTrimmedString(body.storagePath);
  const rawUrl = asTrimmedString(body.url);

  if (!notebookId) {
    return NextResponse.json(
      { error: 'ID notebook wajib diisi.' },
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
  const sourceId = asTrimmedString(body.sourceId) || sourcesCollection.doc().id;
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
    const durationSeconds =
      typeof body.durationSeconds === 'number' &&
      Number.isFinite(body.durationSeconds)
        ? Math.max(0, Math.floor(body.durationSeconds))
        : 0;

    const bucket = adminStorage.bucket();
    const fileRef = bucket.file(storagePath);

    try {
      const [fileMeta] = await fileRef.getMetadata();
      const rawSize = Number(fileMeta.size ?? 0);
      if (rawSize > MAX_SOURCE_FILE_SIZE_BYTES) {
        return NextResponse.json(
          { error: 'Ukuran file melebihi batas maksimal 50 MB.' },
          { status: 413 },
        );
      }

      const detectedType = detectSourceType(mimeType, fileName, null);
      const transcriptionCost = calculateMediaTranscriptionCost(
        detectedType,
        durationSeconds,
      );

      if (transcriptionCost > 0) {
        const check = await requireAvailablePoints(auth.uid, transcriptionCost);
        if (!check.ok) {
          return NextResponse.json(
            {
              error:
                'Poin tidak mencukupi untuk transkripsi media berdurasi lebih dari 50 menit.',
              code: 'INSUFFICIENT_POINTS',
              balance: check.balance,
            },
            { status: 402 },
          );
        }
      }

      const [buffer] = await fileRef.download();
      const extracted = await extractSourceFromFile({
        buffer,
        mimeType,
        fileName,
      });

      let pointsUsed = 0;
      if (transcriptionCost > 0) {
        const deduction = await deductPoints({
          uid: auth.uid,
          amount: transcriptionCost,
          description: `Transkripsi media (> 50 menit): ${title}`,
          notebookId,
        });
        if (!deduction.ok) {
          return NextResponse.json(
            {
              error:
                'Poin tidak mencukupi untuk menyelesaikan transkripsi media.',
              code: 'INSUFFICIENT_POINTS',
              balance: deduction.balance,
            },
            { status: 402 },
          );
        }
        pointsUsed = deduction.deducted;
      }

      const metadata: Record<string, unknown> = { ...extracted.metadata };
      if (durationSeconds > 0) {
        metadata.duration = durationSeconds;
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
      console.error('[POST /api/sources/process] file error:', error);
      const message =
        error instanceof Error ? error.message : 'Gagal memproses file sumber.';
      return NextResponse.json({ error: message }, { status: 422 });
    } finally {
      // Mandatory auto-delete: remove temporary uploaded file from Storage after text extraction
      await fileRef.delete({ ignoreNotFound: true }).catch((delErr) => {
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
    const message =
      error instanceof Error ? error.message : 'URL tidak dapat diakses.';
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
