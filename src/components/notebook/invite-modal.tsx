'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { StatusBadge } from '@/components/ui/status-badge';
import { useFriends } from '@/hooks/use-friends';
import { inviteFriendToNotebook } from '@/lib/firebase/notebooks';

export interface InviteModalProps {
  open: boolean;
  onClose: () => void;
  notebookId: string;
  notebookTitle: string;
  currentUid: string;
  memberIds: string[];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function InviteModal({
  open,
  onClose,
  notebookId,
  notebookTitle,
  currentUid,
  memberIds,
}: InviteModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { friends, loading, error } = useFriends(open ? currentUid : null);
  const [invitingUid, setInvitingUid] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      setInviteError(null);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  function handleDialogClose() {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    onClose();
  }

  async function handleInvite(friend: {
    uid: string;
    displayName: string;
    avatarUrl: string | null;
  }) {
    setInvitingUid(friend.uid);
    setInviteError(null);
    try {
      await inviteFriendToNotebook(notebookId, friend);
    } catch {
      setInviteError('Gagal mengundang teman. Coba lagi.');
    } finally {
      setInvitingUid(null);
    }
  }

  const availableFriends = friends.filter((f) => !memberIds.includes(f.uid));

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-slate-900/8 bg-white p-0 text-slate-900 shadow-xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-slate-900/8 px-5 py-4">
        <div className="min-w-0">
          <h1 id={titleId} className="text-base font-bold text-slate-900">
            Undang Teman
          </h1>
          <p className="mt-0.5 truncate text-xs text-slate-500">
            Tambahkan kolaborator ke &ldquo;{notebookTitle}&rdquo;
          </p>
        </div>
        <button
          type="button"
          autoFocus
          onClick={() => dialogRef.current?.close()}
          aria-label="Tutup dialog"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors duration-[160ms] hover:bg-slate-100 hover:text-slate-800 active:scale-[0.97]"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="currentColor"
            className="h-4 w-4"
          >
            <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
          </svg>
        </button>
      </div>

      <div className="max-h-[60vh] overflow-y-auto px-5 py-4">
        {(error || inviteError) && (
          <div
            role="alert"
            className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
          >
            {inviteError ?? error}
          </div>
        )}

        {loading ? (
          <div className="space-y-2.5">
            {[1, 2, 3].map((item) => (
              <div
                key={item}
                className="h-14 animate-pulse rounded-xl bg-slate-100"
              />
            ))}
          </div>
        ) : availableFriends.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-8 text-center">
            <p className="text-sm font-medium text-slate-700">
              {friends.length === 0
                ? 'Belum ada teman untuk diundang'
                : 'Semua teman Anda sudah bergabung'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {friends.length === 0
                ? 'Tambahkan teman terlebih dahulu di halaman Teman.'
                : 'Tidak ada teman lain yang tersedia untuk diundang.'}
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {availableFriends.map((friend) => {
              const busy = invitingUid === friend.uid;
              return (
                <li
                  key={friend.uid}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-900/8 bg-slate-50/50 px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                      {getInitials(friend.displayName)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {friend.displayName}
                        </p>
                        <StatusBadge uid={friend.uid} />
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy || invitingUid !== null}
                    onClick={() => handleInvite(friend)}
                    className="shrink-0 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-indigo-700 active:scale-[0.97] disabled:opacity-60"
                  >
                    {busy ? 'Mengundang...' : 'Undang'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </dialog>
  );
}
