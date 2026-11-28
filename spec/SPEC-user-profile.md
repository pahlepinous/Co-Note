# Spec: user-profile — V1

Module id: `user-profile` · Depends on: `auth`

## Objective

Display and edit user profiles. Track online/offline presence using Firestore + Realtime Database.

## Firestore Schema

```
users/{uid}
  ... (from auth)
  bio: string
  avatarUrl: string | null
  status: "online" | "offline"
  lastSeenAt: Timestamp
```

## Presence System

Firebase Realtime Database (RTDB) is better suited for presence than Firestore. Use the standard pattern:

1. On auth, write `{online: true, lastSeenAt: serverTimestamp}` to RTDB at `status/{uid}`
2. Set `onDisconnect` to write `{online: false, lastSeenAt: serverTimestamp}`
3. A Firestore-synced field (`users/{uid}.status`) is updated via Cloud Function trigger on RTDB change, or the client reads RTDB directly for presence

**Ponytail shortcut:** Skip the Cloud Function for V1. Read presence directly from RTDB in the client. `shortcut: RTDB-only presence, upgrade to Cloud Function sync when offline queries on Firestore are needed.`

## Routes

| Route       | Purpose                        |
| ----------- | ------------------------------ |
| `/profile`  | View & edit own profile        |
| User avatar | Shown in navbar, chat, friend list |

## Implementation Notes

- Profile edit: update `users/{uid}` doc + Firebase Auth `updateProfile` for displayName/photoURL.
- Avatar upload: Firebase Storage at `avatars/{uid}`, update `avatarUrl` field.
- Status badge component reads RTDB `status/{uid}` with `onValue` listener.

## Success Criteria

1. User can view and edit their display name, bio, and avatar
2. Avatar uploads to Firebase Storage and displays across the app
3. Online/offline status updates within 5 seconds of connection change
4. Other users see accurate online status in friend list and notebook member list
