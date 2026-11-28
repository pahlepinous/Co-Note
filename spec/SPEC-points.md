# Spec: points — V1

Module id: `points` · Depends on: `auth`

## Objective

Monetize AI usage and future Studio productions via a points system. Users receive a daily free points allowance, spend points on AI prompts (and Studio productions), and can replenish via daily reset, one-time top-up packages, or a subscription that increases their daily allowance.

## Firestore Schema

```
users/{uid}
  ... (from auth & user-profile)
  subscriptionTier: "free" | "pro"
  subscriptionExpiresAt: Timestamp | null
  dailyPoints: number            → resets to tier allowance daily at 00:00 UTC
  dailyResetAt: Timestamp        → next UTC midnight reset timestamp
  bonusPoints: number            → purchased top-up points (never expire daily)

pointTransactions/{id}
  uid: string
  type: "daily_reset" | "spend_ai" | "spend_studio" | "refund" | "topup" | "subscription_bonus"
  amount: number                 → positive for credit, negative for debit
  balanceAfter: number           → dailyPoints + bonusPoints after transaction
  referenceId: string | null     → notebookId, messageId, or orderId
  createdAt: Timestamp
```

## Point Economics (Dynamic Token-Based Settlement)

Upfront per-prompt costs are **not** shown before sending; instead, each completed AI message displays its exact `pointsUsed` in the response detail footer.

| Tier | Daily Points Allowance | Top-Up Bonus Points |
| --- | --- | --- |
| `free` | 30 points / day | Purchased separately (persists across days) |
| `pro` (Subscription) | 150 points / day | Purchased separately (persists across days) |

| Action / Token Usage | Point Cost | Notes |
| --- | --- | --- |
| Cache hit (`aiCache`) | **0 points** | Served without Gemini call |
| Standard AI prompt (`≤ 4,000` total tokens) | **1 point** | Minimum 1 point required to start |
| Heavy AI prompt (`4,001–8,000` total tokens) | **2 points** | Based on Gemini `usageMetadata.totalTokenCount` |
| Very heavy prompt (`> 8,000` total tokens) | **3 points** | Capped at 3 points per Q&A |
| Studio production (V2) | **3–5 points** | Reserved action type `spend_studio` |

## Atomic Deduction & Settlement Rules

1. **Lazy Daily Reset:** Inside Firestore `runTransaction`, if `now >= dailyResetAt`, reset `dailyPoints` to the tier's allowance (`150` if `pro` and `subscriptionExpiresAt > now`, else `30`) and advance `dailyResetAt` to next 00:00 UTC.
2. **Pre-Flight Check & Reserve:** Before calling Gemini (after cache miss), verify `dailyPoints + bonusPoints >= 1` and reserve **1 point** atomically (`dailyPoints` first, then `bonusPoints`). If `< 1`, return HTTP `402` (`{ error: "insufficient_points", dailyPoints, bonusPoints, resetAt }`).
3. **Post-Response Settlement:** Once Gemini finishes streaming and returns `usageMetadata.totalTokenCount`, compute `actualCost = calculatePointCost(totalTokens)` (1–3 points). If `actualCost > 1`, deduct the remaining `actualCost - 1` (clamped to available balance) and save `pointsUsed` on the `aiMessages` document so the UI displays it in the message detail footer.
4. **Failure Refund:** If Gemini fails before streaming any tokens, run a compensating transaction (`type: "refund"`) to restore the reserved point.

## Top-Up & Subscription Flow (Layer 4: `/billing`)

- **`GET /api/points`**: Returns `{ dailyPoints, bonusPoints, totalPoints, subscriptionTier, dailyResetAt, recentTransactions }`.
- **`POST /api/points/checkout`**: Creates a checkout intent for a top-up pack (e.g., `+100 pts`, `+500 pts`) or `pro` subscription.
- **Payment Gateway Adapter:** V1 defines a clean `PaymentProvider` interface (`createCheckout`, `verifyWebhook`) with a dev/sandbox test-credit implementation so the full UI and ledger work immediately, ready to plug in Midtrans/Xendit/Stripe in production.

`shortcut: sandbox checkout adapter in V1; plug in Midtrans/Xendit/Stripe webhook verification when merchant account is ready.`

## Success Criteria

1. New users start with 30 `dailyPoints` and 0 `bonusPoints`
2. Daily points reset automatically on first request after 00:00 UTC
3. Concurrent AI requests cannot double-spend points (enforced by Firestore transaction)
4. Cache-hit AI responses cost 0 points; failed pre-stream AI calls refund 1 point
5. Users with 0 points receive 402 and see clear options (wait for reset, top-up, subscribe)
6. `/billing` displays current balance, transaction history, top-up packs, and subscription tiers
