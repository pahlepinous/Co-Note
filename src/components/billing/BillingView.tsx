'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import {
  FREE_DAILY_POINTS,
  POINT_PACKAGES,
  PRO_DAILY_POINTS,
  formatIdr,
} from '@/lib/points';
import type {
  PointPackageId,
  PointTransactionType,
  SubscriptionTier,
} from '@/types';

interface PointBalanceSnapshot {
  subscriptionTier: SubscriptionTier;
  subscriptionExpiresAtMs: number | null;
  dailyPoints: number;
  dailyResetAtMs: number;
  bonusPoints: number;
  totalPoints: number;
}

interface PointTransactionDto {
  id: string;
  uid: string;
  type: PointTransactionType;
  amount: number;
  bucket: 'daily' | 'bonus' | 'mixed';
  description: string;
  notebookId?: string;
  createdAtMs: number;
}

export interface BillingViewProps {
  getIdToken: () => Promise<string>;
}

const PACKAGE_ORDER: readonly PointPackageId[] = [
  'pro_monthly',
  'topup_100',
  'topup_500',
];

const TYPE_META: Record<
  PointTransactionType,
  { label: string; colorVar: '--primary' | '--success' | '--warning' | '--link' }
> = {
  daily_reset: { label: 'Reset Harian', colorVar: '--link' },
  deduct: { label: 'Pemakaian', colorVar: '--warning' },
  topup: { label: 'Top-Up Bonus', colorVar: '--success' },
  subscription: { label: 'Paket Pro', colorVar: '--primary' },
};

const BUCKET_LABEL: Record<'daily' | 'bonus' | 'mixed', string> = {
  daily: 'Harian',
  bonus: 'Bonus',
  mixed: 'Harian + Bonus',
};

