# Spec: auth — V1

Module id: `auth` · Depends on: —

## Objective

Handle user registration, login, session persistence, and route protection using Firebase Auth. Two providers: Google Sign-In and email/password.

## Firestore Schema

```
users/{uid}
  email: string
  displayName: string
  photoURL: string | null
  createdAt: Timestamp
  lastLoginAt: Timestamp
```

User document is created on first sign-up (via `onAuthStateChanged` listener or server-side after registration).

## Routes

| Route              | Access    | Purpose              |
| ------------------ | --------- | -------------------- |
| `/login`           | Public    | Sign in form         |
| `/register`        | Public    | Sign up form         |
| `/`                | Protected | Redirect to notebooks |
| `/(app)/*`         | Protected | All authenticated pages |

## Implementation Notes

- Use Firebase Auth SDK (client-side) for `signInWithPopup` (Google) and `signInWithEmailAndPassword`.
- `onAuthStateChanged` listener in a React context provides current user to the app.
- Protected routes: a layout-level check in `(app)/layout.tsx` redirects unauthenticated users to `/login`.
- API routes verify Firebase ID tokens via `firebase-admin` SDK.
- No custom JWT or session cookies — Firebase handles token refresh.

## Success Criteria

1. User can register with email/password and immediately access the app
2. User can sign in with Google and immediately access the app
3. Unauthenticated access to `/(app)/*` redirects to `/login`
4. API routes reject requests without a valid Firebase ID token (401)
5. User session persists across browser refresh (Firebase persistence)
6. Logout clears session and redirects to `/login`
