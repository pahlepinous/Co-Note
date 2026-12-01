import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import { deleteStorageObjects, isValidFirestoreDocId } from '@/lib/supabase/storage';

export async function DELETE(
  req: Request,
  context: { params: Promise<{ outputId: string }> },
): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { outputId: rawOutputId } = await context.params;
  const outputId = typeof rawOutputId === 'string' ? rawOutputId.trim() : '';
  const { searchParams } = new URL(req.url);
  const notebookId = searchParams.get('notebookId')?.trim() ?? '';

  if (!isValidFirestoreDocId(notebookId) || !isValidFirestoreDocId(outputId)) {
    return NextResponse.json({ error: 'Parameter Studio tidak valid.' }, { status: 400 });
  }

  try {
    const notebookRef = adminDb.collection('notebooks').doc(notebookId);
    const notebookSnap = await notebookRef.get();
    if (!notebookSnap.exists) {
      return NextResponse.json({ error: 'Notebook tidak ditemukan.' }, { status: 404 });
    }

    const notebookData = notebookSnap.data() ?? {};
    const memberIds = Array.isArray(notebookData.memberIds) ? notebookData.memberIds : [];
    if (!memberIds.includes(auth.uid)) {
      return NextResponse.json({ error: 'Anda bukan anggota notebook ini.' }, { status: 403 });
    }

    const outputRef = notebookRef.collection('studioOutputs').doc(outputId);
    const outputSnap = await outputRef.get();
    if (!outputSnap.exists) {
      return NextResponse.json({ error: 'Output Studio tidak ditemukan.' }, { status: 404 });
    }

    const outputData = outputSnap.data() ?? {};
    const canDelete =
      outputData.createdBy === auth.uid || notebookData.ownerId === auth.uid;
    if (!canDelete) {
      return NextResponse.json(
        { error: 'Hanya pembuat output atau pemilik notebook yang dapat menghapus item ini.' },
        { status: 403 },
      );
    }

    await outputRef.delete();

    if (typeof outputData.audioPath === 'string' && outputData.audioPath.startsWith('studio-audio/')) {
      await deleteStorageObjects([outputData.audioPath]).catch((err) => {
        console.warn('[DELETE /api/studio/[outputId]] audio cleanup warning:', err);
      });
    }

    return NextResponse.json(
      { ok: true },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[DELETE /api/studio/[outputId]]', error);
    return NextResponse.json(
      { error: 'Gagal menghapus output Studio.' },
      { status: 500 },
    );
  }
}
