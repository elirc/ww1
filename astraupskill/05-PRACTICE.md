# Graduated practice

Each level has a **Goal** and a **Check**. The Check is something you can observe: a trace array, a predicate object, a status code, or a specific line. Try each level before you open chapter 06.

## Level 1: trace reading

A pending item in an `OPEN` cycle receives `{ decision: "CERTIFIED" }`.

**Goal:** Predict the repository predicate, the returned count, the audit action, and whether `revokeGrant` is called.
**Check:** Compare with runtime case 5 (`tests/runtime-review-cycle.test.mjs:69-75`). The trace must be `['find', 'decide', 'find', 'audit']` and the audit action `review-item.certified`. The predicate must match the object asserted in case 4 (line 66).

## Level 2: stale writer

Workers A and B both read the item as `PENDING`. A's guarded update returns count 1 and records `CERTIFIED`. B's returns count 0.

**Goal:** List every operation B must avoid, the status B receives, and why an audit row for B would be misleading.
**Check:** Your list names the re-read, `revokeGrant`, and `auditLogRepository.create`. Your status is 409, with the message from `reviewCycleService.ts:127`. Your audit argument mentions that B's row would claim a decision the database never stored.

## Level 3: tenant boundary

A caller from `org-a` supplies an item id that belongs to `org-b`.

**Goal:** Identify both predicates that must exclude the item, and the HTTP status the caller sees.
**Check:** You cite `findReviewItem` (`reviewCycleRepository.ts:65-69`) and `decideItem` (96-100). The caller gets 404 from service line 103, because the read returns `null` before the write ever runs. Then explain why the write predicate still needs `organizationId` even though the read already filtered: the read and the write are separate statements, and a future caller might skip the read.

## Level 4: failure ordering

The decision matches (count 1), then `revokeGrant` throws.

**Goal:** Predict the durable state after rollback, and the fake trace.
**Check:** Durable state: the item is still `PENDING`, the grant is still `ACTIVE`, and there is no audit row. All three writes share the `prisma.$transaction` from `src/lib/db/transaction.ts:23`. Fake trace: `['find', 'decide', 'find', 'revoke']`, with the rejection carrying your error. Name one provider-level test that would confirm the rollback: run against a real PostgreSQL with a `revokeGrant` that throws, then query `ReviewItem.decision` afterwards.

## Level 5: the sibling race in the expiry job

`expireTemporaryGrants` (`src/services/accessRequestService.ts:177-207`) lists `ACTIVE` grants with `expiresAt <= asOf` using the global `prisma` client outside any transaction (line 178). It then calls `expireGrant` per grant inside its own transaction (182-195). `expireGrant` updates `where: { id }` only (`accessRequestRepository.ts:148-158`).

**Goal:** Describe an interleaving where a reviewer's `REVOKED` is overwritten to `EXPIRED`, and propose the fix.
**Check:** Your interleaving has (1) the job listing grant G as `ACTIVE`, (2) the reviewer committing `revokeGrant(G)`, and (3) the job's `expireGrant(G)` setting `EXPIRED` and writing a `grant.expired` audit row. Your fix uses `updateMany` with `status: "ACTIVE"` and skips the audit and `results.push` when the count is 0.

## Level 6: parsing errors become 500s

`parseJson` (`src/lib/http/route.ts:28-30`) is `await request.json()`. A request with an empty or malformed body throws a `SyntaxError`, which is neither a `ZodError` nor an `HttpError`.

**Goal:** Predict the response to `POST /api/review-cycles/c/items/i/decision` with body `not json`.
**Check:** The response is 500 `{ error: "Unexpected server error." }` from `route.ts:53-58`, not 400 or 422. Propose a one-line change that turns this into a 400 `HttpError`.

## Level 7: design review of a bulk endpoint

**Goal:** Propose `POST /api/review-cycles/[cycleId]/decisions` that accepts many `{ itemId, decision, note }` entries without duplicating the state machine.
**Check:** Your proposal (a) calls the same guarded `decideItem` per item, (b) reports per-item 409s rather than failing silently, (c) runs `reviewDecisionSchema` per entry so the note rule still applies, (d) writes an audit row per item with actor and organization, and (e) states its transaction choice. Either one transaction for all items (all-or-nothing, but one stale item aborts everything) or one per item (independently retriable, but partial completion is possible). Name the trade-off in one sentence.

## Level 8: separation of duties

`ORG_OWNER` holds every permission except `internal-jobs:run` (`src/lib/permissions/permissions.ts:37`), so it holds both `grant-requests:submit` and `grant-requests:approve`. `approveGrantRequest` (`accessRequestService.ts:104-175`) never compares `session.userId` with `request.requestedByUserId`.

**Goal:** Write the guard that blocks self-approval and say where it belongs.
**Check:** Your guard sits in the service after `assertRequestApprovable` (line 120). It throws an `HttpError` (403 or 409, and you justify which) when `request.requestedByUserId === session.userId`. You note that `findGrantRequestById` (`accessRequestRepository.ts:74-86`) already returns `requestedByUserId`, so no new query is needed.
