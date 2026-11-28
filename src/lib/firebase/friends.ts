import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '@/lib/firebase/config';
import type { UserProfile } from '@/types';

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

async function getFriendSnapshotProfile(uid: string): Promise<{
  displayName: string;
  avatarUrl: string | null;
}> {
  const snap = await getDoc(doc(db, 'users', uid));
  if (!snap.exists()) {
    return { displayName: 'Pengguna', avatarUrl: null };
  }
  const data = snap.data() as Partial<UserProfile>;
  return {
    displayName: data.displayName || data.email?.split('@')[0] || 'Pengguna',
    avatarUrl: data.avatarUrl ?? data.photoURL ?? null,
  };
}

export async function searchUserByEmail(email: string): Promise<UserProfile | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;

  const snap = await getDocs(
    query(collection(db, 'users'), where('email', '==', normalized), limit(1)),
  );
  if (snap.empty) return null;

  const userDoc = snap.docs[0];
  return {
    ...(userDoc.data() as UserProfile),
    uid: userDoc.id,
  };
}

export async function sendFriendRequest(
  fromUid: string,
  toUid: string,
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
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return docRef.id;
}

export async function acceptFriendRequest(
  friendshipId: string,
  fromUid: string,
  toUid: string,
): Promise<void> {
  const [fromProfile, toProfile] = await Promise.all([
    getFriendSnapshotProfile(fromUid),
    getFriendSnapshotProfile(toUid),
  ]);

  const batch = writeBatch(db);
  batch.update(doc(db, 'friendships', friendshipId), {
    status: 'accepted',
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'users', fromUid, 'friends', toUid), {
    displayName: toProfile.displayName,
    avatarUrl: toProfile.avatarUrl,
    addedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'users', toUid, 'friends', fromUid), {
    displayName: fromProfile.displayName,
    avatarUrl: fromProfile.avatarUrl,
    addedAt: serverTimestamp(),
  });

  await batch.commit();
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
