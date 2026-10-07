# Concepts: CRUD under a state boundary

A CRUD operation is safe only when its read predicates, its write predicates, and its side effects agree. This chapter names the concepts behind the WW1 change. Each one is tied to a line you can open.

## 1. Read-then-write is a window, not a guarantee

`decideItem` in the service reads the item first (`src/services/reviewCycleService.ts:95-100`) and checks `item.decision !== "PENDING"` (110-112). That check runs against a snapshot. On PostgreSQL's default READ COMMITTED isolation, two transactions can both read `PENDING` before either one writes. Before the change, the write was `reviewItem.update({ where: { id: itemId } })` (see `snapshots/src/repositories/reviewCycleRepository.ts`). The second writer would overwrite the first decision, and both requests would go on to revoke or audit as if they had won. That is a **lost update**.

## 2. Compare-and-set at the write

The current repository moves the expected state into the write predicate:

```ts
// src/repositories/reviewCycleRepository.ts:95-102
return db.reviewItem.updateMany({
  where: { organizationId, id: itemId, decision: "PENDING" },
  data: input,
});
```

`updateMany` returns `{ count }` rather than a row. In this predicate, `id` is the primary key, so the count can only be 0 or 1. When it is 1, this statement matched a pending row in this organization. When it is 0, nothing matched. That can mean the decision already changed, the row does not exist, or the organization did not match. The service does not try to tell these apart. It returns one stable 409, "Review item was already decided." (126-128). For a learning repo that is a reasonable simplification, but the message can be wrong in the rare missing-row case.

This is **optimistic concurrency control**. It differs from:

- a disabled button. `review-cycles-page-client.tsx:103` and `:111` disable Certify/Revoke when `item.decision !== "PENDING"`, but that only reflects the last fetched state.
- an application mutex. Nothing in this repo serializes callers.
- a unique index. `ReviewItem` has `@@unique([reviewCycleId, accessGrantId])` (`prisma/schema.prisma:275`), which stops duplicate items. It says nothing about decisions.

## 3. A count is not a commit receipt

The guarded update runs inside `prisma.$transaction` (`src/lib/db/transaction.ts:21-25`). If `revokeGrant` or the audit insert throws afterwards, the whole transaction rolls back, and the count-1 update rolls back with it. "count 1" therefore means "matched inside this transaction", not "durably decided". The response is only trustworthy after the transaction callback returns.

## 4. Tenant predicates are part of the data boundary

An item id alone is not authorization. Both `findReviewItem` (`reviewCycleRepository.ts:63-80`, org + cycle + id) and `decideItem` (org + id + PENDING) carry `organizationId`. Compare `accessRequestRepository.revokeGrant` (`src/repositories/accessRequestRepository.ts:174-184`). It takes an `organizationId` parameter but writes `where: { id: grantId }`. It is safe today only because the grant id came from a tenant-scoped read in the same transaction. A future caller that passes a user-supplied grant id would get a cross-tenant write with no warning.

## 5. What the guard does not cover

The compare-and-set protects the `ReviewItem.decision` column. It does not protect:

- **The parent cycle's status.** `item.reviewCycle.status !== "OPEN"` (service line 106) is a read-time check. No code in the repo ever sets a cycle to `CLOSED`. `ReviewCycleStatus` has `DRAFT | OPEN | CLOSED` (`schema.prisma:83-87`), but `createCycle` always writes `OPEN` (service line 54), and no close endpoint exists. So the closed-cycle branch is reachable only through direct database edits or future code.
- **The grant's current status.** `revokeGrant` sets `status: "REVOKED"` unconditionally. A grant that the expiry job has already marked `EXPIRED` would be overwritten to `REVOKED`.
- **Other writers to the same grant.** The expiry job (`accessRequestService.ts:177-207`) reads expiring grants outside any transaction (line 178) and then updates by id without a status predicate (`accessRequestRepository.ts:148-158`). That is the original lost-update shape, still alive in a different file. Exercise 5 in chapter 05 asks you to fix it.

## 6. Ordering side effects after the decisive observation

The rule this change enforces: **nothing irreversible runs until the decisive observation (the count) says you won.** In the service, the count check (126) comes before the re-read (130), the revocation (141-148), and the audit write (150-160). If you move the audit above the count check, a losing writer leaves a false audit row behind. That only gets undone by a rollback, and here a 409 throw happens to cause one, because the throw happens inside the transaction callback. Do not rely on that accident. Keep the order.

## Self-check

**Goal:** Explain in two sentences why the old code could revoke a grant twice and audit two contradictory decisions.
**Check:** Your answer names (a) two transactions reading `PENDING` before either writes, and (b) an `update({ where: { id } })` that succeeds for both writers because its predicate does not include `decision`.
