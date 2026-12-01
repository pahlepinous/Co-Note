import {
  addDoc,
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '@/lib/firebase/config';
import type { FriendSearchUser } from '@/types';

async function getFriendshipDocsBetween(
  uidA: string,
  uidB: string,
): Promise<QueryDocumentSnapshot[]> {
  const friendshipsRef = collection(db, 'friendships');
  const [forwardSnap, reverseSnap] = await Promise.all([
    getDocs(
      query(
        friendshipsRef,
        where('fromUid', '==', uidA),
        where('toUid', '==', uidB),
      ),
    ),
    getDocs(
      query(
        friendshipsRef,
        where('fromUid', '==', uidB),
        where('toUid', '==', uidA),
      ),
    ),
  ]);

  const seen = new Set<string>();
  const docs: QueryDocumentSnapshot[] = [];
  for (const d of [...forwardSnap.docs, ...reverseSnap.docs]) {
    if (!seen.has(d.id)) {
      seen.add(d.id);
      docs.push(d);
    }
  }
  return docs;
}

export async function searchUserByEmail(
  email: string,
  idToken: string,
  signal?: AbortSignal,
): Promise<FriendSearchUser | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !idToken) return null;

  const res = await fetch('/api/friends/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ email: normalized }),
    signal,
  });

  const data = (await res.json().catch(() => ({}))) as {
    user?: FriendSearchUser | null;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error ?? 'Gagal mencari pengguna.');
  }
  return data.user ?? null;
}

export async function sendFriendRequest(
  fromUid: string,
  toUid: string,
  sender?: { displayName?: string | null; avatarUrl?: string | null },
): Promise<string> {
  if (!fromUid || !toUid) {
    throw new Error('ID pengguna tidak valid.');
  }
  if (fromUid === toUid) {
    throw new Error('Tidak dapat mengirim permintaan pertemanan ke diri sendiri.');
  }

  const existingDocs = await getFriendshipDocsBetween(fromUid, toUid);
  for (const existing of existingDocs) {
    const status = existing.data()?.status;
    if (status === 'accepted') {
      throw new Error('Kalian sudah berteman.');
    }
    if (status === 'pending') {
      throw new Error('Permintaan pertemanan sudah ada dan menunggu konfirmasi.');
    }
  }

  const docRef = await addDoc(collection(db, 'friendships'), {
    fromUid,
    toUid,
    status: 'pending',
    ...(sender?.displayName ? { fromDisplayName: sender.displayName } : {}),
    ...(sender?.avatarUrl !== undefined ? { fromAvatarUrl: sender.avatarUrl } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return docRef.id;
}

export async function acceptFriendRequest(
  friendshipId: string,
  idToken: string,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/friends/accept', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ friendshipId }),
    signal,
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error ?? 'Gagal menerima permintaan pertemanan.');
  }
}

export async function rejectFriendRequest(friendshipId: string): Promise<void> {
  await updateDoc(doc(db, 'friendships', friendshipId), {
    status: 'rejected',
    updatedAt: serverTimestamp(),
  });
}

export async function unfriend(uid: string, friendUid: string): Promise<void> {
  const existingDocs = await getFriendshipDocsBetween(uid, friendUid);
  const batch = writeBatch(db);

  batch.delete(doc(db, 'users', uid, 'friends', friendUid));
  batch.delete(doc(db, 'users', friendUid, 'friends', uid));
  for (const friendshipDoc of existingDocs) {
    batch.delete(doc(db, 'friendships', friendshipDoc.id));
  }

  await batch.commit();
}
