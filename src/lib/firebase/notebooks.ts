import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type { NotebookCoverPreset, NotebookCoverType } from '@/types';
import { auth, db } from './config';

export interface NotebookActor {
  uid: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface NotebookCoverInput {
  coverType: NotebookCoverType;
  coverValue: string;
}

const VALID_COVER_PRESETS: ReadonlySet<NotebookCoverPreset> = new Set([
  'cobalt',
  'emerald',
  'amber',
  'coral',
  'slate',
]);

const DEFAULT_NOTEBOOK_COVER: NotebookCoverInput = {
  coverType: 'preset',
  coverValue: 'cobalt',
};

function normalizeNotebookCover(cover?: NotebookCoverInput): NotebookCoverInput {
  if (!cover) {
    return DEFAULT_NOTEBOOK_COVER;
  }

  const trimmedValue = cover.coverValue.trim();
  if (cover.coverType === 'preset') {
    if (!VALID_COVER_PRESETS.has(trimmedValue as NotebookCoverPreset)) {
      throw new Error('Preset cover notebook tidak valid.');
    }
    return { coverType: 'preset', coverValue: trimmedValue };
  }

  if (cover.coverType === 'image') {
    if (!trimmedValue) {
      throw new Error('URL cover notebook tidak boleh kosong.');
    }
    return { coverType: 'image', coverValue: trimmedValue };
  }

  throw new Error('Tipe cover notebook tidak valid.');
}

export async function createNotebook(
  owner: NotebookActor,
  title: string,
  description: string,
  cover?: NotebookCoverInput,
): Promise<string> {
  const trimmedTitle = title.trim();
  if (!trimmedTitle) {
    throw new Error('Judul notebook tidak boleh kosong.');
  }

  const normalizedCover = normalizeNotebookCover(cover);
  const notebookRef = doc(collection(db, 'notebooks'));
  const memberRef = doc(db, 'notebooks', notebookRef.id, 'members', owner.uid);
  const batch = writeBatch(db);

  batch.set(notebookRef, {
    title: trimmedTitle,
    description: description.trim(),
    ownerId: owner.uid,
    memberIds: [owner.uid],
    coverType: normalizedCover.coverType,
    coverValue: normalizedCover.coverValue,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(memberRef, {
    role: 'owner',
    joinedAt: serverTimestamp(),
    displayName: owner.displayName,
    avatarUrl: owner.avatarUrl,
  });

  await batch.commit();
  return notebookRef.id;
}

export async function renameNotebook(
  id: string,
  title: string,
  description?: string,
): Promise<void> {
  const trimmedTitle = title.trim();
  if (!trimmedTitle) {
    throw new Error('Judul notebook tidak boleh kosong.');
  }

  const payload: Record<string, unknown> = {
    title: trimmedTitle,
    updatedAt: serverTimestamp(),
  };

  if (description !== undefined) {
    payload.description = description.trim();
  }

  await updateDoc(doc(db, 'notebooks', id), payload);
}

/** Updates a notebook cover preset or uploaded image URL. */
export async function updateNotebookCover(
  id: string,
  cover: NotebookCoverInput,
): Promise<void> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new Error('ID notebook tidak boleh kosong.');
  }

  const normalizedCover = normalizeNotebookCover(cover);
  await updateDoc(doc(db, 'notebooks', trimmedId), {
    coverType: normalizedCover.coverType,
    coverValue: normalizedCover.coverValue,
    updatedAt: serverTimestamp(),
  });
}

export async function inviteFriendToNotebook(
  notebookId: string,
  friend: NotebookActor,
): Promise<void> {
  const notebookRef = doc(db, 'notebooks', notebookId);
  const memberRef = doc(db, 'notebooks', notebookId, 'members', friend.uid);
  const batch = writeBatch(db);

  batch.update(notebookRef, {
    memberIds: arrayUnion(friend.uid),
    updatedAt: serverTimestamp(),
  });

  batch.set(memberRef, {
    role: 'collaborator',
    joinedAt: serverTimestamp(),
    displayName: friend.displayName,
    avatarUrl: friend.avatarUrl,
  });

  await batch.commit();
}

export async function leaveNotebook(notebookId: string, uid: string): Promise<void> {
  const notebookRef = doc(db, 'notebooks', notebookId);
  const memberRef = doc(db, 'notebooks', notebookId, 'members', uid);
  const batch = writeBatch(db);

  batch.update(notebookRef, {
    memberIds: arrayRemove(uid),
    updatedAt: serverTimestamp(),
  });

  batch.delete(memberRef);
  await batch.commit();
}

export async function deleteNotebook(id: string, idToken?: string): Promise<void> {
  const notebookId = id.trim();
  if (!notebookId) {
    throw new Error('ID notebook tidak valid.');
  }

  const token = idToken ?? (await auth.currentUser?.getIdToken());
  if (!token) {
    throw new Error('Sesi login tidak aktif. Muat ulang halaman lalu coba lagi.');
  }

  const res = await fetch(`/api/notebooks/${encodeURIComponent(notebookId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? 'Gagal menghapus notebook.');
  }
}
