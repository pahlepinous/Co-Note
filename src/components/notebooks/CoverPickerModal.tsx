'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { auth } from '@/lib/firebase/config';
import {
  deleteNotebook,
  renameNotebook,
  updateNotebookCover,
} from '@/lib/firebase/notebooks';
import { createBoundedSignal } from '@/lib/http-signal';
import {
  MAX_COVER_IMAGE_SIZE_BYTES,
  type Notebook,
  type NotebookCoverPreset,
  type NotebookCoverType,
} from '@/types';

const COVER_UPLOAD_TIMEOUT_MS = 30_000;

export interface CoverPresetMeta {
  id: NotebookCoverPreset;
  label: string;
  gradient: string;
  swatch: string;
}

export const COVER_PRESETS: readonly CoverPresetMeta[] = [
  {
    id: 'cobalt',
    label: 'Cobalt',
    gradient: 'linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%)',
    swatch: '#2563eb',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    gradient: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
    swatch: '#059669',
  },
  {
    id: 'amber',
    label: 'Amber',
    gradient: 'linear-gradient(135deg, #d97706 0%, #f59e0b 100%)',
    swatch: '#d97706',
  },
  {
    id: 'coral',
    label: 'Coral',
    gradient: 'linear-gradient(135deg, #e11d48 0%, #fb7185 100%)',
    swatch: '#e11d48',
  },
  {
    id: 'slate',
    label: 'Slate',
    gradient: 'linear-gradient(135deg, #334155 0%, #64748b 100%)',
    swatch: '#334155',
  },
];

export function getPresetGradient(preset: string | undefined): string {
  const found = COVER_PRESETS.find((item) => item.id === preset);
  return found ? found.gradient : COVER_PRESETS[0].gradient;
}

const MAX_RAW_INPUT_BYTES = 15 * 1024 * 1024;

function canvasToWebpBlob(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/webp', quality);
  });
}

async function compressImageToLosslessWebp(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File sampul harus berupa gambar (PNG, JPG, atau WebP).');
  }
  if (file.size > MAX_RAW_INPUT_BYTES) {
    throw new Error('Ukuran gambar sumber maksimal 15 MB sebelum kompresi.');
  }

  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser tidak mendukung pemrosesan gambar kanvas.');
    }
    ctx.drawImage(bitmap, 0, 0);

    // Quality 1.0 requests lossless WebP encoding in Chromium/modern browsers.
    const losslessBlob = await canvasToWebpBlob(canvas, 1.0);
    if (losslessBlob && losslessBlob.size <= MAX_COVER_IMAGE_SIZE_BYTES) {
      return losslessBlob;
    }

    // Fallback to high-fidelity WebP (0.92) only if lossless output still exceeds 2 MB.
    const compactBlob = await canvasToWebpBlob(canvas, 0.92);
    if (compactBlob && compactBlob.size <= MAX_COVER_IMAGE_SIZE_BYTES) {
      return compactBlob;
    }

    throw new Error(
      'Ukuran gambar setelah kompresi WebP masih melebihi batas 2 MB.',
    );
  } finally {
    bitmap.close();
  }
}

export interface CoverPickerModalProps {
  notebook: Notebook | null;
  uid: string;
  onClose: () => void;
}

