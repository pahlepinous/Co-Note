'use client';

import { useCallback } from 'react';
import { BillingView } from '@/components/billing/BillingView';
import { useAuth } from '@/hooks/use-auth';

export default function BillingPage() {
  const { user } = useAuth();

  const getIdToken = useCallback(async () => {
    if (!user) {
      throw new Error('Sesi login belum tersedia.');
    }
    return user.getIdToken();
  }, [user]);

  if (!user) {
    return null;
  }

  return <BillingView getIdToken={getIdToken} />;
}
