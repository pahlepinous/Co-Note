'use client';

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { StatusBadge } from '@/components/ui/status-badge';
import { useAuth } from '@/hooks/use-auth';
import { db } from '@/lib/firebase/config';
import { updateUserProfile, uploadAvatar } from '@/lib/firebase/storage';
import type { UserProfile } from '@/types';

const MAX_DISPLAY_NAME_LENGTH = 80;
const MAX_BIO_LENGTH = 300;
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function ProfilePage() {
  const { user } = useAuth();
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const previewUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!user) return;

    let cancelled = false;
    setLoadingProfile(true);
    setLoadError(null);

    getDoc(doc(db, 'users', user.uid))
      .then((snapshot) => {
        if (cancelled) return;
        const profile = snapshot.exists()
          ? (snapshot.data() as Partial<UserProfile>)
          : undefined;
        const fallbackName =
          profile?.displayName ||
          user.displayName ||
          user.email?.split('@')[0] ||
          'Pengguna';

        setDisplayName(fallbackName);
        setBio(profile?.bio ?? '');
        setAvatarUrl(profile?.avatarUrl ?? profile?.photoURL ?? user.photoURL ?? null);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('Gagal memuat profil. Periksa koneksi Anda lalu muat ulang.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingProfile(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    setFormError(null);
    setSuccessMessage(null);

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      setFormError('Format gambar harus JPG, PNG, WebP, atau GIF.');
      event.target.value = '';
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      setFormError('Ukuran gambar maksimal 5 MB.');
      event.target.value = '';
      return;
    }

    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }

    const nextPreview = URL.createObjectURL(file);
    previewUrlRef.current = nextPreview;
    setPreviewUrl(nextPreview);
    setSelectedFile(file);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;

    const trimmedName = displayName.trim();
    const trimmedBio = bio.trim();

    setFormError(null);
    setSuccessMessage(null);

    if (!trimmedName) {
      setFormError('Nama tampilan wajib diisi.');
      return;
    }

    if (trimmedName.length > MAX_DISPLAY_NAME_LENGTH) {
      setFormError(`Nama tampilan maksimal ${MAX_DISPLAY_NAME_LENGTH} karakter.`);
      return;
    }

    if (trimmedBio.length > MAX_BIO_LENGTH) {
      setFormError(`Bio maksimal ${MAX_BIO_LENGTH} karakter.`);
      return;
    }

    setSaving(true);
    try {
      let uploadedAvatarUrl: string | undefined;
      if (selectedFile) {
        uploadedAvatarUrl = await uploadAvatar(user.uid, selectedFile);
      }

      await updateUserProfile(user.uid, {
        displayName: trimmedName,
        bio: trimmedBio,
        ...(uploadedAvatarUrl !== undefined ? { avatarUrl: uploadedAvatarUrl } : {}),
      });

      if (uploadedAvatarUrl !== undefined) {
        setAvatarUrl(uploadedAvatarUrl);
      }
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      setPreviewUrl(null);
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setDisplayName(trimmedName);
      setBio(trimmedBio);
      setSuccessMessage('Profil berhasil diperbarui.');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal menyimpan perubahan profil.';
      setFormError(message);
    } finally {
      setSaving(false);
    }
  }

  if (!user) {
    return null;
  }

  const displayedAvatar = previewUrl ?? avatarUrl;
  const initials = getInitials(displayName || user.email || 'Pengguna');

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
      <div className="rounded-2xl border border-slate-900/8 bg-white p-6 shadow-xs sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Profil Saya
            </h1>
            <p className="mt-1 text-sm text-slate-500 [overflow-wrap:anywhere]">
              {user.email}
            </p>
          </div>
          <StatusBadge uid={user.uid} showLabel />
        </div>

        {loadingProfile ? (
          <div className="mt-6 space-y-5" aria-busy="true" aria-label="Memuat profil">
            <div className="flex items-center gap-4">
              <div className="h-20 w-20 shrink-0 animate-pulse rounded-full bg-slate-200" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-36 animate-pulse rounded bg-slate-200" />
                <div className="h-3 w-48 animate-pulse rounded bg-slate-100" />
              </div>
            </div>
            <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100" />
            <div className="h-24 w-full animate-pulse rounded-lg bg-slate-100" />
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="mt-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {loadError}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-6">
            <div className="flex flex-wrap items-center gap-5">
              <div className="relative shrink-0">
                {displayedAvatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={displayedAvatar}
                    alt={displayName || 'Avatar pengguna'}
                    className="h-20 w-20 rounded-full border border-slate-200 object-cover"
                  />
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center rounded-full bg-indigo-100 text-xl font-bold text-indigo-700">
                    {initials}
                  </div>
                )}
                <StatusBadge
                  uid={user.uid}
                  className="absolute right-0.5 bottom-0.5"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <label
                  htmlFor="avatar-upload"
                  className="inline-flex cursor-pointer items-center rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-slate-50 active:scale-[0.97]"
                >
                  Ubah Foto Profil
                </label>
                <input
                  ref={fileInputRef}
                  id="avatar-upload"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleFileChange}
                  disabled={saving}
                  className="sr-only"
                />
                <p className="text-xs text-slate-500">
                  JPG, PNG, WebP, atau GIF. Maksimal 5 MB.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="display-name"
                  className="text-sm font-medium text-slate-700"
                >
                  Nama Tampilan
                </label>
                <span className="text-xs text-slate-400 tabular-nums">
                  {displayName.length}/{MAX_DISPLAY_NAME_LENGTH}
                </span>
              </div>
              <input
                id="display-name"
                type="text"
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  setFormError(null);
                  setSuccessMessage(null);
                }}
                maxLength={MAX_DISPLAY_NAME_LENGTH}
                required
                disabled={saving}
                placeholder="Nama Anda"
                className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-50"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="bio" className="text-sm font-medium text-slate-700">
                  Bio
                </label>
                <span className="text-xs text-slate-400 tabular-nums">
                  {bio.length}/{MAX_BIO_LENGTH}
                </span>
              </div>
              <textarea
                id="bio"
                rows={4}
                value={bio}
                onChange={(e) => {
                  setBio(e.target.value);
                  setFormError(null);
                  setSuccessMessage(null);
                }}
                maxLength={MAX_BIO_LENGTH}
                disabled={saving}
                placeholder="Ceritakan sedikit tentang apa yang sedang Anda pelajari..."
                className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-50"
              />
            </div>

            {formError ? (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                {formError}
              </div>
            ) : null}

            {successMessage ? (
              <div
                role="status"
                className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
              >
                {successMessage}
              </div>
            ) : null}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-indigo-700 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
