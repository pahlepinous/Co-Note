'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import Link from 'next/link';
import {
  SourceProcessError,
  addUrlSource,
  uploadAndProcessSource,
  type SourceUploadStage,
} from '@/lib/firebase/sources';
import { MAX_SOURCE_FILE_SIZE_BYTES } from '@/types';

type UploadTab = 'file' | 'url';

export interface SourceUploadModalProps {
  open: boolean;
  notebookId: string;
  uid: string;
  getIdToken: () => Promise<string>;
  onClose: () => void;
  onAdded?: (sourceId: string) => void;
}

const STAGE_LABELS: Record<SourceUploadStage, string> = {
  uploading: '1/3 Mengunggah file sementara...',
  transcribing: '2/3 Mengekstrak & mentranskripsi menjadi teks...',
  cleaning: '3/3 Menghapus file asli dari penyimpanan...',
  done: 'Selesai! Hanya teks yang disimpan.',
};

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SourceUploadModal({
  open,
  notebookId,
  uid,
  getIdToken,
  onClose,
  onAdded,
}: SourceUploadModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileTabRef = useRef<HTMLButtonElement>(null);
  const urlTabRef = useRef<HTMLButtonElement>(null);

  const titleId = useId();
  const fileInputId = useId();
  const urlInputId = useId();
  const urlTitleId = useId();

  const [activeTab, setActiveTab] = useState<UploadTab>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [urlValue, setUrlValue] = useState('');
  const [urlTitle, setUrlTitle] = useState('');

  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<SourceUploadStage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsPoints, setNeedsPoints] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setError(null);
      setNeedsPoints(false);
      setStage(null);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && !busy) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [busy]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next: UploadTab = activeTab === 'file' ? 'url' : 'file';
    setActiveTab(next);
    setError(null);
    setNeedsPoints(false);
    if (next === 'file') fileTabRef.current?.focus();
    else urlTabRef.current?.focus();
  }

  function pickFile(file: File | null) {
    setError(null);
    setNeedsPoints(false);
    setStage(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size <= 0) {
      setSelectedFile(null);
      setError('File kosong dan tidak memiliki isi.');
      return;
    }
    if (file.size > MAX_SOURCE_FILE_SIZE_BYTES) {
      setSelectedFile(null);
      setError(
        `Ukuran file (${formatMb(file.size)}) melebihi batas maksimal 50 MB.`,
      );
      return;
    }
    setSelectedFile(file);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    pickFile(event.target.files?.[0] ?? null);
    event.target.value = '';
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragActive(false);
    if (busy) return;
    pickFile(event.dataTransfer.files?.[0] ?? null);
  }

  async function handleFileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFile || busy) return;

    setBusy(true);
    setError(null);
    setNeedsPoints(false);
    try {
      const idToken = await getIdToken();
      const result = await uploadAndProcessSource({
        notebookId,
        uid,
        file: selectedFile,
        idToken,
        onStage: setStage,
      });
      setSelectedFile(null);
      onAdded?.(result.sourceId);
      onClose();
    } catch (err) {
      setStage(null);
      if (err instanceof SourceProcessError && err.status === 402) {
        setNeedsPoints(true);
      }
      setError(
        err instanceof Error ? err.message : 'Gagal memproses file sumber.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleUrlSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!urlValue.trim() || busy) return;

    setBusy(true);
    setError(null);
    setNeedsPoints(false);
    try {
      const idToken = await getIdToken();
      const result = await addUrlSource({
        notebookId,
        url: urlValue.trim(),
        title: urlTitle.trim() || undefined,
        idToken,
      });
      setUrlValue('');
      setUrlTitle('');
      onAdded?.(result.sourceId);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal mengambil konten URL.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        if (!busy) onClose();
      }}
      closedby={busy ? 'none' : 'any'}
      className="m-auto w-[min(92dvw,32rem)] rounded-2xl border border-border bg-card p-0 text-foreground shadow-xl"
    >
      <div className="p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 id={titleId} className="text-lg font-bold text-foreground">
              Tambah Sumber Belajar
            </h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Maksimal 50 MB per file. File mentah dihapus otomatis setelah menjadi teks.
            </p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            disabled={busy}
            aria-label="Tutup dialog"
            className="pressable inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-card text-sm font-semibold text-muted-foreground hover:bg-muted disabled:opacity-50"
          >
            &times;
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Metode tambah sumber"
          className="mt-4 inline-flex w-full rounded-xl border border-border bg-muted p-1"
        >
          {(
            [
              { id: 'file', label: 'Unggah File (<= 50 MB)', ref: fileTabRef },
              { id: 'url', label: 'Tautan Artikel / URL', ref: urlTabRef },
            ] as const
          ).map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={tab.ref}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                disabled={busy}
                onClick={() => {
                  setActiveTab(tab.id);
                  setError(null);
                  setNeedsPoints(false);
                }}
                onKeyDown={handleTabKeyDown}
                className={`pressable flex-1 rounded-lg border-b-2 px-3 py-1.5 text-xs font-semibold ${
                  selected
                    ? 'border-primary bg-card text-primary shadow-xs'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error/30 bg-error/10 px-3.5 py-2.5 text-xs font-medium text-error"
          >
            <span className="min-w-0 wrap-anywhere">{error}</span>
            {needsPoints && (
              <Link
                href="/billing"
                className="shrink-0 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:bg-primary/90"
              >
                Top-Up / Pro &rarr;
              </Link>
            )}
          </div>
        )}

        {/* File Upload Tab */}
        <div role="tabpanel" hidden={activeTab !== 'file'}>
          <form onSubmit={handleFileSubmit} className="mt-4 space-y-4">
            <label
              htmlFor={fileInputId}
              onDragOver={(e) => {
                e.preventDefault();
                if (!busy) setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-7 text-center transition-colors ${
                dragActive
                  ? 'border-primary bg-primary/5'
                  : 'border-border bg-background hover:bg-muted/50'
              }`}
            >
              <input
                id={fileInputId}
                type="file"
                disabled={busy}
                accept=".pdf,.docx,.txt,.md,.csv,.json,.mp3,.wav,.m4a,.ogg,.mp4,.mov,.webm,.png,.jpg,.jpeg,.webp"
                onChange={handleFileChange}
                className="visually-hidden"
              />
              <span className="text-sm font-semibold text-foreground">
                {selectedFile
                  ? selectedFile.name
                  : 'Klik untuk pilih file atau seret ke sini'}
              </span>
              <span className="mt-1 text-xs text-muted-foreground font-mono tabular-nums">
                {selectedFile
                  ? `${formatMb(selectedFile.size)} · siap diproses`
                  : 'PDF, DOCX, TXT, Audio/Video, atau Gambar (maks. 50 MB)'}
              </span>
            </label>

            {stage && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs font-medium text-primary"
              >
                {STAGE_LABELS[stage]}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                disabled={busy}
                className="pressable min-h-9 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={!selectedFile || busy}
                className="pressable min-h-9 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                {busy ? 'Memproses...' : 'Transkripsi & Simpan Teks'}
              </button>
            </div>
          </form>
        </div>

        {/* URL Tab */}
        <div role="tabpanel" hidden={activeTab !== 'url'}>
          <form onSubmit={handleUrlSubmit} className="mt-4 space-y-4">
            <div>
              <label htmlFor={urlInputId} className="block text-xs font-semibold text-foreground">
                URL Halaman Web / Artikel
              </label>
              <input
                id={urlInputId}
                name="url"
                type="url"
                required
                disabled={busy}
                value={urlValue}
                onChange={(e) => setUrlValue(e.target.value)}
                placeholder="https://contoh-kampus.ac.id/materi-kuliah"
                className="mt-1.5 w-full rounded-xl border border-border bg-background px-3.5 py-2 text-sm text-foreground"
              />
            </div>

            <div>
              <label htmlFor={urlTitleId} className="block text-xs font-semibold text-foreground">
                Judul Sumber (opsional)
              </label>
              <input
                id={urlTitleId}
                name="title"
                type="text"
                maxLength={120}
                disabled={busy}
                value={urlTitle}
                onChange={(e) => setUrlTitle(e.target.value)}
                placeholder="Mis. Ringkasan Algoritma Dijkstra"
                className="mt-1.5 w-full rounded-xl border border-border bg-background px-3.5 py-2 text-sm text-foreground"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                disabled={busy}
                className="pressable min-h-9 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={!urlValue.trim() || busy}
                className="pressable min-h-9 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                {busy ? 'Mengambil Teks...' : 'Ambil Teks URL'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </dialog>
  );
}
