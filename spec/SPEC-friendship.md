# Spec: friendship — V1

Module id: `friendship` · Depends on: `user-profile`

## Objective

Users can send friend requests, accept/reject them, see their friend list, and invite friends to notebooks.

## Firestore Schema

```
friendships/{id}
  fromUid: string
  toUid: string
  status: "pending" | "accepted" | "rejected"
  createdAt: Timestamp
  updatedAt: Timestamp
```

Composite index on `toUid + status` for "my pending requests" query.
Composite index on `fromUid + status` and `toUid + status` for "my friends" query (status == "accepted").

### Denormalized friend list (for fast reads)

```
users/{uid}/friends/{friendUid}
  displayName: string
  avatarUrl: string | null
  addedAt: Timestamp
```

Written on accept, deleted on unfriend. Keeps friend list reads cheap (no joins).

## Routes

| Route      | Purpose                                 |
| ---------- | --------------------------------------- |
| `/friends` | Friend list, pending requests, search   |

## Implementation Notes

- **Search users:** query `users` collection by `email` or `displayName` (exact match or prefix). Firestore limitation: no full-text search. For V1, exact email match is sufficient.
- **Send request:** create `friendships` doc with `status: "pending"`. Check no existing friendship first.
- **Accept:** update `status` to `"accepted"`, write to both users' `friends` subcollection.
- **Reject:** update `status` to `"rejected"`.
- **Unfriend:** delete friendship doc and both `friends` subcollection entries.
- Real-time: `onSnapshot` on pending requests (badge count in nav).

## Success Criteria

1. User can search for another user by email and send a friend request
2. Recipient sees pending request and can accept or reject
3. Accepted friends appear in friend list with online status
4. User can unfriend someone
5. Pending request count shows as badge in navigation
6. Friend list loads in < 1 second for up to 100 friends
