import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import {
  createSignedUploadUrl,
  deleteStorageObjects,
  isSafeUserTempPath,
  isValidFirestoreDocId,
} from '@/lib/supabase/storage';
import { MAX_SOURCE_FILE_SIZE_BYTES, MAX_SOURCE_FILE_SIZE_MB } from '@/types';
import { sanitizeFileName } from '@/lib/text';

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

async function assertNotebookMember(notebookId: string, uid: string) {
  const snap = await adminDb.collection('notebooks').doc(notebookId).get();
  if (!snap.exists) {
    return NextResponse.json({ error: 'Notebook tidak ditemukan.' }, { status: 404 });
  }
  const members = Array.isArray(snap.data()?.memberIds)
    ? (snap.data()?.memberIds as string[])
    : [];
  if (!members.includes(uid)) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }
  return null;
}

export async function POST(req: Request): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Payload JSON tidak valid.' }, { status: 400 });
  }

  const notebookId = asString(body.notebookId);
  const sourceId = asString(body.sourceId);
  const fileName = asString(body.fileName);
  const fileSize = typeof body.fileSize === 'number' ? body.fileSize : 0;

  if (!isValidFirestoreDocId(notebookId) || !isValidFirestoreDocId(sourceId)) {
    return NextResponse.json(
      { error: 'notebookId atau sourceId tidak valid.' },
      { status: 400 },
    );
  }
  if (!fileName) {
    return NextResponse.json(
      { error: 'notebookId, sourceId, dan fileName wajib diisi.' },
      { status: 400 },
    );
  }

  if (fileSize > MAX_SOURCE_FILE_SIZE_BYTES) {
    return NextResponse.json(
      { error: `Ukuran file melebihi batas maksimal ${MAX_SOURCE_FILE_SIZE_MB} MB.` },
      { status: 413 },
    );
  }

  const memberError = await assertNotebookMember(notebookId, auth.uid);
  if (memberError) return memberError;

  const storagePath = `sources-temp/${notebookId}/${auth.uid}/${sourceId}/${sanitizeFileName(fileName)}`;
  if (!isSafeUserTempPath(storagePath, notebookId, auth.uid)) {
    return NextResponse.json({ error: 'Path upload tidak valid.' }, { status: 400 });
  }

  try {
    const signed = await createSignedUploadUrl(storagePath, { upsert: true });
    return NextResponse.json(signed, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal menyiapkan URL unggahan.';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

export async function DELETE(req: Request): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Payload JSON tidak valid.' }, { status: 400 });
  }

  const notebookId = asString(body.notebookId);
  const storagePath = asString(body.storagePath);
  if (!notebookId || !isSafeUserTempPath(storagePath, notebookId, auth.uid)) {
    return NextResponse.json(
      { error: 'Path file sementara tidak valid.' },
      { status: 400 },
    );
  }

  try {
    await deleteStorageObjects([storagePath]);
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal menghapus file sementara.';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
