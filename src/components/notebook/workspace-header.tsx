'use client';

import { useState, type FormEvent } from 'react';
import { StatusBadge } from '@/components/ui/status-badge';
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

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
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
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleInput, setTitleInput] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'delete' | 'leave' | null>(
    null,
  );
  const [mutating, setMutating] = useState(false);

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
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-900/8 bg-white px-4 py-2.5">
      <div className="flex min-w-0 items-center gap-3">
        {editingTitle ? (
          <form onSubmit={handleSaveTitle} className="flex items-center gap-2">
            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              autoFocus
              maxLength={100}
              aria-label="Judul notebook"
              className="w-56 rounded-lg border border-indigo-400 px-2.5 py-1 text-sm font-semibold text-slate-900 outline-none"
            />
            <button
              type="submit"
              disabled={savingTitle}
              className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 active:scale-[0.97] disabled:opacity-60"
            >
              {savingTitle ? '...' : 'Simpan'}
            </button>
            <button
              type="button"
              onClick={() => setEditingTitle(false)}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 active:scale-[0.97]"
            >
              Batal
            </button>
          </form>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-base font-bold text-slate-900">
              {notebook.title}
            </h1>
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setTitleInput(notebook.title);
                  setEditingTitle(true);
                }}
                className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 active:scale-[0.97]"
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
              className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[11px] font-bold text-indigo-700 ring-2 ring-white"
            >
              <span>{getInitials(member.displayName)}</span>
              <span className="absolute -bottom-0.5 -right-0.5">
                <StatusBadge uid={member.uid} />
              </span>
            </div>
          ))}
          {members.length > 5 && (
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              +{members.length - 5}
            </span>
          )}
        </div>

        {isOwner && (
          <button
            type="button"
            onClick={onOpenInvite}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition-[transform,background-color] duration-[160ms] hover:bg-indigo-700 active:scale-[0.97]"
          >
            + Undang
          </button>
        )}

        {confirmAction ? (
          <div className="flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1">
            <span className="text-xs font-medium text-red-700">
              {confirmAction === 'delete' ? 'Hapus permanen?' : 'Keluar?'}
            </span>
            <button
              type="button"
              disabled={mutating}
              onClick={handleConfirmedAction}
              className="rounded-md bg-red-600 px-2 py-0.5 text-xs font-semibold text-white hover:bg-red-700 active:scale-[0.97] disabled:opacity-60"
            >
              {mutating ? '...' : 'Ya'}
            </button>
            <button
              type="button"
              disabled={mutating}
              onClick={() => setConfirmAction(null)}
              className="rounded-md bg-white px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 active:scale-[0.97]"
            >
              Batal
            </button>
          </div>
        ) : isOwner ? (
          <button
            type="button"
            onClick={() => setConfirmAction('delete')}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-600 transition-colors hover:bg-red-50 active:scale-[0.97]"
          >
            Hapus Notebook
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmAction('leave')}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 active:scale-[0.97]"
          >
            Keluar
          </button>
        )}
      </div>
    </div>
  );
}
