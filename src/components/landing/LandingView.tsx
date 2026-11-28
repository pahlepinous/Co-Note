'use client';

import { useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import {
  FREE_DAILY_POINTS,
  MAX_FREE_AUDIO_VIDEO_SECONDS,
  POINT_PACKAGES,
  PRO_DAILY_POINTS,
  formatIdr,
} from '@/lib/points';

type PreviewTab = 'ai' | 'group';

interface PreviewSource {
  id: string;
  title: string;
  type: 'PDF' | 'MP3' | 'URL';
  colorVar: '--error' | '--warning' | '--link';
  meta: string;
}

const PREVIEW_SOURCES: readonly PreviewSource[] = [
  {
    id: 'src-1',
    title: 'Modul-04-Metabolisme-Sel.pdf',
    type: 'PDF',
    colorVar: '--error',
    meta: 'Teks diekstrak · 18 hlm',
  },
  {
    id: 'src-2',
    title: 'Rekaman-Kuliah-Biokimia-W4.mp3',
    type: 'MP3',
    colorVar: '--warning',
    meta: 'Transkrip 38 mnt · file asli dihapus',
  },
  {
    id: 'src-3',
    title: 'ringkasan-siklus-krebs.edu/catatan',
    type: 'URL',
    colorVar: '--link',
    meta: 'Artikel terindeks · Siap',
  },
];

const WORKFLOW_STEPS = [
  {
    num: '01',
    title: 'Unggah Materi hingga 50 MB',
    body: 'Masukkan PDF, DOCX, TXT, rekaman audio/video kelas, atau tautan web ke dalam notebook mata kuliah Anda.',
  },
  {
    num: '02',
    title: 'Transkripsi Teks & Hapus Otomatis',
    body: 'Begitu teks selesai diekstrak ke catatan notebook, file mentah langsung dihapus dari penyimpanan secara otomatis.',
  },
  {
    num: '03',
    title: 'Tanya AI & Belajar Bareng',
    body: 'Undang teman ke notebook, tanyakan konsep ke AI berdasarkan sumber terpilih dengan sitasi nomor sumber yang jelas.',
  },
] as const;

const PACKAGE_ORDER = ['pro_monthly', 'topup_100', 'topup_500'] as const;

function MockComposer({ placeholder }: { placeholder: string }) {
  return (
    <div
      aria-hidden="true"
      className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2"
    >
      <span className="flex-1 truncate text-xs text-muted-foreground">
        {placeholder}
      </span>
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <svg
          className="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <line x1="5" y1="12" x2="19" y2="12" />
          <polyline points="12 5 19 12 12 19" />
        </svg>
      </span>
    </div>
  );
}

export function LandingView() {
  const [activeTab, setActiveTab] = useState<PreviewTab>('ai');
  const [studioOpen, setStudioOpen] = useState(true);
  const [highlightedSourceId, setHighlightedSourceId] = useState<string>('src-1');

  const aiTabRef = useRef<HTMLButtonElement>(null);
  const groupTabRef = useRef<HTMLButtonElement>(null);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowLeft' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    const nextTab: PreviewTab =
      event.key === 'Home'
        ? 'ai'
        : event.key === 'End'
          ? 'group'
          : activeTab === 'ai'
            ? 'group'
            : 'ai';
    setActiveTab(nextTab);
    if (nextTab === 'ai') {
      aiTabRef.current?.focus();
    } else {
      groupTabRef.current?.focus();
    }
  }

  const maxFreeMinutes = Math.floor(MAX_FREE_AUDIO_VIDEO_SECONDS / 60);

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <a href="#main-content" className="skip-link visually-hidden">
        Lewati ke konten utama
      </a>

      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-2 shrink-0 font-bold text-foreground tracking-tight">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground">
              C
            </span>
            <span>CoNote</span>
          </Link>
          <nav aria-label="Utama" className="flex items-center gap-2.5 shrink-0">
            <Link
              href="/login"
              className="pressable inline-flex min-h-9 items-center rounded-lg border border-border bg-card px-3.5 py-1.5 text-sm font-semibold text-foreground hover:bg-muted"
            >
              Masuk
            </Link>
            <Link
              href="/register"
              className="pressable inline-flex min-h-9 items-center rounded-lg bg-primary px-4 py-1.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Mulai Gratis
            </Link>
          </nav>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="flex-1">
        <section className="mx-auto max-w-6xl px-4 pt-12 pb-10 sm:px-6 sm:pt-16 sm:pb-12">
          <div className="max-w-3xl">
            <p className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs font-semibold text-muted-foreground">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-success" />
              <span>Ruang Belajar Kolaboratif Berbasis Sitasi</span>
            </p>
            <h1 className="mt-4 text-[clamp(2rem,1.5rem+2.2vw,3.25rem)] font-bold leading-[1.14] tracking-tight text-foreground text-balance">
              Pahami materi kuliah lebih cepat, diskusi bareng teman dalam satu notebook.
            </h1>
            <p className="mt-4 max-w-[60ch] text-base leading-[1.6] text-muted-foreground text-pretty sm:text-lg">
              Unggah PDF, rekaman kelas, atau tautan artikel hingga 50 MB. Sistem mengekstrak teks saja lalu langsung menghapus file asli agar penyimpanan tetap ringan, siap dipakai tanya jawab AI dengan sitasi jelas dan chat tim.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                href="/register"
                className="pressable inline-flex min-h-11 items-center rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
              >
                Buat Akun Gratis ({FREE_DAILY_POINTS} Poin/Hari)
              </Link>
              <Link
                href="/login"
                className="pressable inline-flex min-h-11 items-center rounded-xl border border-border bg-card px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Sudah Punya Akun? Masuk
              </Link>
            </div>
          </div>

          <div className="mt-10 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/50 px-4 py-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-primary" />
                <span className="truncate text-xs font-semibold text-foreground">
                  Preview Workspace: Biokimia Dasar — Pekan 4
                </span>
              </div>
              <span className="text-xs text-muted-foreground font-mono tabular-nums">
                3 sumber siap · 2 anggota online
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[auto_1fr_300px] min-h-[340px]">
              <aside
                aria-label="Preview panel studio"
                className={`border-b lg:border-b-0 lg:border-r border-border bg-sidebar transition-[width] duration-[160ms] ease-[var(--ease-out)] ${
                  studioOpen ? 'lg:w-[220px]' : 'lg:w-12'
                }`}
              >
                <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
                  {studioOpen && (
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Studio
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setStudioOpen((prev) => !prev)}
                    aria-expanded={studioOpen}
                    aria-label={studioOpen ? 'Ciutkan panel Studio' : 'Buka panel Studio'}
                    className="pressable inline-flex min-h-7 min-w-7 items-center justify-center rounded-md border border-border bg-card px-1.5 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {studioOpen ? '«' : '»'}
                  </button>
                </div>

                {studioOpen && (
                  <div className="p-4">
                    <div className="rounded-xl border border-dashed border-border bg-background p-4 text-center">
                      <p className="text-xs font-medium text-muted-foreground leading-relaxed">
                        Output belajar akan dikelola di sini
                      </p>
                      <p className="mt-1.5 text-[11px] text-muted-foreground/80">
                        Klik tombol &laquo; untuk merapikan ruang chat.
                      </p>
                    </div>
                  </div>
                )}
              </aside>

              <section
                aria-label="Preview ruang diskusi"
                className="flex flex-col min-w-0 border-b lg:border-b-0 lg:border-r border-border bg-background/40"
              >
                <div className="flex items-center justify-between gap-3 border-b border-border bg-card px-4 py-2">
                  <div
                    role="tablist"
                    aria-label="Mode diskusi workspace"
                    className="inline-flex rounded-lg border border-border bg-muted p-0.5"
                  >
                    {(
                      [
                        { id: 'ai', domId: 'preview-tab-ai', label: 'Tanya AI', ref: aiTabRef },
                        { id: 'group', domId: 'preview-tab-group', label: 'Chat Anggota', ref: groupTabRef },
                      ] as const
                    ).map((tab) => {
                      const selected = activeTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          ref={tab.ref}
                          id={tab.domId}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          tabIndex={selected ? 0 : -1}
                          onClick={() => setActiveTab(tab.id)}
                          onKeyDown={handleTabKeyDown}
                          className={`pressable relative rounded-md px-3 py-1 text-xs font-semibold border-b-2 transition-colors duration-[160ms] ${
                            selected
                              ? 'bg-card text-primary border-primary shadow-xs'
                              : 'text-muted-foreground hover:text-foreground border-transparent'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[11px] text-muted-foreground">Klik angka sitasi untuk cek sumber</span>
                </div>

                <div role="tabpanel" aria-labelledby="preview-tab-ai" hidden={activeTab !== 'ai'} className="flex-1">
                  <div className="flex h-full flex-col justify-between gap-4 p-4">
                    <div className="space-y-3">
                      <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-primary px-3.5 py-2.5 text-sm text-primary-foreground">
                        Kenapa langkah fosforilasi glukosa penting di tahap awal glikolisis?
                      </div>

                      <div className="max-w-[92%] rounded-2xl rounded-tl-sm border border-border bg-card p-3.5 text-sm leading-relaxed text-foreground">
                        <p className="text-pretty">
                          Fosforilasi glukosa menjadi glukosa-6-fosfat menjebak glukosa di dalam sel karena gugus fosfat bermuatan negatif tidak bisa menembus membran sel{' '}
                          <button type="button" onClick={() => setHighlightedSourceId('src-1')} className="pressable inline-flex items-center rounded bg-primary/10 px-1.5 py-0.5 font-mono text-xs font-semibold text-primary hover:bg-primary/20">[1]</button>
                          , sekaligus menurunkan energi aktivasi reaksi berikutnya{' '}
                          <button type="button" onClick={() => setHighlightedSourceId('src-2')} className="pressable inline-flex items-center rounded bg-primary/10 px-1.5 py-0.5 font-mono text-xs font-semibold text-primary hover:bg-primary/20">[2]</button>
                          .
                        </p>
                        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border pt-2 text-[11px] text-muted-foreground font-mono tabular-nums">
                          <span>1 poin terpakai</span>
                          <span aria-hidden="true">·</span>
                          <span>Pertanyaan sama berikutnya: 0 poin (tersimpan)</span>
                        </div>
                      </div>
                    </div>

                    <MockComposer placeholder="Ajukan pertanyaan berdasarkan sumber tercentang..." />
                  </div>
                </div>

                <div role="tabpanel" aria-labelledby="preview-tab-group" hidden={activeTab !== 'group'} className="flex-1">
                  <div className="flex h-full flex-col justify-between gap-4 p-4">
                    <div className="space-y-3">
                      <div className="max-w-[85%] rounded-2xl border border-border bg-card p-3 text-sm">
                        <p className="text-xs font-semibold text-primary">Nadia Putri</p>
                        <p className="mt-1 text-foreground">
                          Aku baru unggah rekaman kuliah minggu 4, bagian menit 18–25 jelas banget bahas enzim heksokinase.
                        </p>
                      </div>
                      <div className="ml-auto max-w-[85%] rounded-2xl bg-primary px-3.5 py-2.5 text-sm text-primary-foreground">
                        Mantap, aku cek ringkasannya di tab Tanya AI barusan juga nyambung sama modul PDF.
                      </div>
                    </div>

                    <MockComposer placeholder="Kirim pesan ke anggota notebook..." />
                  </div>
                </div>
              </section>

              <aside aria-label="Preview daftar sumber" className="bg-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Sumber (3)
                  </h2>
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Maks 50 MB/file
                  </span>
                </div>

                <ul className="mt-3 space-y-2.5">
                  {PREVIEW_SOURCES.map((source) => {
                    const isHighlighted = highlightedSourceId === source.id;
                    return (
                      <li key={source.id}>
                        <button
                          type="button"
                          onClick={() => setHighlightedSourceId(source.id)}
                          className={`pressable w-full rounded-xl border p-3 text-start transition-colors duration-[160ms] ${
                            isHighlighted
                              ? 'border-primary bg-primary/5'
                              : 'border-border bg-background/60 hover:bg-muted/70'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              style={{ ['--badge-color' as string]: `var(${source.colorVar})` }}
                              className="badge-tinted inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-bold font-mono"
                            >
                              {source.type}
                            </span>
                            <span
                              style={{ ['--badge-color' as string]: 'var(--success)' }}
                              className="badge-tinted inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                            >
                              Siap
                            </span>
                          </div>
                          <p className="mt-2 truncate text-xs font-semibold text-foreground" title={source.title}>
                            {source.title}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground wrap-anywhere">
                            {source.meta}
                          </p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </aside>
            </div>
          </div>
        </section>

        <section className="border-t border-border bg-card py-12">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="text-2xl font-bold tracking-tight text-foreground text-balance">
              Alur belajar ringkas tanpa file menumpuk
            </h2>
            <p className="mt-2 max-w-[60ch] text-sm text-muted-foreground leading-relaxed text-pretty">
              Setiap materi langsung diubah menjadi teks terindeks supaya diskusi cepat dan penyimpanan tetap hemat.
            </p>
            <div className="mt-7 grid grid-cols-1 gap-4 md:grid-cols-3">
              {WORKFLOW_STEPS.map((step) => (
                <article key={step.num} className="card-interactive rounded-2xl border border-border bg-background p-5">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 font-mono text-sm font-bold text-primary tabular-nums">
                    {step.num}
                  </span>
                  <h3 className="mt-3 text-base font-semibold text-foreground">{step.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <h2 className="text-2xl font-bold tracking-tight text-foreground text-balance">Kuota Poin Transparan</h2>
          <p className="mt-1.5 max-w-[60ch] text-sm text-muted-foreground leading-relaxed text-pretty">
            Mulai gratis setiap hari. Unggah PDF, DOCX, tautan, serta media hingga {maxFreeMinutes} menit gratis (0 poin), dan pertanyaan berulang yang sudah tersimpan tidak memotong poin.
          </p>

          <div className="mt-7 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <article className="card-interactive flex flex-col justify-between rounded-2xl border border-border bg-card p-5">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Paket Dasar</span>
                <h3 className="mt-1 text-lg font-bold text-foreground">Gratis Harian</h3>
                <p className="mt-2 font-mono text-2xl font-bold text-foreground tabular-nums">Rp 0</p>
                <p className="mt-2 text-sm text-muted-foreground">
                  <span className="font-mono font-semibold text-foreground tabular-nums">{FREE_DAILY_POINTS}</span> poin harian di-reset tiap 00:00 UTC.
                </p>
              </div>
              <Link href="/register" className="pressable mt-5 inline-flex min-h-10 items-center justify-center rounded-xl border border-border bg-background px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted">
                Mulai Gratis
              </Link>
            </article>

            {PACKAGE_ORDER.map((packageId) => {
              const pkg = POINT_PACKAGES[packageId];
              const isPro = pkg.kind === 'subscription';
              return (
                <article key={pkg.id} className={`card-interactive flex flex-col justify-between rounded-2xl border bg-card p-5 ${isPro ? 'border-primary shadow-xs' : 'border-border'}`}>
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{isPro ? 'Langganan Bulanan' : 'Top-Up Bonus'}</span>
                      {isPro && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">Populer</span>}
                    </div>
                    <h3 className="mt-1 text-lg font-bold text-foreground">{pkg.label}</h3>
                    <p className="mt-2 font-mono text-2xl font-bold text-foreground tabular-nums">{formatIdr(pkg.priceIdr)}</p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {isPro ? (
                        <>Kuota harian naik menjadi <span className="font-mono font-semibold text-foreground tabular-nums">{PRO_DAILY_POINTS}</span> poin/hari selama <span className="font-mono tabular-nums">{pkg.durationDays}</span> hari.</>
                      ) : (
                        <>Tambah <span className="font-mono font-semibold text-foreground tabular-nums">+{pkg.bonusPointsAdded}</span> poin bonus permanen (tidak hangus setiap hari).</>
                      )}
                    </p>
                  </div>
                  <Link href="/register" className={`pressable mt-5 inline-flex min-h-10 items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold ${isPro ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border border-border bg-background text-foreground hover:bg-muted'}`}>
                    {isPro ? 'Coba Paket Pro' : 'Pilih Paket'}
                  </Link>
                </article>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-card py-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 text-xs text-muted-foreground sm:px-6">
          <span>CoNote — Ruang Belajar Kolaboratif untuk Mahasiswa</span>
          <div className="flex items-center gap-4">
            <Link href="/login" className="hover:text-foreground">Masuk</Link>
            <Link href="/register" className="hover:text-foreground">Daftar</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
