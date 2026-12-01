import { updateProfile } from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { createBoundedSignal } from '@/lib/http-signal';
import { ALLOWED_AVATAR_MIME_TYPES, MAX_AVATAR_BYTES } from '@/types';
import { auth, db } from './config';

export { ALLOWED_AVATAR_MIME_TYPES, MAX_AVATAR_BYTES };

const AVATAR_UPLOAD_TIMEOUT_MS = 30_000;

export interface UpdateUserProfileData {
  displayName: string;
  bio: string;
  avatarUrl?: string;
}

export interface UploadAvatarOptions {
  idToken?: string;
  signal?: AbortSignal;
}

/** Uploads a validated avatar image through the authenticated Supabase proxy endpoint. */
export async function uploadAvatar(
  _uid: string,
  file: File,
  options?: UploadAvatarOptions,
): Promise<string> {
  if (!ALLOWED_AVATAR_MIME_TYPES.has(file.type)) {
    throw new Error('Format gambar harus JPG, PNG, WebP, atau GIF.');
  }

  if (file.size > MAX_AVATAR_BYTES) {
    throw new Error('Ukuran gambar maksimal 5 MB.');
  }

  const token = options?.idToken ?? (await auth.currentUser?.getIdToken());
  if (!token) {
    throw new Error('Sesi login tidak aktif. Muat ulang halaman lalu coba lagi.');
  }

  const formData = new FormData();
  formData.append('kind', 'avatar');
  formData.append('file', file);

  const { signal, cleanup } = createBoundedSignal(
    AVATAR_UPLOAD_TIMEOUT_MS,
    options?.signal,
  );
  try {
    const res = await fetch('/api/storage/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
      signal,
    });
    const data = (await res.json().catch(() => ({}))) as {
      url?: string;
      error?: string;
    };
    if (!res.ok || !data.url) {
      throw new Error(data.error || 'Gagal mengunggah foto profil.');
    }
    return data.url;
  } finally {
    cleanup();
  }
}

export async function updateUserProfile(
  uid: string,
  data: UpdateUserProfileData,
): Promise<void> {
  const firestorePayload: Record<string, unknown> = {
    displayName: data.displayName,
    bio: data.bio,
    updatedAt: serverTimestamp(),
  };

  if (data.avatarUrl !== undefined) {
    firestorePayload.avatarUrl = data.avatarUrl;
    firestorePayload.photoURL = data.avatarUrl;
  }

  await setDoc(doc(db, 'users', uid), firestorePayload, { merge: true });

  if (auth.currentUser && auth.currentUser.uid === uid) {
    const nextPhotoUrl =
      data.avatarUrl !== undefined && typeof window !== 'undefined' && data.avatarUrl.startsWith('/')
        ? `${window.location.origin}${data.avatarUrl}`
        : data.avatarUrl;
    await updateProfile(auth.currentUser, {
      displayName: data.displayName,
      ...(nextPhotoUrl !== undefined ? { photoURL: nextPhotoUrl } : {}),
    });
  }
}
