'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/use-auth';
import { useFriends } from '@/hooks/use-friends';
import { bindUserPresence } from '@/lib/firebase/presence';
import type { SubscriptionTier } from '@/types';

interface AppLayoutProps {
  children: ReactNode;
}

interface PointsHeaderState {
  totalPoints: number | null;
  tier: SubscriptionTier | null;
  loading: boolean;
}

const NAV_LINKS = [
  { href: '/notebooks', label: 'Notebooks' },
  { href: '/friends', label: 'Teman' },
  { href: '/profile', label: 'Profil' },
] as const;

export default function AppLayout({ children }: AppLayoutProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, loading, signOut } = useAuth();
  const { pendingRequests } = useFriends(user?.uid);

  const [signingOut, setSigningOut] = useState(false);
  const [isWide, setIsWide] = useState(true);
  const [pointsState, setPointsState] = useState<PointsHeaderState>({
    totalPoints: null,
    tier: null,
    loading: true,
  });

  const headerRef = useRef<HTMLElement>(null);
  const headerInnerRef = useRef<HTMLDivElement>(null);
  const menuListRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  useEffect(() => {
    if (!user?.uid) return;
    return bindUserPresence(user.uid);
  }, [user?.uid]);

  const fetchPoints = useCallback(
    async (signal?: AbortSignal) => {
      if (!user) return;
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/points', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
          signal,
        });
        if (!res.ok) {
          setPointsState((prev) => ({ ...prev, loading: false }));
          return;
        }
        const data = (await res.json()) as {
          balance?: { totalPoints?: number; subscriptionTier?: SubscriptionTier };
        };
        const total = data.balance?.totalPoints;
        const tier = data.balance?.subscriptionTier ?? null;
        setPointsState({
          totalPoints: typeof total === 'number' ? total : null,
          tier,
          loading: false,
        });
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setPointsState((prev) => ({ ...prev, loading: false }));
        }
      }
    },
    [user],
  );

  useEffect(() => {
    if (!user?.uid) return;
    const controller = new AbortController();
    void fetchPoints(controller.signal);

    const handlePointsUpdated = () => {
      void fetchPoints();
    };
    window.addEventListener('conote:points-updated', handlePointsUpdated);

    return () => {
      controller.abort();
      window.removeEventListener('conote:points-updated', handlePointsUpdated);
    };
  }, [user?.uid, pathname, fetchPoints]);

  useEffect(() => {
    const header = headerRef.current;
    const inner = headerInnerRef.current;
    const list = menuListRef.current;
    if (!header || !inner || !list) return;

    const measureLayout = () => {
      const wasOpen =
        typeof list.matches === 'function' &&
        (list.matches(':popover-open') || list.classList.contains(':popover-open'));

      header.classList.add('is-measuring', 'is-wide');
      list.removeAttribute('popover');

      const fitsInline = inner.scrollWidth <= inner.clientWidth;

      if (!fitsInline) {
        header.classList.remove('is-wide');
        list.setAttribute('popover', 'auto');
        if (wasOpen && typeof list.showPopover === 'function') {
          try {
            list.showPopover();
          } catch {
            // Ignore if already open or top-layer unavailable
          }
        }
      }

      setIsWide(fitsInline);
      requestAnimationFrame(() => {
        header.classList.remove('is-measuring');
      });
    };

    measureLayout();
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      measureLayout();
    });
    observer.observe(header);
    observer.observe(list);

    return () => {
      observer.disconnect();
    };
  }, [user?.uid]);

  function closeNarrowPopover() {
    const list = menuListRef.current;
    if (
      list &&
      !isWide &&
      typeof list.hidePopover === 'function' &&
      list.matches(':popover-open')
    ) {
      list.hidePopover();
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
      router.replace('/login');
    } catch (err) {
      console.error('Sign out failed:', err);
    } finally {
      setSigningOut(false);
    }
  }

  if (loading || !user) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <div className="h-14 border-b border-border bg-card px-4 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="h-7 w-24 rounded-lg bg-muted animate-pulse" />
            <div className="hidden sm:flex items-center gap-2">
              <div className="h-7 w-20 rounded-lg bg-muted animate-pulse" />
              <div className="h-7 w-16 rounded-lg bg-muted animate-pulse" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-8 w-24 rounded-full bg-muted animate-pulse" />
            <div className="h-8 w-16 rounded-lg bg-muted animate-pulse" />
          </div>
        </div>
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="flex flex-col items-center gap-3 text-muted-foreground">
            <div className="h-9 w-9 rounded-lg bg-primary text-primary-foreground font-bold flex items-center justify-center text-sm">
              C
            </div>
            <p className="text-sm font-medium">Memeriksa sesi...</p>
          </div>
        </div>
      </div>
    );
  }

  const displayName =
    user.displayName || user.email?.split('@')[0] || 'Pengguna';
  const pointsLabel =
    pointsState.totalPoints !== null
      ? `${pointsState.totalPoints} poin`
      : 'Poin';

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <a href="#main-content" className="skip-link visually-hidden">
        Lewati ke konten utama
      </a>

      <header
        ref={headerRef}
        className={`app-header ${isWide ? 'is-wide' : ''}`}
      >
        <div ref={headerInnerRef} className="app-header-inner">
          <div className="flex items-center gap-4 min-w-0">
            <Link
              href="/notebooks"
              className="flex items-center gap-2 shrink-0 font-bold text-foreground tracking-tight"
            >
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground">
                C
              </span>
              <span>CoNote</span>
            </Link>

            <nav aria-label="Utama" className="flex items-center">
              <button
                type="button"
                className="app-menu-button pressable inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-sm font-medium text-foreground hover:bg-muted"
                popoverTarget="app-nav-menu"
                popoverTargetAction="toggle"
                aria-controls="app-nav-menu"
              >
                <svg
                  aria-hidden="true"
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="4" y1="7" x2="20" y2="7" />
                  <line x1="4" y1="12" x2="20" y2="12" />
                  <line x1="4" y1="17" x2="20" y2="17" />
                </svg>
                <span>Menu</span>
              </button>

              <ul id="app-nav-menu" ref={menuListRef} className="app-nav-list">
                {NAV_LINKS.map((item) => {
                  const active =
                    pathname === item.href ||
                    pathname.startsWith(`${item.href}/`);
                  const showBadge =
                    item.href === '/friends' && pendingRequests.length > 0;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={closeNarrowPopover}
                        aria-current={active ? 'page' : undefined}
                        className="app-nav-link"
                      >
                        <span>{item.label}</span>
                        {showBadge && (
                          <span
                            aria-label={`${pendingRequests.length} permintaan pertemanan`}
                            className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-semibold leading-none text-primary-foreground font-mono tabular-nums"
                          >
                            {pendingRequests.length}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <Link
              href="/billing"
              aria-current={pathname.startsWith('/billing') ? 'page' : undefined}
              aria-label={`Saldo poin saat ini: ${pointsLabel}. Buka halaman poin dan paket`}
              className="pressable inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border bg-muted/70 px-3 py-1 text-xs font-semibold text-foreground hover:bg-muted aria-[current=page]:border-primary aria-[current=page]:bg-primary/10 aria-[current=page]:text-primary"
            >
              <svg
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 text-primary"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
              </svg>
              {pointsState.loading ? (
                <span className="inline-block h-3.5 w-12 rounded bg-border animate-pulse" />
              ) : (
                <span className="font-mono tabular-nums">{pointsLabel}</span>
              )}
              {pointsState.tier === 'pro' && (
                <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-foreground">
                  Pro
                </span>
              )}
            </Link>

            <span
              className="hidden md:inline-block max-w-[140px] truncate text-sm text-muted-foreground"
              title={displayName}
            >
              {displayName}
            </span>

            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="pressable inline-flex min-h-9 items-center rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-60"
            >
              {signingOut ? 'Keluar...' : 'Keluar'}
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="flex-1 min-w-0">
        {children}
      </main>
    </div>
  );
}
