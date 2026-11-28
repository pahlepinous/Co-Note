'use client';

export interface StudioPlaceholderProps {
  collapsed: boolean;
  onToggle: () => void;
}

export function StudioPlaceholder({
  collapsed,
  onToggle,
}: StudioPlaceholderProps) {
  return (
    <aside
      aria-label="Panel Studio"
      className={`flex h-full min-h-0 flex-col border-b lg:border-b-0 lg:border-r border-border bg-sidebar transition-[width] duration-[160ms] ease-[var(--ease-out)] ${
        collapsed ? 'lg:w-12' : 'lg:w-[290px]'
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-3">
        {!collapsed && (
          <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Studio
          </h2>
        )}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Buka panel Studio' : 'Ciutkan panel Studio'}
          className="pressable inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-card text-xs font-bold text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          {collapsed ? '»' : '«'}
        </button>
      </div>

      {!collapsed && (
        <div className="flex-1 overflow-y-auto p-4">
          <div className="rounded-2xl border border-dashed border-border bg-background p-5 text-center">
            <p className="text-sm font-semibold text-foreground">
              Output belajar akan dikelola di sini
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              Catatan kolaboratif dan ringkasan terstruktur sedang disiapkan untuk versi berikutnya.
            </p>
          </div>
        </div>
      )}
    </aside>
  );
}