function formatDateTime(ms: number): string {
  if (!ms) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

export function BillingView({ getIdToken }: BillingViewProps) {
  const tableCaptionId = useId();
  const [balance, setBalance] = useState<PointBalanceSnapshot | null>(null);
  const [transactions, setTransactions] = useState<PointTransactionDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [purchasingId, setPurchasingId] = useState<PointPackageId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadPoints = useCallback(
    async (signal?: AbortSignal) => {
      setError(null);
      try {
        const token = await getIdToken();
        const res = await fetch('/api/points', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
          signal,
        });
        const data = (await res.json()) as {
          balance?: PointBalanceSnapshot;
          transactions?: PointTransactionDto[];
          error?: string;
        };
        if (!res.ok || !data.balance) {
          throw new Error(data.error ?? 'Gagal memuat data saldo poin.');
        }
        setBalance(data.balance);
        setTransactions(Array.isArray(data.transactions) ? data.transactions : []);
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setError(
            err instanceof Error ? err.message : 'Gagal memuat data saldo poin.',
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [getIdToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadPoints(controller.signal);
    return () => controller.abort();
  }, [loadPoints]);

  async function handlePurchase(packageId: PointPackageId) {
    setPurchasingId(packageId);
    setError(null);
    setNotice(null);

    try {
      const token = await getIdToken();
      const res = await fetch('/api/points/purchase', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ packageId }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        balance?: PointBalanceSnapshot;
        error?: string;
      };
      if (!res.ok || !data.balance) {
        throw new Error(data.error ?? 'Simulasi pembelian paket gagal.');
      }

      setBalance(data.balance);
      const pkg = POINT_PACKAGES[packageId];
      setNotice(
        `Simulasi demo berhasil: ${pkg.label} telah diaktifkan tanpa payment gateway.`,
      );
      window.dispatchEvent(new Event('conote:points-updated'));
      await loadPoints();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Simulasi pembelian paket gagal.',
      );
    } finally {
      setPurchasingId(null);
    }
  }

  const dailyQuota =
    balance?.subscriptionTier === 'pro' ? PRO_DAILY_POINTS : FREE_DAILY_POINTS;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Poin & Paket Belajar
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Kelola kuota harian, poin bonus permanen, dan paket CoNote Pro Anda.
          </p>
        </div>
        <span
          style={{ ['--badge-color' as string]: 'var(--link)' }}
          className="badge-tinted inline-flex items-center gap-1.5 rounded-full border border-link/20 px-3 py-1 text-xs font-semibold"
        >
          Mode Simulasi Demo — aktif instan tanpa payment gateway
        </span>
      </div>

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="mt-5 rounded-2xl border border-success/30 bg-success/10 px-4 py-3 text-sm font-medium text-success"
        >
          {notice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-error/30 bg-error/10 px-4 py-3 text-sm font-medium text-error"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadPoints();
            }}
            className="pressable rounded-lg border border-error/30 bg-card px-3 py-1.5 text-xs font-semibold text-error hover:bg-error/5"
          >
            Coba Lagi
          </button>
        </div>
      )}

      <section aria-label="Ringkasan saldo poin" className="mt-6">
        {loading ? (
          <div className="grid gap-4 md:grid-cols-3">
            {[1, 2, 3].map((item) => (
              <div
                key={item}
                className="h-32 rounded-2xl border border-border bg-card p-5"
              >
                <div className="h-3.5 w-28 rounded bg-muted animate-pulse" />
                <div className="mt-3 h-7 w-24 rounded bg-muted animate-pulse" />
                <div className="mt-3 h-3 w-40 rounded bg-muted animate-pulse" />
              </div>
            ))}
          </div>
        ) : balance ? (
          <div className="grid gap-4 md:grid-cols-3">
            <article className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Total Poin Aktif
                </span>
                <span
                  style={{
                    ['--badge-color' as string]:
                      balance.subscriptionTier === 'pro'
                        ? 'var(--primary)'
                        : 'var(--success)',
                  }}
                  className="badge-tinted rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase"
                >
                  {balance.subscriptionTier === 'pro' ? 'Paket Pro' : 'Gratis'}
                </span>
              </div>
              <p className="mt-2 font-mono text-3xl font-bold text-foreground tabular-nums">
                {balance.totalPoints}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Poin harian dipakai terlebih dahulu sebelum poin bonus.
              </p>
            </article>

            <article className="rounded-2xl border border-border bg-card p-5">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Kuota Harian
              </span>
              <p className="mt-2 font-mono text-3xl font-bold text-foreground tabular-nums">
                {balance.dailyPoints}
                <span className="text-base font-medium text-muted-foreground">
                  {' '}
                  / {dailyQuota}
                </span>
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Reset berikutnya: {formatDateTime(balance.dailyResetAtMs)}
              </p>
            </article>

            <article className="rounded-2xl border border-border bg-card p-5">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Poin Bonus Permanen
              </span>
              <p className="mt-2 font-mono text-3xl font-bold text-foreground tabular-nums">
                {balance.bonusPoints}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                {balance.subscriptionTier === 'pro' &&
                balance.subscriptionExpiresAtMs
                  ? `Pro aktif hingga ${formatDateTime(balance.subscriptionExpiresAtMs)}`
                  : 'Tidak pernah hangus saat reset harian.'}
              </p>
            </article>
          </div>
        ) : null}
      </section>

      <section aria-label="Pilihan paket top-up dan langganan" className="mt-8">
        <h2 className="text-lg font-bold text-foreground">
          Tambah Poin atau Upgrade ke Pro
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Klik tombol simulasi di bawah untuk langsung menguji penambahan kuota Pro atau saldo poin bonus.
        </p>

        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {PACKAGE_ORDER.map((packageId) => {
            const pkg = POINT_PACKAGES[packageId];
            const isPro = pkg.kind === 'subscription';
            const isBusy = purchasingId === packageId;

            return (
              <article
                key={pkg.id}
                className={`card-interactive flex flex-col justify-between rounded-2xl border bg-card p-5 ${
                  isPro ? 'border-primary shadow-xs' : 'border-border'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {isPro ? 'Langganan Bulanan' : 'Top-Up Bonus'}
                    </span>
                    {isPro && (
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                        Kuota 5x
                      </span>
                    )}
                  </div>

                  <h3 className="mt-1.5 text-lg font-bold text-foreground">
                    {pkg.label}
                  </h3>
                  <p className="mt-2 font-mono text-2xl font-bold text-foreground tabular-nums">
                    {formatIdr(pkg.priceIdr)}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {isPro ? (
                      <>
                        Kuota harian menjadi{' '}
                        <span className="font-mono font-semibold text-foreground tabular-nums">
                          {PRO_DAILY_POINTS}
                        </span>{' '}
                        poin/hari selama{' '}
                        <span className="font-mono tabular-nums">
                          {pkg.durationDays}
                        </span>{' '}
                        hari.
                      </>
                    ) : (
                      <>
                        Tambah{' '}
                        <span className="font-mono font-semibold text-foreground tabular-nums">
                          +{pkg.bonusPointsAdded}
                        </span>{' '}
                        poin bonus permanen ke akun Anda.
                      </>
                    )}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void handlePurchase(pkg.id)}
                  disabled={purchasingId !== null || loading}
                  className={`pressable mt-5 inline-flex min-h-10 items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-60 ${
                    isPro
                      ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                      : 'border border-border bg-background text-foreground hover:bg-muted'
                  }`}
                >
                  {isBusy
                    ? 'Memproses simulasi...'
                    : isPro
                      ? 'Simulasi Aktifkan Pro'
                      : `Simulasi Beli ${pkg.label}`}
                </button>
              </article>
            );
          })}
        </div>
      </section>

      <section aria-label="Riwayat transaksi poin" className="mt-10">
        <div
          tabIndex={0}
          role="region"
          aria-labelledby={tableCaptionId}
          className="overflow-auto max-h-[420px] rounded-2xl border border-border bg-card"
        >
          <table className="w-full border-separate border-spacing-0 text-start text-sm">
            <caption
              id={tableCaptionId}
              className="border-b border-border bg-card px-5 py-3.5 text-start text-base font-bold text-foreground"
            >
              Riwayat Transaksi Poin Terbaru
            </caption>
            <thead className="sticky top-0 z-[1] bg-muted/95 text-xs uppercase tracking-wide text-muted-foreground backdrop-blur-xs">
              <tr>
                <th scope="col" className="border-b border-border px-5 py-3 text-start font-semibold">
                  Aktivitas
                </th>
                <th scope="col" className="border-b border-border px-4 py-3 text-start font-semibold">
                  Tipe
                </th>
                <th scope="col" className="border-b border-border px-4 py-3 text-start font-semibold">
                  Kantong
                </th>
                <th scope="col" className="border-b border-border px-4 py-3 text-end font-semibold">
                  Poin
                </th>
                <th scope="col" className="border-b border-border px-5 py-3 text-end font-semibold">
                  Waktu
                </th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-6 text-center text-xs text-muted-foreground">
                    Memuat riwayat transaksi...
                  </td>
                </tr>
              ) : transactions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-sm text-muted-foreground">
                    Belum ada transaksi poin tercatat. Coba aktifkan paket simulasi atau mulai bertanya di notebook.
                  </td>
                </tr>
              ) : (
                transactions.map((tx) => {
                  const meta = TYPE_META[tx.type];
                  const isDebit = tx.type === 'deduct';
                  const signedAmount = isDebit
                    ? `-${Math.abs(tx.amount)}`
                    : `+${Math.abs(tx.amount)}`;

                  return (
                    <tr key={tx.id} className="hover:bg-muted/40">
                      <th
                        scope="row"
                        className="border-b border-border px-5 py-3 text-start font-medium text-foreground wrap-anywhere"
                      >
                        {tx.description}
                      </th>
                      <td className="border-b border-border px-4 py-3 whitespace-nowrap">
                        <span
                          style={{ ['--badge-color' as string]: `var(${meta.colorVar})` }}
                          className="badge-tinted inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                        >
                          {meta.label}
                        </span>
                      </td>
                      <td className="border-b border-border px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                        {BUCKET_LABEL[tx.bucket]}
                      </td>
                      <td
                        className={`border-b border-border px-4 py-3 text-end font-mono font-semibold tabular-nums whitespace-nowrap ${
                          isDebit ? 'text-error' : 'text-success'
                        }`}
                      >
                        {signedAmount}
                      </td>
                      <td className="border-b border-border px-5 py-3 text-end text-xs text-muted-foreground font-mono tabular-nums whitespace-nowrap">
                        {formatDateTime(tx.createdAtMs)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
