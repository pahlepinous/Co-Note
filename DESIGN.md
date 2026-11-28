# DESIGN.md — CoNote V1

Design system and UI rules locked for CoNote. Read this before building or modifying any UI component.

## 1. Surface Modes

- **Layer 1 (`/` Landing):** *Persuade* mode — clear value proposition, interactive 3-column workspace preview, transparent points/plans overview, and auth modal.
- **Layer 2 (`/notebooks` Homepage):** *Operate* mode — searchable, filterable notebook grid with customizable covers, create/edit/delete modals, and clear empty/no-results states.
- **Layer 3 (`/notebooks/[id]` Workspace):** *Operate* mode — 3-column adaptive layout:
  1. **Left — Collapsible Studio (`290px` expanded / `48px` collapsed rail):** Empty placeholder in V1 (*"Output belajar akan dikelola di sini"*), expandable/collapsible via `«` / `»`.
  2. **Center — Unified Chat (`flex-1`, `min-w-0`):** Segmented pill switcher for **`Tanya AI`** and **`Chat Anggota`**. Send buttons use an **arrow icon only** (`aria-label="Kirim"`). Never show AI model names (e.g. "Gemini") or upfront per-prompt point costs. Show `pointsUsed` only in the completed AI response footer (`1 poin terpakai`, `0 poin (tersimpan)`).
  3. **Right — Sources (`300px`):** List of `PDF`, `MP3`, `URL`, `DOCX`, `TEXT` sources with tinted type badges and status (`Siap`, `Memproses...`, `Gagal diakses`). Clicking a citation pill in `Tanya AI` scrolls to and highlights the corresponding source card.
- **Layer 4 (`/billing`, `/friends`, `/profile`, `/settings`):** *Operate* mode — daily/bonus points summary, top-up packs, Pro subscription, friend requests, profile & presence.

## 2. Color & Surfaces

- Use semantic CSS tokens (`--background`, `--card`, `--sidebar`, `--border`, `--foreground`, `--muted-foreground`, `--primary`, `--primary-foreground`, `--success`, `--warning`, `--error`, `--link`) for automatic light/dark contrast.
- Use `color-mix(in srgb, <token> 12%, transparent)` for tinted status/type badges (`PDF` → `--error`, `MP3` → `--warning`, `URL` → `--link`, `DOCX` → `--primary`, `Online/Live` → `--success`).
- **Notebook Cover Presets:** `cobalt` (`#2563eb` → `#0ea5e9`), `emerald` (`#059669` → `#10b981`), `amber` (`#d97706` → `#f59e0b`), `coral` (`#e11d48` → `#fb7185`), `slate` (`#334155` → `#64748b`), or uploaded image (`≤ 2MB`).
- **Anti-Slop Rule:** Never use generic purple-blue marketing gradients or nested card clutter.

## 3. Typography & Layout Safety (`break-ui`)

- **Numeric alignment:** Always apply `font-mono tabular-nums` to point balances, quotas, member counts, and source counters.
- **Overflow protection:** Apply `min-w-0` on flex/grid text columns, `shrink-0` on avatars/badges/buttons, and `overflow-wrap: anywhere` on long URLs/emails/filenames.
- **Truncation:** Use `truncate` or `line-clamp-2` on card titles with full value in `title` attribute.

## 4. Motion & Interaction (`emil-design-eng`)

- **Custom easing:** `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`. Never use `ease-in` or `transition: all`.
- **Press feedback:** All buttons/pills use `active:scale-[0.97]` with `160ms` transition on `transform` and `background-color`/`border-color`.
- **Pointer-gated hover:** Gate card lift (`translateY(-2px)`) behind `@media (hover: hover) and (pointer: fine)` so touch devices never get sticky hover states.
- **Reduced motion:** Respect `@media (prefers-reduced-motion: reduce)` by disabling transform/pulse animations.

## 5. Required UI States (`ui-states`)

Every data-driven screen/panel must implement:
- **Empty / First Use:** Helpful guidance + primary CTA button (never bare "No data").
- **Loading:** Layout-matched skeleton placeholders (no layout shift).
- **Error / 402 Insufficient Points / 429 Rate Limit:** Plain-language message with direct recovery action (`Top-Up / Pro →` or `Coba lagi dalam Xs`).
- **Busy Action:** Disable submit button while processing to prevent duplicate requests.
