# Spec: notebook — V1

Module id: `notebook` · Depends on: `auth`

## Objective

Provide Layer 1 (Landing Page), Layer 2 (Notebook Homepage), and Layer 3 (Notebook Workspace) with CRUD operations, editable notebook name and cover, membership (`owner` / `collaborator`), and friend invitations.

## Firestore Schema

```
notebooks/{id}
  title: string
  description: string
  coverType: "preset" | "image"
  coverValue: string           → preset ID (e.g. "cobalt", "emerald", "amber", "slate") or Storage URL
  ownerId: string
  memberIds: string[]          → array of UIDs (owner + collaborators)
  createdAt: Timestamp
  updatedAt: Timestamp

notebooks/{id}/members/{uid}
  role: "owner" | "collaborator"
  joinedAt: Timestamp
  displayName: string          → denormalized for display
  avatarUrl: string | null     → denormalized for display
```

`memberIds` array enables Firestore `array-contains` queries for "my notebooks".

## Routes (4-Layer Navigation)

| Layer | Route | Access | Purpose |
| --- | --- | --- | --- |
| Layer 1 | `/` | Public | Landing page with product overview and Sign In / Get Started CTA |
| Layer 2 | `/notebooks` | Protected | Homepage: grid of owned & joined notebooks, create/rename/edit cover/delete |
| Layer 3 | `/notebooks/[id]` | Protected (Members) | 3-column Notebook Workspace |
| Layer 4 | `/billing`, `/friends`, `/profile`, `/settings` | Protected | Points/subscription, friends, profile, preferences |

## Cover & Rename Rules

- **Rename:** Any notebook member (or owner) can update `title` (1–120 chars) and `description` (0–300 chars).
- **Cover:** User can pick from curated preset gradients/colors (`cobalt`, `emerald`, `amber`, `coral`, `slate`) OR upload a custom cover image (`image/jpeg`, `image/png`, `image/webp`, max **2MB**) stored in Firebase Storage at `covers/{notebookId}`.
- **Delete:** Owner only. Cascading delete of subcollections (`sources`, `notes`, `aiMessages`, `chatMessages`, `members`) via batch write.

## Layer 3: Workspace Layout

The notebook page (`/notebooks/[id]`) uses a 3-column adaptive layout:

1. **Left — Studio (Collapsible Sidebar, `300px` expanded / `48px` collapsed):**
   - Empty placeholder in V1 (*"Output belajar akan dikelola di sini"*) ready for V2 Studio generators (notes, TTS, flashcards, etc.).
   - Collapse/expand toggle (`«` / `»`) so users can widen the center chat.
2. **Center — Unified Chat (`flex-1`):**
   - Segmented pill switcher: **`Tanya AI`** (grounded Q&A with clickable citations) and **`Chat Anggota`** (real-time member chat).
   - Arrow-only send button (`aria-label="Kirim"`).
   - No AI model names or "free tier" labels exposed in the UI.
3. **Right — Sources (`310px`):**
   - List of added sources (`PDF`, `DOCX`, `MP3`, `URL`, `text`) with status badges and `+ Tambah` button.
   - Clicking a citation in `Tanya AI` scrolls to and highlights the corresponding source card.

Presence: show avatars of currently online members + daily points pill in the workspace header.

## Success Criteria

1. Landing page (`/`) renders cleanly and routes authenticated users to `/notebooks`
2. Homepage (`/notebooks`) displays notebook cards with cover, title, and member count
3. User can create a notebook, edit its name/description, and change its cover (preset or ≤ 2MB image)
4. Owner can delete a notebook (removing all subcollections) and invite friends
5. Collaborators can access the 3-column workspace, rename/edit cover, and leave the notebook
6. Only members can access a notebook (enforced by Firestore security rules)
