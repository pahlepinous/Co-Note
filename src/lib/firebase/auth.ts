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
import { markUserOffline } from './presence';
import { FREE_DAILY_POINTS } from '../points';

const pendingRegistrations = new Map<string, Promise<void>>();

export function isRegistrationPending(email: string | null | undefined): boolean {
  return Boolean(email && pendingRegistrations.has(email.trim().toLowerCase()));
}

/** Waits for an active email registration flow to finish updateProfile + upsertUserDoc. */
export async function waitForRegistration(
  email: string | null | undefined,
): Promise<void> {
  if (!email) return;
  const pending = pendingRegistrations.get(email.trim().toLowerCase());
  if (pending) {
    await pending.catch(() => undefined);
  }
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
      email: (user.email ?? '').trim().toLowerCase(),
      displayName: fallbackName,
      photoURL: user.photoURL ?? null,
      avatarUrl: user.photoURL ?? null,
      bio: '',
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
      displayName: trimmedOverride || existing?.displayName || fallbackName,
      photoURL: user.photoURL ?? existing?.photoURL ?? null,
      lastLoginAt: now,
      lastSeenAt: now,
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
  let resolvePending!: () => void;
  const pendingPromise = new Promise<void>((resolve) => {
    resolvePending = resolve;
  });
  pendingRegistrations.set(normalizedEmail, pendingPromise);
  try {
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    if (trimmedName) {
      await updateProfile(credential.user, { displayName: trimmedName });
    }
    await upsertUserDoc(credential.user, trimmedName);
    return credential;
  } finally {
    pendingRegistrations.delete(normalizedEmail);
    resolvePending();
  }
}

export async function signInWithGoogle(): Promise<UserCredential> {
  const provider = new GoogleAuthProvider();
  const credential = await signInWithPopup(auth, provider);
  await upsertUserDoc(credential.user);
  return credential;
}

export async function signOut(): Promise<void> {
  const currentUid = auth.currentUser?.uid;
  if (currentUid) {
    await markUserOffline(currentUid);
  }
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
  'auth/operation-not-allowed':
    'Metode masuk dengan email dan kata sandi belum diaktifkan di server.',
  'auth/unauthorized-domain':
    'Domain aplikasi ini belum diizinkan untuk autentikasi.',
  'auth/popup-blocked':
    'Pop-up masuk Google diblokir browser. Izinkan pop-up lalu coba lagi.',
  'auth/account-exists-with-different-credential':
    'Email ini sudah terdaftar dengan metode masuk lain. Gunakan metode sebelumnya.',
  'permission-denied':
    'Gagal menyimpan profil pengguna ke database karena izin akses ditolak.',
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
