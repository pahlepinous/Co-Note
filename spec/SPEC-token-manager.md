# Spec: token-manager — V1

Module id: `token-manager` · Depends on: `ai-chat`

## Objective

Protect the shared Gemini API key from rate limit exhaustion at the infrastructure level (separate from user-facing monetization in `SPEC-points.md`). Throttle burst requests, queue excess requests, and cache responses for repeated/similar questions.

## Gemini Free Tier Limits (gemini-2.0-flash, as of Nov 2026)

| Limit     | Value        |
| --------- | ------------ |
| RPM       | 15 requests/min |
| TPM       | 1,000,000 tokens/min |
| RPD       | 1,500 requests/day |

These are global limits for the single API key shared across all users.

## Strategy

### 1. Per-User Burst Throttling (Anti-Spam)

```
Per user, per minute:
  max 5 AI questions/minute
```

*(Daily usage allowance is governed by `SPEC-points.md` via `dailyPoints` + `bonusPoints`, rather than a separate hardcoded daily cap.)*

Tracked in Firestore:

```
rateLimits/{uid}
  minuteTimestamps: Timestamp[]   → sliding window (last 5 min entries)
```

### 2. Global Request Queue

Server-side queue ensures no more than ~12 RPM hit Gemini (leaving headroom below the 15 RPM limit):

- API route checks rate limits → if OK, enqueue request
- Queue processes sequentially with 5-second minimum gap between requests
- If queue is full (> 10 pending), return 429 to client with retry-after estimate

`shortcut: in-memory queue resets on cold start. Upgrade to Redis/Upstash queue if concurrent users > 20.`

### 3. Response Cache

Before deducting points or calling Gemini, check if a similar question was already answered for this notebook:

```
notebooks/{notebookId}/aiCache/{hash}
  question: string
  answer: string
  citations: Citation[]
  createdAt: Timestamp
  ttl: Timestamp                  → expires after 24 hours
```

**Cache key:** normalized question hash (lowercase, trimmed, stop words removed, sorted keywords → SHA-256).

Cache hit → return cached response immediately (no Gemini call, **0 points** charged).

### 4. Context Budget

| Component          | Token Budget |
| ------------------ | ------------ |
| System prompt      | ~200 tokens  |
| Source chunks      | ~4000 tokens |
| Conversation history (last 3 exchanges) | ~1500 tokens |
| User question      | ~300 tokens  |
| **Total input**    | **~6000 tokens** |
| Output (max)       | ~2000 tokens |

## Success Criteria

1. No single user can exceed 5 AI questions per minute (returns 429 with `retryAfter`)
2. Global request rate stays below 15 RPM to Gemini
3. Duplicate/similar questions return cached answers without API call or point deduction
4. System degrades gracefully under load (queued, not crashed)
