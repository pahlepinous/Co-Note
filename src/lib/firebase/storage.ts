import { updateProfile } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { auth, db, storage } from './config';

const ALLOWED_AVATAR_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const MAX_DISPLAY_NAME_LENGTH = 80;
const MAX_BIO_LENGTH = 300;

export interface UpdateUserProfileInput {
  displayName: string;
  bio: string;
  avatarUrl?: string;
}

export async function uploadAvatar(uid: string, file: File): Promise<string> {
  if (!uid) {
    throw new Error('User ID tidak valid.');
  }

  if (!ALLOWED_AVATAR_MIME_TYPES.has(file.type)) {
    throw new Error('Format gambar harus JPG, PNG, WebP, atau GIF.');
  }

  if (file.size > MAX_AVATAR_BYTES) {
    throw new Error('Ukuran gambar maksimal 5 MB.');
  }

  const avatarRef = ref(storage, `avatars/${uid}`);
  await uploadBytes(avatarRef, file, { contentType: file.type });
  return getDownloadURL(avatarRef);
}

export async function updateUserProfile(
  uid: string,
  data: UpdateUserProfileInput,
): Promise<void> {
  if (!uid) {
    throw new Error('User ID tidak valid.');
  }

  const displayName = data.displayName.trim();
  const bio = data.bio.trim();

  if (!displayName) {
    throw new Error('Nama tampilan wajib diisi.');
  }

  if (displayName.length > MAX_DISPLAY_NAME_LENGTH) {
    throw new Error(`Nama tampilan maksimal ${MAX_DISPLAY_NAME_LENGTH} karakter.`);
  }

  if (bio.length > MAX_BIO_LENGTH) {
    throw new Error(`Bio maksimal ${MAX_BIO_LENGTH} karakter.`);
  }

  const firestorePayload: Record<string, string> = {
    displayName,
    bio,
  };

  if (data.avatarUrl !== undefined) {
    firestorePayload.avatarUrl = data.avatarUrl;
    firestorePayload.photoURL = data.avatarUrl;
  }

  await setDoc(doc(db, 'users', uid), firestorePayload, { merge: true });

  if (auth.currentUser && auth.currentUser.uid === uid) {
    await updateProfile(auth.currentUser, {
      displayName,
      ...(data.avatarUrl !== undefined ? { photoURL: data.avatarUrl } : {}),
    });
  }
}
