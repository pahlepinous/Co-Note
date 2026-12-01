import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import {
  buildSignedMediaUrl,
  deleteStorageObjects,
  extractNotebookCoverStoragePath,
  isValidFirestoreDocId,
  SupabaseStorageError,
  uploadStorageObject,
} from '@/lib/supabase/storage';
import {
  ALLOWED_AVATAR_MIME_TYPES,
  ALLOWED_COVER_MIME_TYPES,
  MAX_AVATAR_BYTES,
  MAX_COVER_IMAGE_SIZE_BYTES,
} from '@/types';

interface UploadTarget {
  storagePath: string;
  cacheControl: string;
  version: string;
  previousCoverPath?: string | null;
}

function matchesImageMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mimeType === 'image/gif') {
    if (buf.length < 6) return false;
    const header = buf.subarray(0, 6).toString('ascii');
    return header === 'GIF87a' || header === 'GIF89a';
  }
  if (mimeType === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function mapUploadStorageError(err: unknown): NextResponse {
  if (
    err instanceof DOMException &&
    (err.name === 'TimeoutError' || err.name === 'AbortError')
  ) {
    return NextResponse.json(
      { error: 'Waktu unggah gambar habis. Silakan coba lagi.' },
      { status: 504 },
    );
  }
  if (err instanceof SupabaseStorageError && err.status === 413) {
    return NextResponse.json(
      { error: 'Ukuran gambar melebihi batas penyimpanan.' },
      { status: 413 },
    );
  }
  return NextResponse.json(
    { error: 'Gagal menyimpan gambar ke penyimpanan. Silakan coba lagi.' },
    { status: 502 },
  );
}

async function resolveUploadTarget(
  formData: FormData,
  uid: string,
  file: File,
): Promise<UploadTarget | NextResponse> {
  const kind = formData.get('kind');

  if (kind === 'avatar') {
    if (!ALLOWED_AVATAR_MIME_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: 'Format gambar harus JPG, PNG, WebP, atau GIF.' },
        { status: 400 },
      );
    }
    if (file.size > MAX_AVATAR_BYTES) {
      return NextResponse.json(
        { error: 'Ukuran gambar maksimal 5 MB.' },
        { status: 413 },
      );
    }
    return {
      storagePath: `avatars/${uid}`,
      cacheControl: '3600',
      version: String(Date.now()),
    };
  }

  if (kind === 'cover') {
    const rawNotebookId = formData.get('notebookId');
    const notebookId = typeof rawNotebookId === 'string' ? rawNotebookId.trim() : '';
    if (!isValidFirestoreDocId(notebookId)) {
      return NextResponse.json(
        { error: 'notebookId tidak valid untuk sampul.' },
        { status: 400 },
      );
    }
    if (!ALLOWED_COVER_MIME_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: 'Format sampul harus PNG, JPEG, atau WebP.' },
        { status: 400 },
      );
    }
    if (file.size > MAX_COVER_IMAGE_SIZE_BYTES) {
      return NextResponse.json(
        { error: 'Ukuran gambar sampul maksimal 2 MB.' },
        { status: 413 },
      );
    }

    const notebookSnap = await adminDb.collection('notebooks').doc(notebookId).get();
    if (!notebookSnap.exists) {
      return NextResponse.json(
        { error: 'Notebook tidak ditemukan.' },
        { status: 404 },
      );
    }
    const members = Array.isArray(notebookSnap.data()?.memberIds)
      ? (notebookSnap.data()?.memberIds as string[])
      : [];
    if (!members.includes(uid)) {
      return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
    }

    const version = String(Date.now());
    return {
      storagePath: `notebook-covers/${notebookId}.webp`,
      cacheControl: '31536000',
      version,
      previousCoverPath: extractNotebookCoverStoragePath(notebookSnap.data()?.coverValue),
    };
  }

  return NextResponse.json({ error: 'Tipe upload tidak valid.' }, { status: 400 });
}

export async function POST(req: Request): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json(
      { error: 'Payload multipart/form-data tidak valid.' },
      { status: 400 },
    );
  }

  const file = formData.get('file');
  if (!(file instanceof File) || file.size <= 0) {
    return NextResponse.json(
      { error: 'File gambar wajib dipilih dan tidak boleh kosong.' },
      { status: 400 },
    );
  }

  let target: UploadTarget | NextResponse;
  try {
    target = await resolveUploadTarget(formData, auth.uid, file);
  } catch (err) {
    console.error('[POST /api/storage/upload] validation lookup error:', err);
    return NextResponse.json(
      { error: 'Gagal memverifikasi data notebook. Silakan coba lagi.' },
      { status: 500 },
    );
  }

  if (target instanceof NextResponse) {
    return target;
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (!matchesImageMagicBytes(buffer, file.type)) {
      return NextResponse.json(
        { error: 'Isi file gambar tidak cocok dengan format yang dipilih.' },
        { status: 400 },
      );
    }

    await uploadStorageObject(
      target.storagePath,
      buffer,
      file.type,
      target.cacheControl,
    );
    if (target.previousCoverPath && target.previousCoverPath !== target.storagePath) {
      await deleteStorageObjects([target.previousCoverPath]).catch(() => undefined);
    }
    return NextResponse.json(
      { url: buildSignedMediaUrl(target.storagePath, target.version) },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[POST /api/storage/upload] storage error:', err);
    return mapUploadStorageError(err);
  }
}
