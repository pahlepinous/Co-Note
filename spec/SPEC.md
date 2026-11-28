# Spec: CoNote — V1

AI-powered collaborative study workspace for students. Users create notebooks, fill them with sources (PDF, DOCX, MP3, text, URLs), ask AI questions grounded in those sources with citations, collaborate in real-time with friends, and manage usage through a daily points, top-up, and subscription system.

## Objective

Build a 4-layer web application where students can:

1. **Layer 1 — Landing Page (`/`):** Discover CoNote's features and sign in / register
2. **Layer 2 — Homepage (`/notebooks`):** Browse, create, rename, customize covers, and delete notebooks
3. **Layer 3 — Notebook Workspace (`/notebooks/[id]`):** Collaborate in a 3-column workspace — collapsible **Studio** (left), **Tanya AI & Chat Anggota** (center), and **Sources** (right)
4. **Layer 4 — Account, Points & Social (`/billing`, `/friends`, `/profile`, `/settings`):** Manage daily points, top-ups, subscriptions, friendships, and user profile

Target user: students (high school through university) studying alone or in groups.

## Tech Stack

| Layer        | Technology                                           |
| ------------ | ---------------------------------------------------- |
| Framework    | Next.js 15+ (App Router, React 19, Server Components) |
| Language     | TypeScript (strict mode)                             |
| Styling      | Tailwind CSS 4+                                      |
| Database     | Firebase Firestore                                   |
| Auth         | Firebase Auth (Google + email/password)               |
| File Storage | Firebase Storage                                     |
| Real-time    | Firestore onSnapshot listeners + RTDB presence       |
| AI           | Google Gemini API (free tier, `gemini-2.0-flash`)     |
| Scraping     | Firecrawl (self-hosted or API) as primary; Scrapling as fallback reference |
| Deploy       | Vercel (free tier)                                   |

### Scraper References

- **Firecrawl** (`firecrawl/firecrawl`): JS SDK, self-hostable, handles JS-rendered pages. Primary choice.
- **Scrapling** (`D4Vinci/Scrapling`): Python, anti-bot. Fallback if Firecrawl insufficient.
- **kali-claw data-scraper-agent**: Agent-based scraping patterns, reference only.
- **EasySpider** (`NaiboWang/EasySpider`): Visual tool, not for programmatic use. Reference only.

## Commands

```bash
dev:        npm run dev
build:      npm run build
start:      npm run start
lint:       npm run lint
typecheck:  npx tsc --noEmit
test:       npm test
test:watch: npm test -- --watch
```

## Project Structure

```
src/
  app/
    page.tsx                    → Layer 1: Landing page
    (auth)/
      login/page.tsx
      register/page.tsx
    (app)/
      layout.tsx                → authenticated shell (header, quota/points pill, nav)
      notebooks/
        page.tsx                → Layer 2: Homepage (notebook grid, create/edit/delete)
        [id]/
          page.tsx              → Layer 3: Notebook workspace (Studio | Chat | Sources)
      billing/page.tsx          → Layer 4: Daily points, top-up packages, subscription
      friends/page.tsx          → Layer 4: Friend management
      profile/page.tsx          → Layer 4: User profile
      settings/page.tsx         → Layer 4: Preferences
    api/
      ai/route.ts               → Gemini Q&A endpoint (points + throttle + cache)
      points/
        route.ts                → Get balance & transaction history
        checkout/route.ts       → Top-up / subscription checkout adapter
      sources/
        process/route.ts        → Source ingestion pipeline
  components/
    ui/                         → Primitive UI components
    notebook/                   → Studio, cover picker, invite modal, workspace
    chat/                       → AI chat & member chat components
    sources/                    → Source upload & display components
    points/                     → Points badge, top-up & subscription cards
  lib/
    firebase/                   → Config, auth, firestore, storage, presence, points
    gemini/                     → Client, throttle, cache, context
    scraper/                    → Scraper facade + Firecrawl
    sources/                    → Extraction + chunking
    utils/                      → Pure utility functions
  hooks/                        → Custom React hooks
  types/                        → Shared TypeScript types & Firestore schemas
public/                         → Static assets
spec/                           → This directory
```

## Code Style

- **Max 500 lines per file.** No exceptions. Split by responsibility.
- **Zero filler comments.** No `// initialize the variable`, no section banners. Comment only the _why_ the code cannot show, in one line.
- **Zero bloatware.** No unused imports, dead code, or speculative abstractions.
- **Naming:** `camelCase` for variables/functions, `PascalCase` for components/types, `kebab-case` for files/directories.
- **Exports:** Named exports only (no default exports except Next.js pages).
- **Components:** One component per file. Props interface co-located above the component.

## Testing Strategy

| Level       | Tool           | Location              | Coverage Target |
| ----------- | -------------- | --------------------- | --------------- |
| Unit        | Vitest         | `__tests__/` co-located | Core logic (lib/) |
| Integration | Vitest         | `__tests__/`          | API routes, points transactions |
| E2E         | Playwright     | `e2e/`                | Critical paths (landing, auth, notebook, AI) |

## Boundaries

### Always

- Run `npm run lint && npx tsc --noEmit` before commits
- Validate all user input server-side (API routes)
- Sanitize HTML from scraped content before storage
- Deduct points atomically via Firestore transaction before calling Gemini; refund on pre-stream failure
- Throttle Gemini API calls server-side, never expose API key or model names to client UI
- Use Firestore security rules for data access control
- Keep files ≤ 500 lines

### Ask First

- Adding any new npm dependency
- Changing Firestore data schema
- Changing auth providers or flow
- Modifying point pricing, daily allowance, or rate limit thresholds

### Never

- Expose Gemini API key to the client
- Store raw user passwords (Firebase Auth handles this)
- Commit `.env.local` or any secrets
- Remove or skip failing tests without approval
- Write filler comments or speculative abstractions
- Exceed 500 lines in any single file

## Success Criteria

1. **Layer 1:** Public landing page explains CoNote and routes users to sign in or workspace
2. **Layer 2:** Homepage lets users create notebooks, edit notebook name & cover, and delete notebooks
3. **Layer 3:** Notebook workspace renders collapsible Studio (left), Tanya AI & Chat Anggota (center, arrow send button), and Sources (right)
4. **Layer 4:** Users can view daily points, top-up points, upgrade subscription, manage friends, and edit profile
5. AI prompts deduct points atomically (0 points on cache hit) and respect Gemini free tier limits
6. Sources (PDF, DOCX, MP3, text, URL) are processed and grounded with clickable citations
7. Notebook chat works in real-time (1-2 seconds)
8. Every file ≤ 500 lines, zero filler, zero dead code

## Out of Scope (Deferred to V2)

- **Studio multi-output generators** (TTS/audio overview, auto-summarize, flashcard, quiz) — deferred: Studio sidebar shell ships empty in V1, generators attach in V2
- **Live payment gateway settlement** — deferred: V1 ships checkout/webhook adapter interface (`SPEC-points.md`) ready for Midtrans/Stripe/Xendit
- **Chat AI umum (non-grounded)** — deferred: V1 AI is always grounded on sources
- **DM between friends** (outside notebook context) — deferred: V1 chat is per-notebook
- **Mobile native app** — deferred: responsive web first
- **Multiple API key support / BYOK** — deferred: V1 uses single shared key

## Open Questions

None — all requirements resolved.
