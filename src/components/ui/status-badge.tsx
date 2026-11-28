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
        role="status"
        aria-label={label}
        className={`h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-white ${
          online ? 'bg-emerald-500' : 'bg-slate-400'
        }`}
      />
      {showLabel ? (
        <span className="text-xs font-medium text-slate-600">{label}</span>
      ) : null}
    </span>
  );
}
