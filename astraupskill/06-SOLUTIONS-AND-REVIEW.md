# Solutions and review rubric

## Solutions

**Level 1.** The predicate is `{ organizationId, id, decision: "PENDING" }`. The count is 1. The re-read returns `CERTIFIED`, the audit action is `review-item.certified`, and `revokeGrant` is not called, because the `if (input.decision === "REVOKED")` guard at `reviewCycleService.ts:141` is false.

**Level 2.** B receives 409 "Review item was already decided." (line 127). B must not re-read for a response, must not revoke, and must not audit. An audit row for B would be a false record of a decision the database never stored. Because the throw happens inside the transaction callback, any writes B made earlier would also roll back. B made none, because the count check is the first thing after the write.

**Level 3.** `findReviewItem` returns `null` for an `org-b` item when the caller is in `org-a`, so the caller gets 404 (line 103). The write predicate repeats `organizationId` because nothing ties the two statements together at the database level. Defense in depth also protects any future caller that writes without reading first.

**Level 4.** All three writes roll back together. The fake trace is `['find', 'decide', 'find', 'revoke']`. The VM runner does not model rollback, so the provider-level test is the only way to confirm `PENDING` survives.

**Level 5.** The fix:

```ts
async expireGrant(db, organizationId, grantId) {
  return db.accessGrant.updateMany({
    where: { organizationId, id: grantId, status: "ACTIVE" },
    data: { status: "EXPIRED" },
  });
}
```

In the service, wrap the audit insert and `results.push` in `if (result.count === 1)`. As a side benefit, the `organizationId` argument stops being dead.

**Level 6.** You get a 500. A minimal fix is to wrap the body in `parseJson`: `try { return await request.json(); } catch { throw new HttpError(400, "Malformed JSON body."); }`. This changes the public error contract for every route that calls `parseJson`, so call it out in the PR.

**Level 7.** Any design that funnels through the existing per-item guarded transition and keeps per-item audit passes. The weakest answer is a single `updateMany({ where: { reviewCycleId }, data: { decision } })`. It skips the `PENDING` predicate, the `revokeGrant` side effect, and the note rule.

**Level 8.** Add the check after line 120:

```ts
if (request.requestedByUserId === session.userId) {
  throw new HttpError(403, "Requesters cannot approve their own access.");
}
```

403 fits better than 409, because the problem is the actor, not the state.

## Review rubric for the decision change

Score the implementation against four criteria:

1. The state predicate is enforced at write time (`updateMany` with `decision: "PENDING"`).
2. A zero count maps to a stable conflict status before any side effect.
3. Side effects (revoke, audit) follow the count check.
4. The returned data reflects the stored row (re-read through `db`).

Deduct for comment-only race handling, id-only updates, audit before the entitlement change, or tests that call a copied predicate instead of the real repository. The six-case lab earns the "bounded service" score. Case 4 imports the real repository rather than a copy. It does not earn a full concurrency score, because no case runs two real transactions.

## Senior review: findings across the repo

These come from reading this clone. None was confirmed by running the app.

| # | Severity | Location | Finding |
|---|---|---|---|
| 1 | High (demo auth) | `src/lib/auth/session.ts:26-27` | Missing headers fall back to `DEFAULT_DEMO_HEADERS`, which is `user-org-owner-acme` (`demo-users.ts:22-25`). A request with **no** auth headers is treated as an `ORG_OWNER`, so the 401 path at line 36 is reachable only with a wrong id or slug. The file says it is demo-only (lines 57-58), but any deployment would be open by default. |
| 2 | High | `src/lib/auth/session.ts:32` | `(record.organizationSlug ?? fallbackOrgSlug) === fallbackOrgSlug` means the platform admin (slug `null`) matches **any** tenant slug. Today that is harmless, because services reject `organizationId: null` with 400. Any future service that trusts the slug header for platform actors would inherit an unchecked tenant choice. |
| 3 | Medium | `src/services/accessRequestService.ts:109-174`, `prisma/schema.prisma:230` | Approval has no compare-and-set. Under READ COMMITTED, two concurrent approvals of the same `SUBMITTED` request can both pass `assertRequestApprovable`. The second blocks on the row lock, then runs `updateGrantRequestApproval` unconditionally (`accessRequestRepository.ts:99-103`). It then fails on `createAccessGrant`, because `sourceRequestId` is `@unique`. The unique key prevents a duplicate grant, but the Prisma error is not an `HttpError`, so the client gets a 500 instead of a 409. |
| 4 | Medium | `accessRequestService.ts:178`, `accessRequestRepository.ts:148-158` | The expiry job's unguarded `update` can overwrite `REVOKED` with `EXPIRED` (Level 5). |
| 5 | Medium | `accessRequestRepository.ts:174-184` | `revokeGrant` has no status predicate and ignores its `organizationId` argument. Revoking an already-`EXPIRED` grant rewrites history to `REVOKED`. |
| 6 | Medium | `accessRequestService.ts:104-175` | There is no separation of duties: an `ORG_OWNER` can submit and approve the same request (Level 8). |
| 7 | Medium | `src/services/workerService.ts:64` | `managerUserId` from the request body is written as-is. Nothing checks that the user exists or belongs to the caller's organization, so a worker can reference a manager in another tenant. A missing id fails with a Prisma foreign-key error and a 500. |
| 8 | Low | `src/lib/http/route.ts:28-30` | Malformed JSON becomes a 500 (Level 6). |
| 9 | Low | `src/lib/permissions/permissions.ts:68-73` | `AUDITOR` holds `review-cycles:manage`, so a read-oriented role can **open** review cycles via `POST /api/review-cycles` (`app/api/review-cycles/route.ts:33`). GET and POST share one permission. |
| 10 | Low | `src/services/reviewCycleService.ts:41-48` | Active grants are read with the global `prisma` before the transaction opens. A grant revoked or expired between that read and `createItems` still becomes a review item. |
| 11 | Low | `src/lib/guards/require-permission.ts:22-38` | `requireTenantContext` and `assertTenantAccess` are exported but never called. Each service repeats `if (!session.organizationId) throw 400` inline instead. |
| 12 | Info | `prisma/schema.prisma:83-87` | `ReviewCycleStatus.CLOSED` and `DRAFT` are never written by any code path, so the closed-cycle 409 is untestable through the API. |

## Test blind spots

- No test covers `createReviewCycle`, `createGrantRequest`, `expireTemporaryGrants`, or `createWorker`.
- The only permission test covers one role and one permission (`tests/auth/permissionGuard.test.ts:8-24`).
- No test exercises `getSessionFromRequest`, so finding 1 is untested.
- No route-level test checks the 422/403/409 response shapes from `handleRouteError`.
