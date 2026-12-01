'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '@/lib/firebase/config';
import { STUDIO_AUDIO_COST, STUDIO_SUMMARY_COST } from '@/lib/points';
import { exportSummaryToPdf, formatSummaryAsMarkdown } from '@/lib/studio/export-pdf';
import type { StudioOutput, StudioOutputType, SubscriptionTier } from '@/types';

export interface StudioLock {
  uid: string;
  displayName: string;
  type?: StudioOutputType;
  expiresAtMs: number;
}

export interface StudioPanelProps {
  notebookId: string;
  notebookTitle: string;
  currentUid: string;
  notebookOwnerId: string;
  collapsed: boolean;
  onToggle: () => void;
  selectedSourceCount: number;
  studioLock: StudioLock | null;
  getIdToken: () => Promise<string>;
  onAskAboutSection: (question: string) => void;
  onOpenUpload: () => void;
}

const SPEED_OPTIONS = [1, 1.25, 1.5] as const;

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function StudioPanel({
  notebookId,
  notebookTitle,
  currentUid,
  notebookOwnerId,
  collapsed,
  onToggle,
  selectedSourceCount,
  studioLock,
  getIdToken,
  onAskAboutSection,
  onOpenUpload,
}: StudioPanelProps) {
  const [outputs, setOutputs] = useState<StudioOutput[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [generatingType, setGeneratingType] = useState<StudioOutputType | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [needsPoints, setNeedsPoints] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportingPdfId, setExportingPdfId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Interactive audio player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRateIdx, setPlaybackRateIdx] = useState(0);
  const [audioLoadError, setAudioLoadError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const abortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleteTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!studioLock) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 2000);
    return () => clearInterval(id);
  }, [studioLock]);

  useEffect(() => {
    let active = true;
    setLoadingList(true);

    void (async () => {
      try {
        const token = await getIdToken();
        const res = await fetch(
          `/api/studio/generate?notebookId=${encodeURIComponent(notebookId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store',
          },
        );
        if (!res.ok || !active) return;
        const data = (await res.json()) as { outputs?: StudioOutput[] };
        if (Array.isArray(data.outputs) && active) {
          setOutputs(data.outputs);
          setSelectedId((prev) =>
            prev && data.outputs!.some((item) => item.id === prev)
              ? prev
              : (data.outputs![0]?.id ?? null),
          );
        }
      } catch {
        // Fallback to live snapshot if available
      } finally {
        if (active) setLoadingList(false);
      }
    })();

    const q = query(
      collection(db, 'notebooks', notebookId, 'studioOutputs'),
      orderBy('createdAt', 'desc'),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (!active) return;
        const items = snap.docs.map((d) => ({
          ...(d.data() as Omit<StudioOutput, 'id'>),
          id: d.id,
        }));
        setOutputs(items);
        setSelectedId((prev) =>
          prev && items.some((item) => item.id === prev) ? prev : (items[0]?.id ?? null),
        );
        setLoadingList(false);
      },
      () => {
        // Ignore Firestore rule denial when served via authenticated Admin API
        if (active) setLoadingList(false);
      },
    );

    return () => {
      active = false;
      unsub();
    };
  }, [notebookId, getIdToken]);

  const activeOutput = useMemo(
    () => outputs.find((item) => item.id === selectedId) ?? outputs[0] ?? null,
    [outputs, selectedId],
  );

  // Reset player state when switching selected audio output
  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setAudioLoadError(null);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }, [activeOutput?.id]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEED_OPTIONS[playbackRateIdx];
    }
  }, [playbackRateIdx, activeOutput?.id]);

  const lockActive = Boolean(studioLock && studioLock.expiresAtMs > nowMs);
  const busy = lockActive || generatingType !== null;

  const activeDialogueIdx = useMemo(() => {
    if (!activeOutput?.dialogue || activeOutput.dialogue.length === 0 || duration <= 0) {
      return 0;
    }
    const ratio = Math.min(0.9999, Math.max(0, currentTime / duration));
    const idx = activeOutput.dialogue.findIndex(
      (turn) => ratio >= turn.startRatio && ratio <= turn.endRatio,
    );
    return idx >= 0 ? idx : 0;
  }, [activeOutput?.dialogue, currentTime, duration]);

  async function handleGenerate(type: StudioOutputType, forceRegenerate = false) {
    if (busy) return;
    if (selectedSourceCount === 0) {
      setActionError(
        'Belum ada sumber belajar aktif. Unggah atau centang minimal 1 sumber di panel Sumber terlebih dahulu.',
      );
      return;
    }

    setGeneratingType(type);
    setActionError(null);
    setStatusNotice(null);
    setNeedsPoints(false);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const token = await getIdToken();
      const res = await fetch('/api/studio/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ notebookId, type, forceRegenerate }),
        signal: controller.signal,
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        cacheHit?: boolean;
        pointsUsed?: number;
        balance?: { totalPoints?: number; subscriptionTier?: SubscriptionTier };
        output?: StudioOutput;
      };

      if (!res.ok) {
        if (res.status === 402 || data.code === 'INSUFFICIENT_POINTS') {
          setNeedsPoints(true);
        }
        setActionError(data.error || 'Gagal membuat materi Studio.');
        return;
      }

      if (data.balance) {
        window.dispatchEvent(
          new CustomEvent('conote:points-updated', { detail: data.balance }),
        );
      }

      if (data.output?.id) {
        const created = data.output;
        setOutputs((prev) => [
          created,
          ...prev.filter((item) => item.id !== created.id),
        ]);
        setSelectedId(created.id);
      }
      if (data.cacheHit) {
        setStatusNotice('Menampilkan hasil tersimpan untuk sumber yang sama (0 poin).');
      } else if (typeof data.pointsUsed === 'number') {
        setStatusNotice(`Berhasil dibuat (-${data.pointsUsed} poin).`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setActionError(err instanceof Error ? err.message : 'Gagal menghubungi server.');
    } finally {
      setGeneratingType(null);
    }
  }

  async function handleDeleteOutput(outputId: string) {
    setDeletingId(outputId);
    setActionError(null);
    try {
      const token = await getIdToken();
      const res = await fetch(
        `/api/studio/${encodeURIComponent(outputId)}?notebookId=${encodeURIComponent(notebookId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setActionError(data.error || 'Gagal menghapus output Studio.');
        return;
      }
      setOutputs((prev) => prev.filter((item) => item.id !== outputId));
      if (selectedId === outputId) {
        setSelectedId(null);
      }
      setConfirmDeleteId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal menghapus output Studio.');
    } finally {
      setDeletingId(null);
    }
  }

  async function handleExportPdf(item: StudioOutput) {
    if (!item.summary) return;
    setExportingPdfId(item.id);
    setActionError(null);
    try {
      await exportSummaryToPdf(item.summary, {
        notebookTitle,
        sourceTitles: item.sourceTitles,
      });
    } catch {
      setActionError('Gagal membuat berkas PDF. Silakan coba lagi.');
    } finally {
      setExportingPdfId(null);
    }
  }

  async function handleCopyMarkdown(item: StudioOutput) {
    if (!item.summary) return;
    try {
      const md = formatSummaryAsMarkdown(item.summary, {
        notebookTitle,
        sourceTitles: item.sourceTitles,
      });
      await navigator.clipboard.writeText(md);
      setCopiedId(item.id);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(
        () => setCopiedId((curr) => (curr === item.id ? null : curr)),
        2000,
      );
    } catch {
      setActionError('Tidak dapat menyalin teks ke clipboard.');
    }
  }

  function togglePlayPause() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().catch(() => {
        setAudioLoadError('Browser menunda pemutaran audio. Tekan Play sekali lagi.');
      });
    } else {
      audio.pause();
    }
  }

  function seekToRatio(ratio: number) {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(duration) || duration <= 0) return;
    const nextTime = Math.min(duration, Math.max(0, ratio * duration));
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
    if (audio.paused) {
      void audio.play().catch(() => undefined);
    }
  }

  function handleInterruptAsk() {
    if (!activeOutput) return;
    audioRef.current?.pause();
    const turns = activeOutput.dialogue ?? [];
    const activeTurn = turns[activeDialogueIdx];
    const snippet = activeTurn
      ? `bagian dialog ${activeTurn.speaker}: "${activeTurn.text.slice(0, 140)}"`
      : `materi "${activeOutput.title}"`;
    onAskAboutSection(
      `Tolong jelaskan lebih detail tentang ${snippet}. Berikan contoh sederhana berdasarkan sumber belajar.`,
    );
  }

  return (
    <aside
      aria-label="Panel Studio"
      className={`flex h-full min-h-0 flex-col bg-sidebar transition-[width] duration-200 lg:border-r lg:border-border ${
        collapsed ? 'w-full lg:w-12' : 'w-full lg:w-[320px]'
      }`}
    >
      {/* Header */}
      <div className={`flex h-12 shrink-0 items-center border-b border-border ${collapsed ? 'justify-between px-3 lg:justify-center lg:px-0.5' : 'justify-between px-3'}`}>
        <h2
          className={`text-xs font-semibold uppercase tracking-wide text-muted-foreground ${
            collapsed ? 'lg:hidden' : ''
          }`}
        >
          Studio
        </h2>
        <button
          type="button"
          onClick={onToggle}
          title={collapsed ? 'Buka Studio' : 'Tutup Studio'}
          aria-label={collapsed ? 'Buka panel Studio' : 'Tutup panel Studio'}
          aria-expanded={!collapsed}
          className="btn-ghost-reveal hidden min-h-11 min-w-11 items-center justify-center rounded-lg text-muted-foreground lg:inline-flex"
        >
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" className="h-4 w-4" aria-hidden="true">
            {collapsed ? (
              <path d="M7.5 4.5 13 10l-5.5 5.5" strokeLinecap="round" strokeLinejoin="round" />
            ) : (
              <path d="M12.5 4.5 7 10l5.5 5.5" strokeLinecap="round" strokeLinejoin="round" />
            )}
          </svg>
        </button>
      </div>

      {/* Body — hidden on desktop when collapsed, always shown when open or on mobile tab */}
      <div className={`flex min-h-0 flex-1 flex-col ${collapsed ? 'lg:hidden' : ''}`}>
        {/* Two NotebookLM-style studio generators using clean borderless surface-reveal rows */}
        <div className="shrink-0 space-y-1.5 border-b border-border px-3 py-3">
          <button
            type="button"
            disabled={busy || selectedSourceCount === 0}
            onClick={() => handleGenerate('audio')}
            className="surface-reveal pressable flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left disabled:cursor-not-allowed disabled:opacity-55"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4" aria-hidden="true">
                  <path d="M9 18V5l12-2v13" strokeLinecap="round" strokeLinejoin="round" />
                  <circle cx="6" cy="18" r="3" />
                  <circle cx="18" cy="16" r="3" />
                </svg>
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-foreground">
                  {generatingType === 'audio' ? 'Membuat audio podcast...' : 'Ringkasan Audio'}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  Podcast interaktif 2 host
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground tabular-nums">
              {STUDIO_AUDIO_COST} poin
            </span>
          </button>

          <button
            type="button"
            disabled={busy || selectedSourceCount === 0}
            onClick={() => handleGenerate('summary')}
            className="surface-reveal pressable flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left disabled:cursor-not-allowed disabled:opacity-55"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-700">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4" aria-hidden="true">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-foreground">
                  {generatingType === 'summary' ? 'Menyusun rangkuman...' : 'Rangkuman PDF'}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  Ringkas materi, istilah &amp; kuis
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground tabular-nums">
              {STUDIO_SUMMARY_COST} poin
            </span>
          </button>

          {selectedSourceCount === 0 && (
            <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground">
              <span>Pilih minimal 1 sumber aktif.</span>
              <button
                type="button"
                onClick={onOpenUpload}
                className="inline-flex min-h-11 items-center px-2 font-semibold text-primary hover:underline"
              >
                Tambah sumber
              </button>
            </div>
          )}
        </div>

        {/* Status, Lock, and Error banners */}
        {(lockActive || actionError || statusNotice) && (
          <div className="shrink-0 space-y-1.5 border-b border-border px-3 py-2">
            {lockActive && !generatingType && studioLock && (
              <p role="status" className="text-[11px] font-medium text-primary">
                {studioLock.displayName} sedang membuat materi Studio...
              </p>
            )}
            {statusNotice && !actionError && (
              <p role="status" className="text-[11px] font-medium text-emerald-700">
                {statusNotice}
              </p>
            )}
            {actionError && (
              <div role="alert" className="space-y-1 text-[11px] text-error">
                <p>{actionError}</p>
                {needsPoints && (
                  <Link href="/billing" className="inline-block font-semibold text-primary underline">
                    Isi poin / Top-Up &rarr;
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        {/* Saved Outputs Selector + Detail View */}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {loadingList ? (
            <div className="space-y-2 py-2">
              <div className="h-9 animate-pulse rounded-lg bg-muted" />
              <div className="h-24 animate-pulse rounded-xl bg-muted" />
            </div>
          ) : outputs.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-3 py-10 text-center">
              <p className="text-xs font-medium text-foreground">Studio siap digunakan</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Ubah sumber aktif menjadi audio diskusi dua host atau rangkuman PDF siap cetak.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Compact history switcher if more than 1 output */}
              {outputs.length > 0 && (
                <ul aria-label="Daftar output Studio" className="space-y-1">
                  {outputs.map((item) => {
                    const isSelected = activeOutput?.id === item.id;
                    const canDelete = item.createdBy === currentUid || notebookOwnerId === currentUid;
                    return (
                      <li key={item.id} className="group flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedId(item.id)}
                          aria-current={isSelected ? 'true' : undefined}
                          className={`surface-reveal flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs ${
                            isSelected ? 'bg-card font-semibold text-foreground shadow-2xs ring-1 ring-border' : 'text-muted-foreground'
                          }`}
                        >
                          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-primary">
                            {item.type === 'audio' ? 'Audio' : 'PDF'}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{item.title}</span>
                        </button>

                        {canDelete && (
                          confirmDeleteId === item.id ? (
                            <div
                              className="flex shrink-0 items-center gap-1"
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const targetId = item.id;
                                  setConfirmDeleteId(null);
                                  requestAnimationFrame(() =>
                                    deleteTriggerRefs.current[targetId]?.focus(),
                                  );
                                }
                              }}
                            >
                              <button
                                type="button"
                                disabled={deletingId === item.id}
                                aria-label={`Konfirmasi hapus ${item.title}`}
                                onClick={() => handleDeleteOutput(item.id)}
                                className="pressable inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg bg-error px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-error/90 disabled:opacity-50"
                              >
                                {deletingId === item.id ? '...' : 'Ya'}
                              </button>
                              <button
                                type="button"
                                autoFocus
                                disabled={deletingId === item.id}
                                aria-label={`Batal hapus ${item.title}`}
                                onClick={() => {
                                  setConfirmDeleteId(null);
                                  requestAnimationFrame(() =>
                                    deleteTriggerRefs.current[item.id]?.focus(),
                                  );
                                }}
                                className="pressable inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <button
                              ref={(el) => {
                                deleteTriggerRefs.current[item.id] = el;
                              }}
                              type="button"
                              aria-label={`Hapus ${item.title}`}
                              onClick={() => setConfirmDeleteId(item.id)}
                              className="btn-ghost-reveal inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-75 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                            >
                              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
                                <path d="M4 6h12M8 6V4h4v2m-5 3v6m4-6v6M6 6l1 10h6l1-10" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            </button>
                          )
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* Active Audio Player View */}
              {activeOutput?.type === 'audio' && (
                <section aria-label="Pemutar Ringkasan Audio" className="space-y-3 border-t border-border pt-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold leading-snug text-foreground">
                        {activeOutput.title}
                      </h3>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        Raka &amp; Dina · {activeOutput.sourceTitles.length} sumber
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy || selectedSourceCount === 0}
                      onClick={() => handleGenerate('audio', true)}
                      title="Buat ulang audio (3 poin)"
                      className="btn-ghost-reveal inline-flex min-h-11 shrink-0 items-center rounded-lg px-2.5 text-[11px] font-medium text-muted-foreground"
                    >
                      Buat ulang
                    </button>
                  </div>

                  {activeOutput.audioUrl && (
                    <>
                      <audio
                        ref={audioRef}
                        src={activeOutput.audioUrl}
                        preload="metadata"
                        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
                        onPlay={() => setPlaying(true)}
                        onPause={() => setPlaying(false)}
                        onEnded={() => setPlaying(false)}
                        onError={() => setAudioLoadError('Gagal memuat berkas audio.')}
                      />

                      <div className="rounded-xl bg-muted/60 p-2.5">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={togglePlayPause}
                            aria-label={playing ? 'Jeda audio' : 'Putar audio'}
                            className="pressable inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs"
                          >
                            {playing ? (
                              <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4" aria-hidden="true">
                                <rect x="5" y="4" width="3.5" height="12" rx="1" />
                                <rect x="11.5" y="4" width="3.5" height="12" rx="1" />
                              </svg>
                            ) : (
                              <svg viewBox="0 0 20 20" fill="currentColor" className="ml-0.5 h-4 w-4" aria-hidden="true">
                                <path d="M6.5 4.5v11l9-5.5-9-5.5Z" />
                              </svg>
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            <input
                              type="range"
                              aria-label="Posisi audio"
                              min={0}
                              max={duration > 0 ? duration : 100}
                              step={0.1}
                              value={duration > 0 ? currentTime : 0}
                              disabled={duration <= 0}
                              onChange={(e) => {
                                const next = Number(e.target.value);
                                if (audioRef.current) {
                                  audioRef.current.currentTime = next;
                                }
                                setCurrentTime(next);
                              }}
                              className="min-h-11 w-full cursor-pointer accent-primary"
                            />
                            <div className="-mt-2 flex justify-between text-[10px] font-medium text-muted-foreground tabular-nums">
                              <span>{formatAudioTime(currentTime)}</span>
                              <span>{formatAudioTime(duration)}</span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setPlaybackRateIdx((prev) => (prev + 1) % SPEED_OPTIONS.length)
                            }
                            aria-label={`Kecepatan putar ${SPEED_OPTIONS[playbackRateIdx]} kali`}
                            className="btn-ghost-reveal inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg px-2 text-[11px] font-semibold text-foreground tabular-nums"
                          >
                            {SPEED_OPTIONS[playbackRateIdx]}×
                          </button>
                        </div>

                        {audioLoadError && (
                          <p className="mt-1.5 text-[11px] text-error">{audioLoadError}</p>
                        )}
                      </div>
                    </>
                  )}

                  {/* Ask / Interrupt CTA */}
                  <button
                    type="button"
                    onClick={handleInterruptAsk}
                    className="btn-ghost-reveal flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-border/80 bg-card px-3 py-2 text-xs font-semibold text-primary"
                  >
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" className="h-3.5 w-3.5" aria-hidden="true">
                      <path d="M10 13.5v-1a2 2 0 1 1 2-2M10 16h.01" strokeLinecap="round" strokeLinejoin="round" />
                      <circle cx="10" cy="10" r="7.5" />
                    </svg>
                    Tanya Bagian Ini ke AI
                  </button>

                  {/* Interactive Synced Transcript */}
                  {activeOutput.dialogue && activeOutput.dialogue.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Transkrip Interaktif
                      </p>
                      <div className="space-y-1">
                        {activeOutput.dialogue.map((turn, idx) => {
                          const isCurrent = duration > 0 && idx === activeDialogueIdx;
                          return (
                            <button
                              key={`${turn.speaker}-${idx}`}
                              type="button"
                              onClick={() => seekToRatio(turn.startRatio)}
                              className={`surface-reveal block w-full rounded-lg border-l-2 px-2.5 py-1.5 text-left text-xs leading-relaxed ${
                                isCurrent
                                  ? 'border-l-primary bg-primary/8 text-foreground'
                                  : 'border-l-transparent text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              <span className="mr-1.5 font-semibold text-foreground">
                                {turn.speaker}:
                              </span>
                              <span>{turn.text}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* Active Structured Summary + PDF View */}
              {activeOutput?.type === 'summary' && activeOutput.summary && (
                <section aria-label="Rangkuman Terstruktur" className="space-y-3 border-t border-border pt-3">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="min-w-0 text-xs font-bold leading-snug text-foreground">
                      {activeOutput.summary.title}
                    </h3>
                    <button
                      type="button"
                      disabled={busy || selectedSourceCount === 0}
                      onClick={() => handleGenerate('summary', true)}
                      title="Buat ulang rangkuman (1 poin)"
                      className="btn-ghost-reveal inline-flex min-h-11 shrink-0 items-center rounded-lg px-2.5 text-[11px] font-medium text-muted-foreground"
                    >
                      Buat ulang
                    </button>
                  </div>

                  {/* Export Actions */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={exportingPdfId === activeOutput.id}
                      onClick={() => handleExportPdf(activeOutput)}
                      className="pressable inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground shadow-2xs disabled:opacity-60"
                    >
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" className="h-3.5 w-3.5" aria-hidden="true">
                        <path d="M10 3.5v9m0 0-3.5-3.5M10 12.5l3.5-3.5M4 15.5h12" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      {exportingPdfId === activeOutput.id ? 'Menyiapkan...' : 'Unduh PDF'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyMarkdown(activeOutput)}
                      className="btn-ghost-reveal inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground"
                    >
                      {copiedId === activeOutput.id ? 'Tersalin!' : 'Salin MD'}
                    </button>
                  </div>

                  <div className="space-y-3 text-xs leading-relaxed text-foreground">
                    <div>
                      <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Gambaran Umum
                      </h4>
                      <p className="mt-1 text-foreground/90">{activeOutput.summary.overview}</p>
                    </div>

                    <div>
                      <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Poin Penting
                      </h4>
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-foreground/90">
                        {activeOutput.summary.keyPoints.map((pt, i) => (
                          <li key={i}>{pt}</li>
                        ))}
                      </ul>
                    </div>

                    {activeOutput.summary.glossary.length > 0 && (
                      <div>
                        <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Istilah Kunci
                        </h4>
                        <dl className="mt-1 space-y-1.5">
                          {activeOutput.summary.glossary.map((g, i) => (
                            <div key={i}>
                              <dt className="font-semibold text-foreground">{g.term}</dt>
                              <dd className="text-muted-foreground">{g.definition}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    )}

                    {activeOutput.summary.quiz.length > 0 && (
                      <div>
                        <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Kuis Singkat
                        </h4>
                        <div className="mt-1 space-y-1.5">
                          {activeOutput.summary.quiz.map((q, i) => (
                            <details
                              key={`${activeOutput.id}-quiz-${i}`}
                              className="surface-reveal rounded-lg px-2 py-1"
                            >
                              <summary className="flex min-h-11 cursor-pointer items-center font-medium text-foreground">
                                {q.question}
                              </summary>
                              <p className="pb-2 text-muted-foreground">{q.answer}</p>
                            </details>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
