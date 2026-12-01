'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Image from 'next/image';
import { StatusBadge } from '@/components/ui/status-badge';
import { useAuth } from '@/hooks/use-auth';
import { useFriends } from '@/hooks/use-friends';
import {
  acceptFriendRequest,
  rejectFriendRequest,
  searchUserByEmail,
  sendFriendRequest,
  unfriend,
} from '@/lib/firebase/friends';
import { getInitials } from '@/lib/text';
import type { FriendSearchUser } from '@/types';

export default function FriendsPage() {
  const { user } = useAuth();
  const { friends, pendingRequests, loading, error } = useFriends(user?.uid);

  const [emailQuery, setEmailQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<FriendSearchUser | null>(null);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [sendingRequest, setSendingRequest] = useState(false);
  const [requestSuccess, setRequestSuccess] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmUnfriendUid, setConfirmUnfriendUid] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [searchInvalid, setSearchInvalid] = useState(false);
  const requestAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      requestAbortRef.current?.abort();
    };
  }, []);

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    const trimmed = emailQuery.trim();
    setSearchMessage(null);
    setRequestSuccess(null);
    setActionError(null);
    setSearchResult(null);
    setSearchInvalid(false);

    if (!trimmed) {
      setSearchInvalid(true);
      setSearchMessage('Masukkan alamat email untuk mencari pengguna.');
      return;
    }

    requestAbortRef.current?.abort();
    const controller = new AbortController();
    requestAbortRef.current = controller;
    setSearching(true);
    try {
      const idToken = await user.getIdToken();
      const found = await searchUserByEmail(trimmed, idToken, controller.signal);
      if (!found) {
        setSearchMessage('Pengguna dengan email tersebut tidak ditemukan.');
        return;
      }
      setSearchResult(found);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setSearchMessage('Gagal mencari pengguna. Periksa koneksi Anda.');
    } finally {
      if (requestAbortRef.current === controller) requestAbortRef.current = null;
      setSearching(false);
    }
  }

  async function handleSendRequest(toUid: string) {
    if (!user) return;
    setSendingRequest(true);
    setActionError(null);
    setRequestSuccess(null);

    try {
      await sendFriendRequest(user.uid, toUid, {
        displayName: user.displayName || user.email?.split('@')[0] || 'Pengguna',
        avatarUrl: user.photoURL ?? null,
      });
      setRequestSuccess('Permintaan pertemanan berhasil dikirim.');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Gagal mengirim permintaan pertemanan.',
      );
    } finally {
      setSendingRequest(false);
    }
  }

  async function handleAccept(friendshipId: string) {
    if (!user) return;
    requestAbortRef.current?.abort();
    const controller = new AbortController();
    requestAbortRef.current = controller;
    setBusyId(friendshipId);
    setActionError(null);
    try {
      const idToken = await user.getIdToken();
      await acceptFriendRequest(friendshipId, idToken, controller.signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setActionError('Gagal menerima permintaan pertemanan.');
    } finally {
      if (requestAbortRef.current === controller) requestAbortRef.current = null;
      setBusyId(null);
    }
  }

  async function handleReject(friendshipId: string) {
    setBusyId(friendshipId);
    setActionError(null);
    try {
      await rejectFriendRequest(friendshipId);
    } catch {
      setActionError('Gagal menolak permintaan pertemanan.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleUnfriend(friendUid: string) {
    if (!user) return;
    setBusyId(friendUid);
    setActionError(null);
    try {
      await unfriend(user.uid, friendUid);
      setConfirmUnfriendUid(null);
    } catch {
      setActionError('Gagal menghapus teman.');
    } finally {
      setBusyId(null);
    }
  }

  const isSelfResult = Boolean(searchResult && user && searchResult.uid === user.uid);
  const isAlreadyFriend = Boolean(
    searchResult && friends.some((friend) => friend.uid === searchResult.uid),
  );

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 space-y-6">
      <div>
        <h1 className="text-xl font-bold text-foreground">Teman</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Cari teman lewat email untuk berkolaborasi di notebook bersama.
        </p>
      </div>

      {(error || actionError) && (
        <div
          role="alert"
          className="rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error"
        >
          {actionError || error}
        </div>
      )}

      <section className="rounded-2xl bg-card p-5 space-y-4">
        <h2 className="text-sm font-semibold text-foreground">Tambah Teman</h2>
        <form onSubmit={handleSearch} noValidate className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="email"
            value={emailQuery}
            onChange={(e) => {
              setEmailQuery(e.target.value);
              if (searchInvalid) setSearchInvalid(false);
            }}
            placeholder="nama@email.com"
            aria-label="Cari pengguna berdasarkan email"
            aria-invalid={searchInvalid ? 'true' : 'false'}
            aria-describedby={searchMessage ? 'friends-search-message' : undefined}
            className="min-h-11 flex-1 min-w-0 rounded-xl border border-border bg-card px-3.5 py-2 text-sm text-foreground placeholder:text-slate-500 aria-[invalid=true]:border-error focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
          <button
            type="submit"
            disabled={searching}
            className="pressable inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            {searching ? 'Mencari...' : 'Cari'}
          </button>
        </form>

        {searchMessage && (
          <p
            id="friends-search-message"
            role={searchInvalid ? 'alert' : 'status'}
            className={`text-sm ${searchInvalid ? 'font-medium text-error' : 'text-muted-foreground'}`}
          >
            {searchMessage}
          </p>
        )}

        {requestSuccess && (
          <p className="text-sm font-medium text-emerald-700">{requestSuccess}</p>
        )}

        {searchResult && (
          <div className="surface-reveal flex items-center justify-between gap-3 rounded-xl bg-muted/50 p-3.5">
            <div className="flex items-center gap-3 min-w-0">
              {searchResult.avatarUrl || searchResult.photoURL ? (
                <Image
                  src={searchResult.avatarUrl || searchResult.photoURL || ''}
                  alt={searchResult.displayName || 'Avatar'}
                  width={40}
                  height={40}
                  unoptimized
                  className="h-10 w-10 shrink-0 rounded-full object-cover border border-slate-200"
                />
              ) : (
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                  {getInitials(searchResult.displayName || searchResult.email)}
                </span>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {searchResult.displayName || 'Pengguna'}
                  </p>
                  <StatusBadge uid={searchResult.uid} />
                </div>
                <p className="text-xs text-slate-500 break-all">
                  {searchResult.email}
                </p>
              </div>
            </div>

            {isSelfResult ? (
              <span className="shrink-0 rounded-lg bg-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700">
                Diri Sendiri
              </span>
            ) : isAlreadyFriend ? (
              <span className="shrink-0 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                Sudah Berteman
              </span>
            ) : (
              <button
                type="button"
                disabled={sendingRequest}
                onClick={() => handleSendRequest(searchResult.uid)}
                className="pressable inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                {sendingRequest ? 'Mengirim...' : 'Tambah Teman'}
              </button>
            )}
          </div>
        )}
      </section>

      <section className="rounded-2xl bg-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">Permintaan Masuk</h2>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground tabular-nums">
            {pendingRequests.length}
          </span>
        </div>

        {loading ? (
          <div className="space-y-2.5">
            <div className="h-14 animate-pulse rounded-xl bg-muted" />
          </div>
        ) : pendingRequests.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Belum ada permintaan pertemanan masuk.
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {pendingRequests.map((req) => {
              const isBusy = busyId === req.id;
              return (
                <li
                  key={req.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {req.senderAvatarUrl ? (
                      <Image
                        src={req.senderAvatarUrl}
                        alt={req.senderName}
                        width={36}
                        height={36}
                        unoptimized
                        className="h-9 w-9 shrink-0 rounded-full object-cover border border-slate-200"
                      />
                    ) : (
                      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                        {getInitials(req.senderName)}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {req.senderName}
                      </p>
                      {req.senderEmail && (
                        <p className="text-xs text-slate-500 break-all">
                          {req.senderEmail}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleAccept(req.id)}
                      className="pressable inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                    >
                      Terima
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleReject(req.id)}
                      className="btn-ghost-reveal inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-3.5 py-2 text-xs font-semibold text-muted-foreground disabled:opacity-60"
                    >
                      Tolak
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-2xl bg-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">Daftar Teman</h2>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground tabular-nums">
            {friends.length}
          </span>
        </div>

        {loading ? (
          <div className="space-y-2.5">
            <div className="h-14 animate-pulse rounded-xl bg-muted" />
            <div className="h-14 animate-pulse rounded-xl bg-muted" />
          </div>
        ) : friends.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Belum ada teman. Cari teman lewat email di atas untuk mulai belajar bersama.
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {friends.map((friend) => {
              const isBusy = busyId === friend.uid;
              const isConfirming = confirmUnfriendUid === friend.uid;
              return (
                <li
                  key={friend.uid}
                  className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {friend.avatarUrl ? (
                      <Image
                        src={friend.avatarUrl}
                        alt={friend.displayName}
                        width={36}
                        height={36}
                        unoptimized
                        className="h-9 w-9 shrink-0 rounded-full object-cover border border-slate-200"
                      />
                    ) : (
                      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-700">
                        {getInitials(friend.displayName)}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {friend.displayName}
                      </p>
                      <StatusBadge uid={friend.uid} showLabel className="mt-0.5" />
                    </div>
                  </div>

                  {isConfirming ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleUnfriend(friend.uid)}
                        className="inline-flex min-h-11 items-center justify-center rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-rose-700 active:scale-[0.97] disabled:opacity-60"
                      >
                        {isBusy ? 'Menghapus...' : 'Konfirmasi'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmUnfriendUid(null)}
                        className="btn-ghost-reveal inline-flex min-h-11 items-center justify-center rounded-lg px-3 py-2 text-xs font-semibold text-muted-foreground disabled:opacity-60"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmUnfriendUid(friend.uid)}
                      className="btn-ghost-reveal inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg px-3.5 py-2 text-xs font-semibold text-muted-foreground hover:text-error disabled:opacity-60"
                    >
                      Hapus Teman
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
