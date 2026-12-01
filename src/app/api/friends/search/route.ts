import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import type { FriendSearchUser } from '@/types';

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

  const rawEmail =
    typeof body === 'object' && body !== null && 'email' in body
      ? (body as { email: unknown }).email
      : undefined;
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';

  if (!email || !email.includes('@') || email.length > 254) {
    return NextResponse.json({ error: 'Format email tidak valid.' }, { status: 400 });
  }

  try {
    const snap = await adminDb
      .collection('users')
      .where('email', '==', email)
      .limit(1)
      .get();

    if (snap.empty) {
      return NextResponse.json(
        { user: null },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const docSnap = snap.docs[0];
    const data = docSnap.data();
    const user: FriendSearchUser = {
      uid: docSnap.id,
      email: typeof data.email === 'string' ? data.email : email,
      displayName:
        typeof data.displayName === 'string' && data.displayName.trim()
          ? data.displayName
          : email.split('@')[0] || 'Pengguna',
      avatarUrl: typeof data.avatarUrl === 'string' ? data.avatarUrl : null,
      photoURL: typeof data.photoURL === 'string' ? data.photoURL : null,
    };

    return NextResponse.json(
      { user },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[POST /api/friends/search]', error);
    return NextResponse.json(
      { error: 'Gagal mencari pengguna.' },
      { status: 500 },
    );
  }
}
