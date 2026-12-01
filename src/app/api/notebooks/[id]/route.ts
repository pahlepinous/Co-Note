import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import {
  deleteStorageObjects,
  extractNotebookCoverStoragePath,
  isValidFirestoreDocId,
  listStoragePaths,
} from '@/lib/supabase/storage';

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;
  const notebookId = typeof id === 'string' ? id.trim() : '';
  if (!isValidFirestoreDocId(notebookId)) {
    return NextResponse.json({ error: 'ID notebook tidak valid.' }, { status: 400 });
  }

  try {
    const notebookRef = adminDb.collection('notebooks').doc(notebookId);
    const snap = await notebookRef.get();
    if (!snap.exists) {
      return NextResponse.json({ error: 'Notebook tidak ditemukan.' }, { status: 404 });
    }

    if (snap.data()?.ownerId !== auth.uid) {
      return NextResponse.json(
        { error: 'Hanya pemilik notebook yang dapat menghapus notebook ini.' },
        { status: 403 },
      );
    }

    const existingCoverPath = extractNotebookCoverStoragePath(snap.data()?.coverValue);

    // Remove all subcollections (including server-only aiCache) and the root doc atomically per hierarchy.
    await adminDb.recursiveDelete(notebookRef);

    const studioPaths = await listStoragePaths(`studio-audio/${notebookId}`).catch((err) => {
      console.warn('[DELETE /api/notebooks/[id]] list studio-audio warning:', err);
      return [] as string[];
    });

    const cleanupPaths = Array.from(
      new Set([
        ...[`notebook-covers/${notebookId}.webp`, existingCoverPath].filter(
          (path): path is string => Boolean(path),
        ),
        ...studioPaths,
      ]),
    );
    await deleteStorageObjects(cleanupPaths).catch((err) => {
      console.warn('[DELETE /api/notebooks/[id]] storage cleanup warning:', err);
    });

    return NextResponse.json(
      { ok: true },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[DELETE /api/notebooks/[id]]', error);
    return NextResponse.json(
      { error: 'Gagal menghapus notebook.' },
      { status: 500 },
    );
  }
}
