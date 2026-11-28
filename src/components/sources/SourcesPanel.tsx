'use client';

import { useEffect, useRef, useState } from 'react';
import { deleteSource, toggleSourceSelection } from '@/lib/firebase/sources';
import type { Source, SourceStatus, SourceType } from '@/types';

export interface SourcesPanelProps {
  notebookId: string;
  sources: Source[];
  loading: boolean;
  error: string | null;
  highlightedSourceId?: string | null;
  onOpenUpload: () => void;
}

const TYPE_BADGE: Record<
  SourceType,
  { label: string; colorVar: '--error' | '--warning' | '--link' | '--primary' }
> = {
  pdf: { label: 'PDF', colorVar: '--error' },
  mp3: { label: 'MP3', colorVar: '--warning' },
  audio: { label: 'AUDIO', colorVar: '--warning' },
  video: { label: 'VIDEO', colorVar: '--warning' },
  url: { label: 'URL', colorVar: '--link' },
  docx: { label: 'DOCX', colorVar: '--primary' },
  text: { label: 'TEKS', colorVar: '--primary' },
};

const STATUS_BADGE: Record<
  SourceStatus,
  { label: string; colorVar: '--success' | '--warning' | '--error' }
> = {
  ready: { label: 'Siap', colorVar: '--success' },
  processing: { label: 'Memproses...', colorVar: '--warning' },
  error: { label: 'Gagal', colorVar: '--error' },
};

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SourcesPanel({
  notebookId,
  sources,
  loading,
  error,
  highlightedSourceId,
  onOpenUpload,
}: SourcesPanelProps) {
  const itemRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!highlightedSourceId) return;
    const node = itemRefs.current[highlightedSourceId];
    if (!node) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollIntoView({
      block: 'nearest',
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [highlightedSourceId]);

  const selectedCount = sources.filter(
    (item) => item.status === 'ready' && item.isSelected !== false,
  ).length;

  async function handleToggle(source: Source, checked: boolean) {
    setBusyId(source.id);
    setActionError(null);
    try {
      await toggleSourceSelection(notebookId, source.id, checked);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Gagal mengubah pilihan sumber.',
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(source: Source) {
    setBusyId(source.id);
    setActionError(null);
    try {
      await deleteSource(notebookId, source.id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Gagal menghapus sumber.',
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <aside
      aria-label="Daftar sumber notebook"
      className="flex h-full min-h-0 flex-col bg-card"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-foreground">Sumber</h2>
          <p className="text-[11px] text-muted-foreground font-mono tabular-nums">
            {selectedCount}/{sources.length} aktif untuk AI
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenUpload}
          className="pressable inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
        >
          <span aria-hidden="true">+</span>
          <span>Tambah</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {(error || actionError) && (
          <div
            role="alert"
            className="mb-3 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-medium text-error wrap-anywhere"
          >
            {actionError ?? error}
          </div>
        )}

        {loading ? (
          <div className="space-y-2.5">
            {[1, 2, 3].map((item) => (
              <div
                key={item}
                className="rounded-xl border border-border bg-background p-3"
              >
                <div className="h-3.5 w-20 rounded bg-muted animate-pulse" />
                <div className="mt-2 h-4 w-3/4 rounded bg-muted animate-pulse" />
                <div className="mt-2 h-3 w-1/2 rounded bg-muted animate-pulse" />
              </div>
            ))}
          </div>
        ) : sources.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-background px-4 py-8 text-center">
            <p className="text-sm font-semibold text-foreground">
              Belum ada sumber
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Unggah PDF, DOCX, audio/video, atau URL (maks. 50 MB). Sistem menyimpan teks saja agar ruang tetap hemat.
            </p>
            <button
              type="button"
              onClick={onOpenUpload}
              className="pressable mt-4 inline-flex min-h-9 items-center rounded-xl bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
            >
              + Tambah Sumber Pertama
            </button>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {sources.map((source) => {
              const typeMeta = TYPE_BADGE[source.type] ?? TYPE_BADGE.text;
              const statusMeta = STATUS_BADGE[source.status] ?? STATUS_BADGE.ready;
              const isSelected = source.isSelected !== false;
              const isHighlighted = highlightedSourceId === source.id;
              const isBusy = busyId === source.id;
              const checkboxId = `source-check-${source.id}`;

              return (
                <li
                  key={source.id}
                  ref={(el) => {
                    itemRefs.current[source.id] = el;
                  }}
                  className={`rounded-xl border p-3 transition-colors duration-[160ms] ${
                    isHighlighted
                      ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                      : 'border-border bg-background/70'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      id={checkboxId}
                      type="checkbox"
                      checked={isSelected}
                      disabled={isBusy || source.status !== 'ready'}
                      onChange={(e) => void handleToggle(source, e.target.checked)}
                      style={{ accentColor: 'var(--primary)' }}
                      className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-border"
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            style={{ ['--badge-color' as string]: `var(${typeMeta.colorVar})` }}
                            className="badge-tinted rounded px-1.5 py-0.5 font-mono text-[10px] font-bold"
                          >
                            {typeMeta.label}
                          </span>
                          <span
                            style={{ ['--badge-color' as string]: `var(${statusMeta.colorVar})` }}
                            className="badge-tinted rounded-full px-2 py-0.5 text-[10px] font-semibold"
                          >
                            {statusMeta.label}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleDelete(source)}
                          disabled={isBusy}
                          aria-label={`Hapus sumber ${source.title}`}
                          className="pressable rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-error/10 hover:text-error disabled:opacity-50"
                        >
                          Hapus
                        </button>
                      </div>

                      <label
                        htmlFor={checkboxId}
                        className="mt-1.5 block cursor-pointer truncate text-xs font-semibold text-foreground"
                        title={source.title}
                      >
                        {source.title}
                      </label>

                      <p className="mt-0.5 text-[11px] text-muted-foreground font-mono tabular-nums wrap-anywhere">
                        {[
                          formatSize(source.metadata?.fileSize),
                          source.metadata?.pageCount
                            ? `${source.metadata.pageCount} hlm`
                            : null,
                          source.metadata?.domain ?? null,
                          source.storageDeleted ? 'Teks saja' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>

                      {source.content && (
                        <details className="mt-2">
                          <summary className="cursor-pointer select-none text-[11px] font-semibold text-link hover:underline">
                            Lihat Teks
                          </summary>
                          <div className="mt-1.5 max-h-40 overflow-y-auto rounded-lg border border-border bg-card p-2.5 text-[11px] leading-relaxed text-foreground whitespace-pre-wrap wrap-anywhere">
                            {source.content}
                          </div>
                        </details>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
