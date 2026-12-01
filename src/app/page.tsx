'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { LandingView } from '@/components/landing/LandingView';
import { useAuth } from '@/hooks/use-auth';

export default function HomePage() {
  const router = useRouter();
  const { user, loading } = useAuth();

  useEffect(() => {
    if (!loading && user) {
      router.replace('/notebooks');
    }
  }, [loading, user, router]);

  if (loading || user) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background text-foreground">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <div className="h-9 w-9 rounded-lg bg-primary text-primary-foreground font-bold flex items-center justify-center text-sm">
            C
          </div>
          <p className="text-sm font-medium">
            {user ? 'Mengalihkan ke Notebooks...' : 'Memuat ruang belajar...'}
          </p>
        </div>
      </main>
    );
  }

  return <LandingView />;
}
