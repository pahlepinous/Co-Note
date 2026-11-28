'use client';

import { useState, type FormEvent } from 'react';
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
import type { UserProfile } from '@/types';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function FriendsPage() {
  const { user } = useAuth();
  const { friends, pendingRequests, loading, error } = useFriends(user?.uid);

  const [emailQuery, setEmailQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<UserProfile | null>(null);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [sendingRequest, setSendingRequest] = useState(false);
  const [requestSuccess, setRequestSuccess] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmUnfriendUid, setConfirmUnfriendUid] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = emailQuery.trim();
    setSearchMessage(null);
    setRequestSuccess(null);
    setActionError(null);
    setSearchResult(null);

    if (!trimmed) {
      setSearchMessage('Masukkan alamat email untuk mencari pengguna.');
      return;
    }

    setSearching(true);
    try {
      const found = await searchUserByEmail(trimmed);
      if (!found) {
        setSearchMessage('Pengguna dengan email tersebut tidak ditemukan.');
        return;
      }
      setSearchResult(found);
    } catch {
      setSearchMessage('Gagal mencari pengguna. Periksa koneksi Anda.');
    } finally {
      setSearching(false);
    }
  }

  async function handleSendRequest(toUid: string) {
    if (!user) return;
    setSendingRequest(true);
    setActionError(null);
    setRequestSuccess(null);

    try {
      await sendFriendRequest(user.uid, toUid);
      setRequestSuccess('Permintaan pertemanan berhasil dikirim.');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Gagal mengirim permintaan pertemanan.',
      );
    } finally {
      setSendingRequest(false);
    }
  }

  async function handleAccept(friendshipId: string, fromUid: string) {
    if (!user) return;
    setBusyId(friendshipId);
    setActionError(null);
    try {
      await acceptFriendRequest(friendshipId, fromUid, user.uid);
    } catch {
      setActionError('Gagal menerima permintaan pertemanan.');
    } finally {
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
        <h1 className="text-xl font-bold text-slate-900">Teman</h1>
        <p className="mt-1 text-sm text-slate-500">
          Cari teman lewat email untuk berkolaborasi di notebook bersama.
        </p>
      </div>

      {(error || actionError) && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          {actionError || error}
        </div>
      )}

      <section className="rounded-2xl border border-slate-900/8 bg-white p-5 shadow-xs space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Tambah Teman</h2>
        <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="email"
            value={emailQuery}
            onChange={(e) => setEmailQuery(e.target.value)}
            placeholder="nama@email.com"
            aria-label="Cari pengguna berdasarkan email"
            className="flex-1 min-w-0 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
          <button
            type="submit"
            disabled={searching}
            className="shrink-0 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-indigo-700 active:scale-[0.97] disabled:opacity-60"
          >
            {searching ? 'Mencari...' : 'Cari'}
          </button>
        </form>

        {searchMessage && (
          <p className="text-sm text-slate-600">{searchMessage}</p>
        )}

        {requestSuccess && (
          <p className="text-sm font-medium text-emerald-700">{requestSuccess}</p>
        )}

        {searchResult && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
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
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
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
                className="shrink-0 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-indigo-700 active:scale-[0.97] disabled:opacity-60"
              >
                {sendingRequest ? 'Mengirim...' : 'Tambah Teman'}
              </button>
            )}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-900/8 bg-white p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Permintaan Masuk</h2>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700 tabular-nums">
            {pendingRequests.length}
          </span>
        </div>

        {loading ? (
          <div className="space-y-2.5">
            <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
          </div>
        ) : pendingRequests.length === 0 ? (
          <p className="text-sm text-slate-500">
            Belum ada permintaan pertemanan masuk.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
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
                      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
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

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleAccept(req.id, req.fromUid)}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-indigo-700 active:scale-[0.97] disabled:opacity-60"
                    >
                      Terima
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleReject(req.id)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-slate-50 active:scale-[0.97] disabled:opacity-60"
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

      <section className="rounded-2xl border border-slate-900/8 bg-white p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Daftar Teman</h2>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700 tabular-nums">
            {friends.length}
          </span>
        </div>

        {loading ? (
          <div className="space-y-2.5">
            <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
          </div>
        ) : friends.length === 0 ? (
          <p className="text-sm text-slate-500">
            Belum ada teman. Cari teman lewat email di atas untuk mulai belajar bersama.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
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
                        className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-rose-700 active:scale-[0.97] disabled:opacity-60"
                      >
                        {isBusy ? 'Menghapus...' : 'Konfirmasi'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmUnfriendUid(null)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-slate-50 active:scale-[0.97] disabled:opacity-60"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmUnfriendUid(friend.uid)}
                      className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 active:scale-[0.97] disabled:opacity-60"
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
