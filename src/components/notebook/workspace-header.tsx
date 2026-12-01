'use client';

import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { StatusBadge } from '@/components/ui/status-badge';
import { getInitials } from '@/lib/text';
import type { Notebook, NotebookMember } from '@/types';

export interface WorkspaceHeaderProps {
  notebook: Notebook;
  members: NotebookMember[];
  isOwner: boolean;
  onRename: (title: string) => Promise<void>;
  onOpenInvite: () => void;
  onDelete: () => Promise<void>;
  onLeave: () => Promise<void>;
  onError: (message: string | null) => void;
}

export function WorkspaceHeader({
  notebook,
  members,
  isOwner,
  onRename,
  onOpenInvite,
  onDelete,
  onLeave,
  onError,
}: WorkspaceHeaderProps) {
  const editTriggerRef = useRef<HTMLButtonElement>(null);
  const confirmTriggerRef = useRef<HTMLButtonElement>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleInput, setTitleInput] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'delete' | 'leave' | null>(
    null,
  );
  const [mutating, setMutating] = useState(false);

  function cancelEditTitle() {
    setEditingTitle(false);
    requestAnimationFrame(() => editTriggerRef.current?.focus());
  }

  function cancelConfirmedAction() {
    setConfirmAction(null);
    requestAnimationFrame(() => confirmTriggerRef.current?.focus());
  }

  async function handleSaveTitle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!titleInput.trim()) return;

    setSavingTitle(true);
    onError(null);
    try {
      await onRename(titleInput);
      setEditingTitle(false);
    } catch (err) {
      onError(
        err instanceof Error ? err.message : 'Gagal mengubah judul notebook.',
      );
    } finally {
      setSavingTitle(false);
    }
  }

  async function handleConfirmedAction() {
    if (!confirmAction) return;
    setMutating(true);
    onError(null);
    try {
      if (confirmAction === 'delete') {
        await onDelete();
      } else {
        await onLeave();
      }
    } catch {
      onError(
        confirmAction === 'delete'
          ? 'Gagal menghapus notebook.'
          : 'Gagal keluar dari notebook.',
      );
      setMutating(false);
    }
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-2.5">
      <div className="flex min-w-0 items-center gap-3">
        {editingTitle ? (
          <form
            onSubmit={handleSaveTitle}
            onKeyDown={(e: KeyboardEvent<HTMLFormElement>) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                cancelEditTitle();
              }
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              autoFocus
              maxLength={100}
              aria-label="Judul notebook"
              className="w-56 min-h-11 rounded-lg border border-primary px-2.5 py-1.5 text-sm font-semibold text-foreground outline-none"
            />
            <button
              type="submit"
              disabled={savingTitle}
              className="pressable inline-flex min-h-11 items-center rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {savingTitle ? '...' : 'Simpan'}
            </button>
            <button
              type="button"
              onClick={cancelEditTitle}
              className="pressable inline-flex min-h-11 items-center rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-muted"
            >
              Batal
            </button>
          </form>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-base font-bold text-foreground">
              {notebook.title}
            </h1>
            {isOwner && (
              <button
                ref={editTriggerRef}
                type="button"
                onClick={() => {
                  setTitleInput(notebook.title);
                  setEditingTitle(true);
                }}
                className="pressable inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                Ubah
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-1.5" aria-label="Anggota notebook">
          {members.slice(0, 5).map((member) => (
            <div
              key={member.uid}
              title={`${member.displayName} (${member.role === 'owner' ? 'Pemilik' : 'Kolaborator'})`}
              className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary ring-2 ring-card"
            >
              <span>{getInitials(member.displayName)}</span>
              <span className="absolute -bottom-0.5 -right-0.5">
                <StatusBadge uid={member.uid} />
              </span>
            </div>
          ))}
          {members.length > 5 && (
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              +{members.length - 5}
            </span>
          )}
        </div>

        {isOwner && (
          <button
            type="button"
            onClick={onOpenInvite}
            className="pressable inline-flex min-h-11 items-center rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
          >
            + Undang
          </button>
        )}

        {confirmAction ? (
          <div
            onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                cancelConfirmedAction();
              }
            }}
            className="flex items-center gap-1.5 rounded-lg border border-error/30 bg-error/10 px-2.5 py-1"
          >
            <span className="text-xs font-medium text-error">
              {confirmAction === 'delete' ? 'Hapus permanen?' : 'Keluar?'}
            </span>
            <button
              type="button"
              disabled={mutating}
              onClick={handleConfirmedAction}
              className="pressable inline-flex min-h-11 min-w-11 items-center justify-center rounded-md bg-error px-3 py-1.5 text-xs font-semibold text-white hover:bg-error/90 disabled:opacity-60"
            >
              {mutating ? '...' : 'Ya'}
            </button>
            <button
              type="button"
              autoFocus
              disabled={mutating}
              onClick={cancelConfirmedAction}
              className="pressable inline-flex min-h-11 min-w-11 items-center justify-center rounded-md bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
            >
              Batal
            </button>
          </div>
        ) : isOwner ? (
          <button
            ref={confirmTriggerRef}
            type="button"
            onClick={() => setConfirmAction('delete')}
            className="pressable inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-error hover:bg-error/10"
          >
            Hapus Notebook
          </button>
        ) : (
          <button
            ref={confirmTriggerRef}
            type="button"
            onClick={() => setConfirmAction('leave')}
            className="pressable inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted"
          >
            Keluar
          </button>
        )}
      </div>
    </div>
  );
}
