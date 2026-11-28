'use client';

import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  COVER_PRESETS,
  CoverPickerModal,
  getPresetGradient,
} from '@/components/notebooks/CoverPickerModal';
import { useAuth } from '@/hooks/use-auth';
import { useNotebooks } from '@/hooks/use-notebooks';
import { createNotebook } from '@/lib/firebase/notebooks';
import type { Notebook, NotebookCoverPreset } from '@/types';

type OwnershipFilter = 'all' | 'owned' | 'shared';

function formatUpdatedAt(
  ts: { toDate?: () => Date } | null | undefined,
): string {
  if (!ts || typeof ts.toDate !== 'function') return 'Baru saja';
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(ts.toDate());
}

export default function NotebooksPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { notebooks, loading, error } = useNotebooks(user?.uid);

  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [preset, setPreset] = useState<NotebookCoverPreset>('cobalt');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<OwnershipFilter>('all');
  const [editingNotebook, setEditingNotebook] = useState<Notebook | null>(null);

  const filteredNotebooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notebooks.filter((nb) => {
      if (filter === 'owned' && nb.ownerId !== user?.uid) return false;
      if (filter === 'shared' && nb.ownerId === user?.uid) return false;
      if (!q) return true;
      return (
        nb.title.toLowerCase().includes(q) ||
        nb.description.toLowerCase().includes(q)
      );
    });
  }, [notebooks, filter, searchQuery, user?.uid]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError('Judul notebook wajib diisi.');
      return;
    }

    setCreating(true);
    setFormError(null);

    try {
      const displayName =
        user.displayName || user.email?.split('@')[0] || 'Pengguna';
      const id = await createNotebook(
        {
          uid: user.uid,
          displayName,
          avatarUrl: user.photoURL ?? null,
        },
        trimmedTitle,
        description,
        { coverType: 'preset', coverValue: preset },
      );
      setTitle('');
      setDescription('');
      setPreset('cobalt');
      setShowForm(false);
      router.push(`/notebooks/${id}`);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal membuat notebook.',
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Notebooks
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Kelola materi kuliah, sampul notebook, dan diskusi kolaboratif tim Anda.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowForm((prev) => !prev);
            setFormError(null);
          }}
          aria-expanded={showForm}
          className="pressable inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary/90"
        >
          <span aria-hidden="true">+</span>
          <span>Buat Notebook</span>
        </button>
      </div>

      {/* Create Notebook Form */}
      {showForm && (
        <form
          onSubmit={handleCreate}
          className="mt-6 rounded-2xl border border-border bg-card p-5 shadow-xs"
        >
          <h2 className="text-base font-bold text-foreground">Notebook Baru</h2>
          {formError && (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-xs font-medium text-error"
            >
              {formError}
            </div>
          )}

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor="notebook-title"
                className="block text-xs font-semibold text-foreground"
              >
                Judul Notebook
              </label>
              <input
                id="notebook-title"
                name="title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Mis. Algoritma & Struktur Data"
                maxLength={100}
                required
                className="mt-1.5 w-full rounded-xl border border-border bg-background px-3.5 py-2 text-sm text-foreground"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="notebook-desc"
                className="block text-xs font-semibold text-foreground"
              >
                Deskripsi (opsional)
              </label>
              <input
                id="notebook-desc"
                name="description"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Catatan kuliah, ringkasan, dan latihan soal"
                maxLength={200}
                className="mt-1.5 w-full rounded-xl border border-border bg-background px-3.5 py-2 text-sm text-foreground"
              />
            </div>
          </div>

          <fieldset className="mt-4">
            <legend className="text-xs font-semibold text-foreground">
              Pilih Sampul Awal
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {COVER_PRESETS.map((item) => {
                const selected = preset === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setPreset(item.id)}
                    aria-pressed={selected}
                    className={`pressable inline-flex min-h-9 items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                      selected
                        ? 'border-primary bg-primary/10 text-primary font-semibold'
                        : 'border-border bg-background text-foreground hover:bg-muted'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-3 w-3 rounded-full"
                      style={{ backgroundColor: item.swatch }}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setFormError(null);
              }}
              className="pressable min-h-9 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={creating}
              className="pressable min-h-9 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {creating ? 'Membuat...' : 'Simpan & Buka'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Ownership Filters */}
      {!loading && notebooks.length > 0 && (
        <search className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 sm:max-w-xs">
            <label htmlFor="notebook-search" className="visually-hidden">
              Cari notebook
            </label>
            <input
              id="notebook-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari judul atau deskripsi..."
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="w-full rounded-xl border border-border bg-card px-3.5 py-2 text-sm text-foreground"
            />
          </div>

          <div
            role="group"
            aria-label="Filter kepemilikan notebook"
            className="flex items-center gap-1.5"
          >
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'owned', label: 'Milik Saya' },
                { id: 'shared', label: 'Kolaborasi' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={filter === opt.id}
                onClick={() => setFilter(opt.id)}
                className={`pressable min-h-9 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                  filter === opt.id
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </search>
      )}

      {error && (
        <div
          role="alert"
          className="mt-6 rounded-2xl border border-error/30 bg-error/10 px-4 py-3 text-sm font-medium text-error"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((item) => (
            <div
              key={item}
              className="overflow-hidden rounded-2xl border border-border bg-card"
            >
              <div className="h-24 bg-muted animate-pulse" />
              <div className="space-y-2.5 p-5">
                <div className="h-4 w-2/3 rounded bg-muted animate-pulse" />
                <div className="h-3 w-full rounded bg-muted animate-pulse" />
                <div className="h-3 w-1/2 rounded bg-muted animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      ) : notebooks.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center">
          <p className="text-base font-semibold text-foreground">
            Belum ada notebook
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Buat notebook pertama Anda untuk mengunggah materi atau tunggu undangan kolaborasi teman.
          </p>
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="pressable mt-5 inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <span aria-hidden="true">+</span>
            <span>Buat Notebook Pertama</span>
          </button>
        </div>
      ) : filteredNotebooks.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center">
          <p className="text-base font-semibold text-foreground">
            Tidak ada notebook yang cocok
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Coba kata kunci pencarian lain atau tampilkan semua notebook.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setFilter('all');
            }}
            className="pressable mt-4 inline-flex min-h-9 items-center rounded-xl border border-border bg-background px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
          >
            Reset Filter
          </button>
        </div>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredNotebooks.map((nb) => {
            const isOwner = nb.ownerId === user?.uid;
            const hasImageCover =
              nb.coverType === 'image' && Boolean(nb.coverValue);
            return (
              <article
                key={nb.id}
                className="card-interactive group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card hover:border-primary/40 hover:shadow-sm"
              >
                <div
                  className="relative h-24 shrink-0 overflow-hidden bg-muted"
                  style={
                    hasImageCover
                      ? undefined
                      : { background: getPresetGradient(nb.coverValue) }
                  }
                >
                  {hasImageCover && (
                    <img
                      src={nb.coverValue}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setEditingNotebook(nb)}
                    aria-label={`Kelola sampul dan judul ${nb.title}`}
                    className="pressable absolute top-2.5 right-2.5 rounded-lg border border-white/30 bg-black/45 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-xs hover:bg-black/65"
                  >
                    Kelola
                  </button>
                </div>

                <Link
                  href={`/notebooks/${nb.id}`}
                  className="flex flex-1 min-w-0 flex-col justify-between p-5"
                >
                  <div className="min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <h2
                        className="min-w-0 truncate text-base font-bold text-foreground group-hover:text-primary"
                        title={nb.title}
                      >
                        {nb.title}
                      </h2>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          isOwner
                            ? 'bg-primary/10 text-primary'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {isOwner ? 'Pemilik' : 'Kolaborator'}
                      </span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 wrap-anywhere text-xs text-muted-foreground">
                      {nb.description || 'Tidak ada deskripsi.'}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
                    <span className="font-mono tabular-nums">
                      {nb.memberIds.length} anggota
                    </span>
                    <span className="tabular-nums">
                      {formatUpdatedAt(nb.updatedAt)}
                    </span>
                  </div>
                </Link>
              </article>
            );
          })}
        </div>
      )}

      {user && (
        <CoverPickerModal
          notebook={editingNotebook}
          uid={user.uid}
          onClose={() => setEditingNotebook(null)}
        />
      )}
    </div>
  );
}
