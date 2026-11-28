import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type User,
  type UserCredential,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './config';
import { FREE_DAILY_POINTS } from '../points';

const pendingRegistrations = new Set<string>();

export function isRegistrationPending(email: string | null | undefined): boolean {
  return Boolean(email && pendingRegistrations.has(email.trim().toLowerCase()));
}

export async function upsertUserDoc(
  user: User,
  displayNameOverride?: string,
): Promise<void> {
  const userRef = doc(db, 'users', user.uid);
  const snap = await getDoc(userRef);
  const now = serverTimestamp();
  const trimmedOverride = displayNameOverride?.trim();
  const fallbackName =
    trimmedOverride ||
    user.displayName ||
    user.email?.split('@')[0] ||
    'Pengguna';

  if (!snap.exists()) {
    await setDoc(userRef, {
      uid: user.uid,
      email: user.email ?? '',
      displayName: fallbackName,
      photoURL: user.photoURL ?? null,
      avatarUrl: user.photoURL ?? null,
      bio: '',
      status: 'online',
      createdAt: now,
      lastLoginAt: now,
      lastSeenAt: now,
      subscriptionTier: 'free',
      subscriptionExpiresAt: null,
      dailyPoints: FREE_DAILY_POINTS,
      bonusPoints: 0,
    });
    return;
  }

  const existing = snap.data();
  await setDoc(
    userRef,
    {
      email: user.email ?? existing?.email ?? '',
      displayName: trimmedOverride || existing?.displayName || fallbackName,
      photoURL: user.photoURL ?? existing?.photoURL ?? null,
      lastLoginAt: now,
      lastSeenAt: now,
      status: 'online',
    },
    { merge: true },
  );
}

export async function signInWithEmail(
  email: string,
  password: string,
): Promise<UserCredential> {
  return signInWithEmailAndPassword(auth, email, password);
}

export async function registerWithEmail(
  email: string,
  password: string,
  displayName: string,
): Promise<UserCredential> {
  const trimmedName = displayName.trim();
  const normalizedEmail = email.trim().toLowerCase();
  pendingRegistrations.add(normalizedEmail);
  try {
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    if (trimmedName) {
      await updateProfile(credential.user, { displayName: trimmedName });
    }
    await upsertUserDoc(credential.user, trimmedName);
    return credential;
  } finally {
    pendingRegistrations.delete(normalizedEmail);
  }
}

export async function signInWithGoogle(): Promise<UserCredential> {
  const provider = new GoogleAuthProvider();
  const credential = await signInWithPopup(auth, provider);
  await upsertUserDoc(credential.user);
  return credential;
}

export async function signOut(): Promise<void> {
  await firebaseSignOut(auth);
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  'auth/invalid-credential': 'Email atau kata sandi salah. Silakan periksa kembali.',
  'auth/wrong-password': 'Kata sandi salah. Silakan coba lagi.',
  'auth/user-not-found': 'Akun dengan email tersebut tidak ditemukan.',
  'auth/invalid-email': 'Format email tidak valid.',
  'auth/email-already-in-use': 'Email ini sudah terdaftar. Silakan masuk saja.',
  'auth/weak-password': 'Kata sandi terlalu lemah. Gunakan minimal 6 karakter.',
  'auth/popup-closed-by-user': 'Jendela masuk Google ditutup sebelum selesai.',
  'auth/cancelled-popup-request': 'Permintaan masuk Google dibatalkan.',
  'auth/network-request-failed': 'Koneksi internet bermasalah. Periksa jaringan kamu.',
  'auth/too-many-requests': 'Terlalu banyak percobaan. Tunggu beberapa saat lalu coba lagi.',
};

export function getAuthErrorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as { code: unknown }).code);
    if (code in AUTH_ERROR_MESSAGES) {
      return AUTH_ERROR_MESSAGES[code];
    }
  }
  return 'Terjadi kesalahan saat autentikasi. Silakan coba lagi.';
}