export function CoverPickerModal({
  notebook,
  uid,
  onClose,
}: CoverPickerModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const titleInputId = useId();
  const descInputId = useId();
  const fileInputId = useId();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [coverType, setCoverType] = useState<NotebookCoverType>('preset');
  const [coverValue, setCoverValue] = useState<string>('cobalt');
  const [pendingWebp, setPendingWebp] = useState<{
    blob: Blob;
    previewUrl: string;
    sizeKb: number;
  } | null>(null);

  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saveAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      saveAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (pendingWebp?.previewUrl) {
        URL.revokeObjectURL(pendingWebp.previewUrl);
      }
    };
  }, [pendingWebp]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (notebook) {
      setTitle(notebook.title);
      setDescription(notebook.description ?? '');
      setCoverType(notebook.coverType ?? 'preset');
      setCoverValue(notebook.coverValue ?? 'cobalt');
      setPendingWebp(null);
      setConfirmingDelete(false);
      setError(null);

      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [notebook]);

  // Fallback click-outside light-dismiss when native closedby="any" is missing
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
      if (pressedOutside && isOutside(e) && !saving && !deleting) {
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
  }, [saving, deleting]);

  async function handleImageChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setCompressing(true);
    setError(null);
    try {
      const blob = await compressImageToLosslessWebp(file);
      const previewUrl = URL.createObjectURL(blob);
      setPendingWebp((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return {
          blob,
          previewUrl,
          sizeKb: Math.max(1, Math.round(blob.size / 1024)),
        };
      });
      setCoverType('image');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal memproses gambar sampul.',
      );
    } finally {
      setCompressing(false);
    }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!notebook || saving) return;

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Judul notebook wajib diisi.');
      return;
    }

    setSaving(true);
    setError(null);
    saveAbortRef.current?.abort();
    const controller = new AbortController();
    saveAbortRef.current = controller;
    try {
      const nextCoverType = coverType;
      let nextCoverValue = coverValue;

      if (coverType === 'image' && pendingWebp) {
        const token = await auth.currentUser?.getIdToken();
        if (!token) {
          throw new Error('Sesi login tidak aktif. Muat ulang halaman lalu coba lagi.');
        }
        const formData = new FormData();
        formData.append('kind', 'cover');
        formData.append('notebookId', notebook.id);
        formData.append('file', pendingWebp.blob, 'cover.webp');

        const { signal, cleanup } = createBoundedSignal(
          COVER_UPLOAD_TIMEOUT_MS,
          controller.signal,
        );
        try {
          const res = await fetch('/api/storage/upload', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: formData,
            signal,
          });
          const data = (await res.json().catch(() => ({}))) as {
            url?: string;
            error?: string;
          };
          if (!res.ok || !data.url) {
            throw new Error(data.error || 'Gagal mengunggah gambar sampul.');
          }
          nextCoverValue = data.url;
        } finally {
          cleanup();
        }
      }

      if (nextCoverType === 'image' && !nextCoverValue) {
        throw new Error('Pilih preset warna atau unggah gambar sampul.');
      }

      await Promise.all([
        renameNotebook(notebook.id, trimmedTitle, description),
        updateNotebookCover(notebook.id, {
          coverType: nextCoverType,
          coverValue: nextCoverValue,
        }),
      ]);
      onClose();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setError(
        err instanceof Error ? err.message : 'Gagal menyimpan perubahan notebook.',
      );
    } finally {
      if (saveAbortRef.current === controller) {
        saveAbortRef.current = null;
      }
      setSaving(false);
    }
  }

  function handleDialogClose() {
    saveAbortRef.current?.abort();
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    onClose();
  }

  function handleCancelOrCloseClick() {
    saveAbortRef.current?.abort();
    dialogRef.current?.close();
  }

  async function handleDelete() {
    if (!notebook) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteNotebook(notebook.id);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal menghapus notebook.',
      );
      setDeleting(false);
    }
  }

  const previewSrc =
    coverType === 'image'
      ? (pendingWebp?.previewUrl ??
        (coverValue.startsWith('http') || coverValue.startsWith('/api/storage/media')
          ? coverValue
          : null))
      : null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      closedby={deleting ? 'none' : 'any'}
      className="m-auto w-[min(92dvw,32rem)] rounded-2xl border border-border bg-card p-0 text-foreground shadow-xl"
    >
      {notebook && (
        <div className="p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <h2 id={titleId} className="text-lg font-bold text-foreground">
              Kelola Notebook & Sampul
            </h2>
            <button
              type="button"
              onClick={handleCancelOrCloseClick}
              disabled={deleting}
              aria-label="Tutup dialog"
              className="pressable inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-border bg-card text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              &times;
            </button>
          </div>

          {error && (
            <div role="alert" className="mt-4 rounded-xl border border-error/30 bg-error/10 px-3.5 py-2.5 text-xs font-medium text-error">
              {error}
            </div>
          )}

          <div
            className="mt-4 h-24 overflow-hidden rounded-xl border border-border"
            style={previewSrc ? undefined : { background: getPresetGradient(coverValue) }}
          >
            {previewSrc && (
              <img src={previewSrc} alt={`Preview sampul ${title || notebook.title}`} className="h-full w-full object-cover" />
            )}
          </div>

          <form onSubmit={handleSave} className="mt-4 space-y-4">
            <div>
              <label htmlFor={titleInputId} className="block text-xs font-semibold text-foreground">
                Judul Notebook
              </label>
              <input
                id={titleInputId}
                name="title"
                type="text"
                autoFocus
                required
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-border bg-background px-3.5 py-2 text-sm text-foreground"
              />
            </div>

            <div>
              <label htmlFor={descInputId} className="block text-xs font-semibold text-foreground">
                Deskripsi (opsional)
              </label>
              <input
                id={descInputId}
                name="description"
                type="text"
                maxLength={200}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-border bg-background px-3.5 py-2 text-sm text-foreground"
              />
            </div>

            <fieldset>
              <legend className="text-xs font-semibold text-foreground">Preset Warna Sampul</legend>
              <div className="mt-2 flex flex-wrap gap-2.5">
                {COVER_PRESETS.map((preset) => {
                  const selected = coverType === 'preset' && coverValue === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setCoverType('preset');
                        setCoverValue(preset.id);
                      }}
                      aria-pressed={selected}
                      className={`pressable inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                        selected
                          ? 'border-primary bg-primary/10 text-primary font-semibold'
                          : 'border-border bg-background text-foreground hover:bg-muted'
                      }`}
                    >
                      <span aria-hidden="true" className="h-3.5 w-3.5 rounded-full border border-black/10" style={{ backgroundColor: preset.swatch }} />
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div>
              <label htmlFor={fileInputId} className="block text-xs font-semibold text-foreground">
                Atau Unggah Gambar Sampul (auto WebP lossless, maks. 2 MB)
              </label>
              <input
                id={fileInputId}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleImageChange}
                disabled={compressing || saving}
                className="mt-1.5 block w-full text-xs text-muted-foreground file:mr-3 file:rounded-lg file:border file:border-border file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-foreground hover:file:bg-border/60"
              />
              {compressing && <p className="mt-1 text-[11px] text-primary">Mengompresi gambar ke WebP...</p>}
              {pendingWebp && (
                <p className="mt-1 text-[11px] font-mono tabular-nums text-success">
                  Siap diunggah ({pendingWebp.sizeKb} KB · WebP)
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleCancelOrCloseClick}
                disabled={deleting}
                className="pressable inline-flex min-h-11 items-center rounded-xl border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving || compressing || deleting}
                className="pressable inline-flex min-h-11 items-center rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
              >
                {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>

          {notebook.ownerId === uid && (
            <div className="mt-5 border-t border-border pt-4">
              {!confirmingDelete ? (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">Hapus permanen notebook beserta semua sumber dan diskusinya.</p>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={saving}
                    className="pressable inline-flex min-h-11 shrink-0 items-center rounded-lg border border-error/30 px-3.5 py-2 text-xs font-semibold text-error hover:bg-error/10 disabled:opacity-50"
                  >
                    Hapus Notebook
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error/30 bg-error/5 p-3">
                  <p className="text-xs font-semibold text-error">Yakin hapus &ldquo;{notebook.title}&rdquo;?</p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={deleting}
                      className="pressable inline-flex min-h-11 items-center rounded-lg bg-error px-3.5 py-2 text-xs font-semibold text-white hover:bg-error/90 disabled:opacity-60"
                    >
                      {deleting ? 'Menghapus...' : 'Ya, Hapus Permanen'}
                    </button>
                    <button
                      type="button"
                      autoFocus
                      onClick={() => setConfirmingDelete(false)}
                      disabled={deleting}
                      className="pressable inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}
