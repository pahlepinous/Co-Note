'use client';

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { StatusBadge } from '@/components/ui/status-badge';
import { useAuth } from '@/hooks/use-auth';
import { db } from '@/lib/firebase/config';
import { getInitials } from '@/lib/text';
import {
  ALLOWED_AVATAR_MIME_TYPES,
  MAX_AVATAR_BYTES,
  updateUserProfile,
  uploadAvatar,
} from '@/lib/firebase/storage';
import type { UserProfile } from '@/types';

const MAX_DISPLAY_NAME_LENGTH = 80;
const MAX_BIO_LENGTH = 300;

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
  const uploadAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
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

    if (!ALLOWED_AVATAR_MIME_TYPES.has(file.type)) {
      setFormError('Format gambar harus JPG, PNG, WebP, atau GIF.');
      event.target.value = '';
      return;
    }

    if (file.size > MAX_AVATAR_BYTES) {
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
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    try {
      let uploadedAvatarUrl: string | undefined;
      if (selectedFile) {
        const idToken = await user.getIdToken();
        uploadedAvatarUrl = await uploadAvatar(user.uid, selectedFile, {
          idToken,
          signal: controller.signal,
        });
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
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Gagal menyimpan perubahan profil.';
      setFormError(message);
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
      }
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
                  <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10 text-xl font-bold text-primary">
                    {initials}
                  </div>
                )}
                <StatusBadge
                  uid={user.uid}
                  className="absolute right-0.5 bottom-0.5"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="relative inline-flex">
                  <input
                    ref={fileInputRef}
                    id="avatar-upload"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={handleFileChange}
                    disabled={saving}
                    className="sr-only peer"
                  />
                  <label
                    htmlFor="avatar-upload"
                    className="pressable inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted peer-focus-visible:outline-2 peer-focus-visible:outline-primary peer-focus-visible:outline-offset-2"
                  >
                    Ubah Foto Profil
                  </label>
                </div>
                <p className="text-xs text-muted-foreground">
                  JPG, PNG, WebP, atau GIF. Maksimal 5 MB.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="display-name"
                  className="text-sm font-medium text-foreground"
                >
                  Nama Tampilan
                </label>
                <span className="text-xs text-muted-foreground font-mono tabular-nums">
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
                className="min-h-11 w-full rounded-lg border border-border bg-card px-3.5 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-muted"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="bio" className="text-sm font-medium text-foreground">
                  Bio
                </label>
                <span className="text-xs text-muted-foreground font-mono tabular-nums">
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
                className="w-full resize-none rounded-lg border border-border bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-muted"
              />
            </div>

            {formError ? (
              <div
                role="alert"
                className="rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm font-medium text-error"
              >
                {formError}
              </div>
            ) : null}

            {successMessage ? (
              <div
                role="status"
                className="rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-sm font-medium text-success"
              >
                {successMessage}
              </div>
            ) : null}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="pressable inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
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
