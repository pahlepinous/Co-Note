'use client';

import { usePresence } from '@/hooks/use-presence';

export interface StatusBadgeProps {
  uid: string;
  showLabel?: boolean;
  className?: string;
}

export function StatusBadge({
  uid,
  showLabel = false,
  className = '',
}: StatusBadgeProps) {
  const { online } = usePresence(uid);
  const label = online ? 'Online' : 'Offline';

  return (
    <span className={`inline-flex items-center gap-1.5 shrink-0 ${className}`.trim()}>
      <span
        aria-hidden="true"
        className={`h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-white ${
          online ? 'bg-emerald-600' : 'bg-slate-400'
        }`}
      />
      <span className={showLabel ? 'text-xs font-medium text-muted-foreground' : 'visually-hidden'}>
        {label}
      </span>
    </span>
  );
}
