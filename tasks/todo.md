# CoNote V1 Task List

Plan: [2026-11-27-conote-v1.md](file:///d:/CoNote/docs/superpowers/plans/2026-11-27-conote-v1.md)

## Baseline (Pre-Revision)
- [x] Scaffold Next.js 15, Firebase init, Auth, & Notebooks base CRUD (27 Vitest tests + `tsc --noEmit` passing)

## Execution Batches (1–2 Files Per Approval)
- [x] Batch 1: Sync implementation plan & task list (`docs/superpowers/plans/2026-11-27-conote-v1.md`, `tasks/todo.md`)
- [ ] Batch 2 (Fase A): Update shared types & Firestore security rules (`src/types/index.ts`, `firestore.rules`)
- [ ] Batch 3 (Fase A): Update auth user point defaults & notebook cover CRUD (`src/lib/firebase/auth.ts`, `src/lib/firebase/notebooks.ts`)
- [ ] Batch 4 (Fase B): Implement pure points engine & tests (`src/lib/points.ts`, `src/lib/__tests__/points.test.ts`)
- [ ] Batch 5 (Fase B): Implement server Admin points ledger & purchase route (`src/lib/firebase/admin-points.ts`, `src/app/api/points/purchase/route.ts`)
- [ ] Batch 6 (Fase C): Apply DESIGN.md tokens & header points pill (`src/app/globals.css`, `src/app/(app)/layout.tsx`)
- [ ] Batch 7 (Fase C): Build Layer 1 Landing Page & auth redirect (`src/components/landing/LandingView.tsx`, `src/app/page.tsx`)
- [ ] Batch 8 (Fase C): Add Layer 2 notebook cover picker & homepage grid (`src/components/notebooks/CoverPickerModal.tsx`, `src/app/(app)/notebooks/page.tsx`)
- [ ] Batch 9 (Fase C): Build Billing & Top-Up page (`src/components/billing/BillingView.tsx`, `src/app/(app)/billing/page.tsx`)
- [ ] Batch 10 (Fase D): Build 50MB text-only transcription & tests (`src/lib/sources/transcribe.ts`, `src/lib/__tests__/transcribe.test.ts`)
- [ ] Batch 11 (Fase D): Build source Storage auto-delete API & client helpers (`src/lib/firebase/sources.ts`, `src/app/api/sources/process/route.ts`)
- [ ] Batch 12 (Fase D): Build Sources upload modal & side panel (`src/components/sources/SourceUploadModal.tsx`, `src/components/sources/SourcesPanel.tsx`)
- [ ] Batch 13 (Fase E): Build grounded AI chat logic & API route (`src/lib/ai/chat.ts`, `src/app/api/chat/route.ts`)
- [ ] Batch 14 (Fase E): Build Chat UI (`pointsUsed` footer, arrow-only send) & V1 Studio placeholder (`src/components/chat/ChatPanel.tsx`, `src/components/studio/StudioPlaceholder.tsx`)
- [ ] Batch 15 (Fase E): Wire Layer 3 Notebook Workspace (`src/app/(app)/notebooks/[id]/page.tsx`)
- [ ] Batch 16 (Fase F): Add Playwright E2E flows & run full verification/500-line audit (`e2e/critical-flows.spec.ts`)
