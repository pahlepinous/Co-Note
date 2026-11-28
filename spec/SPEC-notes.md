# Spec: notes — V1

Module id: `notes` · Depends on: `notebook`

## Objective

Create, edit, and delete notes within a notebook. Any notebook member can edit any note. Live presence indicator shows who is currently editing which note.

## Firestore Schema

```
notebooks/{notebookId}/notes/{id}
  title: string
  content: string                → markdown text
  createdBy: string              → UID
  lastEditedBy: string           → UID
  createdAt: Timestamp
  updatedAt: Timestamp

notebooks/{notebookId}/notes/{id}/presence/{uid}
  isEditing: boolean
  cursorPosition: number | null
  updatedAt: Timestamp
```

## Editing Model

**Not full CRDT co-editing.** Instead: edit-with-presence.

1. User opens a note → write presence doc `{isEditing: true}` → others see "User A is editing"
2. User types → local state, auto-save every 3 seconds (debounced) → write to Firestore `content` field
3. Other members see note content update via `onSnapshot` (not keystroke-level, but save-level)
4. If two users edit simultaneously: last-write-wins on the `content` field. The presence indicator warns them.
5. User closes/leaves note → delete presence doc or set `isEditing: false`

**Why not CRDT:** full collaborative editing (Yjs, Automerge) requires a WebSocket server and adds significant complexity. For study notes (not co-authoring a paper), save-level sync with presence warnings is sufficient.

`shortcut: last-write-wins with presence warning. Upgrade to Yjs/CRDT if users report frequent edit conflicts.`

## Presence Indicator UI

- In the notes list: small avatar badge on notes being edited
- In the note editor: banner "🟢 User A is editing this note" at the top
- Presence doc has TTL: if `updatedAt` is > 30 seconds old and no heartbeat, treat as stale (user closed tab without cleanup)
- Heartbeat: presence doc re-written every 15 seconds while editing

## Implementation Notes

- Notes list: `onSnapshot` on `notebooks/{id}/notes` ordered by `updatedAt desc`
- Note editor: simple `<textarea>` with markdown preview (no rich text editor in V1)
- Auto-save: `useEffect` with 3-second debounce on content change → Firestore update
- Presence: `onSnapshot` on `notebooks/{id}/notes/{noteId}/presence` collection
- `onDisconnect` (via RTDB bridge) or `beforeunload` event to clean up presence

## Success Criteria

1. User can create, edit, and delete notes in a notebook
2. All notebook members see notes and can edit them
3. When a user is editing, other members see a presence indicator
4. Changes auto-save and appear for other members within 5 seconds
5. Presence cleans up when user leaves (tab close, navigation)
6. Notes render markdown content in a preview
