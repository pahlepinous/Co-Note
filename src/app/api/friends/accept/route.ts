import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase/admin';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import { isValidFirestoreDocId } from '@/lib/supabase/storage';

class AcceptFriendHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function readSnapshotProfile(
  data: Record<string, unknown> | undefined,
): { displayName: string; avatarUrl: string | null } {
  const email = typeof data?.email === 'string' ? data.email : '';
  const displayName =
    (typeof data?.displayName === 'string' && data.displayName.trim()) ||
    email.split('@')[0] ||
    'Pengguna';
  const avatarUrl =
    typeof data?.avatarUrl === 'string'
      ? data.avatarUrl
      : typeof data?.photoURL === 'string'
        ? data.photoURL
        : null;
  return { displayName, avatarUrl };
}

export async function POST(req: Request): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Payload JSON tidak valid.' }, { status: 400 });
  }

  const rawId =
    typeof body === 'object' && body !== null && 'friendshipId' in body
      ? (body as { friendshipId: unknown }).friendshipId
      : undefined;
  const friendshipId = typeof rawId === 'string' ? rawId.trim() : '';

  if (!isValidFirestoreDocId(friendshipId)) {
    return NextResponse.json(
      { error: 'ID permintaan pertemanan tidak valid.' },
      { status: 400 },
    );
  }

  const friendshipRef = adminDb.collection('friendships').doc(friendshipId);

  try {
    await adminDb.runTransaction(async (tx) => {
      const friendshipSnap = await tx.get(friendshipRef);
      if (!friendshipSnap.exists) {
        throw new AcceptFriendHttpError('Permintaan pertemanan tidak ditemukan.', 404);
      }

      const data = friendshipSnap.data() ?? {};
      const fromUid = typeof data.fromUid === 'string' ? data.fromUid : '';
      const toUid = typeof data.toUid === 'string' ? data.toUid : '';

      if (toUid !== auth.uid) {
        throw new AcceptFriendHttpError(
          'Anda tidak memiliki izin menerima permintaan ini.',
          403,
        );
      }
      if (data.status !== 'pending') {
        throw new AcceptFriendHttpError('Permintaan pertemanan sudah diproses.', 409);
      }
      if (!fromUid || fromUid === toUid) {
        throw new AcceptFriendHttpError('Data permintaan pertemanan tidak valid.', 400);
      }

      const fromUserRef = adminDb.collection('users').doc(fromUid);
      const toUserRef = adminDb.collection('users').doc(toUid);
      const [fromUserSnap, toUserSnap] = await Promise.all([
        tx.get(fromUserRef),
        tx.get(toUserRef),
      ]);

      const fromProfile = readSnapshotProfile(fromUserSnap.data());
      const toProfile = readSnapshotProfile(toUserSnap.data());
      const now = FieldValue.serverTimestamp();

      tx.update(friendshipRef, {
        status: 'accepted',
        updatedAt: now,
      });

      tx.set(fromUserRef.collection('friends').doc(toUid), {
        displayName: toProfile.displayName,
        avatarUrl: toProfile.avatarUrl,
        addedAt: now,
      });

      tx.set(toUserRef.collection('friends').doc(fromUid), {
        displayName: fromProfile.displayName,
        avatarUrl: fromProfile.avatarUrl,
        addedAt: now,
      });
    });

    return NextResponse.json(
      { ok: true },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    if (error instanceof AcceptFriendHttpError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('[POST /api/friends/accept]', error);
    return NextResponse.json(
      { error: 'Gagal menerima permintaan pertemanan.' },
      { status: 500 },
    );
  }
}
