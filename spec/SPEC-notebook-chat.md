# Spec: notebook-chat — V1

Module id: `notebook-chat` · Depends on: `notebook`, `auth`

## Objective

Real-time chat within each notebook for members to discuss study materials. Simple text messaging with user identity and timestamps.

## Firestore Schema

```
notebooks/{notebookId}/chatMessages/{id}
  content: string                → message text (max 2000 chars)
  senderId: string               → UID
  senderName: string             → denormalized display name
  senderAvatar: string | null    → denormalized avatar URL
  createdAt: Timestamp
```

## Implementation Notes

- **Real-time:** `onSnapshot` on `chatMessages` collection, ordered by `createdAt asc`, limited to last 50 messages initially. Load more on scroll-up (paginated with `startAfter` cursor).
- **Send message:** direct Firestore write from client SDK (no API route needed). Firestore security rules ensure only authenticated notebook members can write.
- **UI:** chat panel in the notebook workspace (rightmost tab or collapsible sidebar). Messages show sender avatar, name, text, and relative timestamp.
- **No features beyond text:** no reactions, threads, file sharing, or message editing in V1. Plain text only.
- **Message limit:** client-side 2000 character limit. Firestore rule validates length.
- **Typing indicator (optional, ponytail says skip):** adds write amplification for marginal value. Skip for V1.

`shortcut: no typing indicator, no message edit/delete, no reactions. Upgrade when users request them.`

## Firestore Security Rules (for this collection)

```javascript
match /notebooks/{notebookId}/chatMessages/{messageId} {
  allow read: if request.auth != null
    && request.auth.uid in get(/databases/$(database)/documents/notebooks/$(notebookId)).data.memberIds;
  allow create: if request.auth != null
    && request.auth.uid in get(/databases/$(database)/documents/notebooks/$(notebookId)).data.memberIds
    && request.resource.data.senderId == request.auth.uid
    && request.resource.data.content.size() <= 2000;
}
```

## Success Criteria

1. Notebook members can send and receive text messages in real-time
2. Messages appear within 1-2 seconds of sending
3. Chat shows sender name, avatar, and timestamp
4. Only notebook members can read and write messages (enforced by Firestore rules)
5. Older messages load on scroll-up (pagination)
6. Non-members cannot access chat data
