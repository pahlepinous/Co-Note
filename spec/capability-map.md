# Capability Map: CoNote — V1

AI-powered collaborative study workspace for students.

## Modules

| Module id          | Responsibility                                                                 | Depends on          |
| ------------------ | ------------------------------------------------------------------------------ | ------------------- |
| `auth`             | Firebase Auth (Google + email/password), session management, protected routes  | —                   |
| `user-profile`     | User profile (display name, avatar, bio), online status (presence)             | `auth`              |
| `friendship`       | Add/accept/reject friends, friend list                                         | `user-profile`      |
| `points`           | Daily points allowance, top-up points, subscription tiers, atomic deduction    | `auth`              |
| `notebook`         | 4-layer navigation, CRUD notebooks, edit name & cover, membership, invite      | `auth`              |
| `sources`          | Upload & process sources (PDF, DOCX, MP3, text, URL), extract & store content  | `notebook`          |
| `notes`            | Studio output placeholder (V1) & future notes/audio/flashcard outputs          | `notebook`          |
| `ai-chat`          | Gemini-powered Q&A grounded on notebook sources, with citations                | `sources`, `notebook`, `points` |
| `token-manager`    | Server-side Gemini API throttling, global queue, response caching              | `ai-chat`           |
| `notebook-chat`    | Real-time chat per notebook (Firestore listeners), message history             | `notebook`, `auth`  |

## Build Order

```
auth
  → user-profile → friendship
  → points
  → notebook → sources → ai-chat → token-manager
           → notes (Studio)
           → notebook-chat
```

## Rules

- Every source file ≤ 500 lines, zero filler comments, zero bloatware.
- Ponytail full: smallest code that fully solves each module.
- No dependency unless it earns its weight (Firebase SDK, Gemini SDK, and the scraper are the exceptions).
