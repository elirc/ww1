# Testing Rationale

## `tests/auth/permissionGuard.test.ts` — `rejects an HR manager attempting to approve a grant request`
This test is worth having because permission boundaries are easy to bypass accidentally when teams rely too much on UI affordances. The route can hide or disable the Approve button, but the backend must still reject a direct API call from an `HR_MANAGER`. In production, this catches the class of bug where a role map or guard check quietly expands a sensitive capability.

A more complete production suite would hit [app/api/grant-requests/[requestId]/approve/route.ts](../../app/api/grant-requests/[requestId]/approve/route.ts) end-to-end with multiple roles and assert the exact response body and audit behavior.

## `tests/validation/createGrantRequestSchema.test.ts` — `rejects a temporary request that omits durationDays`
This test matters because temporary access is only temporary if the expiration information is present at the validation boundary. If a caller can submit `TEMPORARY` without `durationDays`, the downstream service has to guess what to do, and the most common bad outcome is silent indefinite access. This test guards the input contract defined in [src/lib/validation/grantRequestSchemas.ts](../../src/lib/validation/grantRequestSchemas.ts).

A stronger production suite would add cases for permanent requests incorrectly including `durationDays`, overlong durations, and malformed bundle ids or justifications.

## `tests/services/accessRequestService.test.ts` — `rejects approving a request that is already rejected`
This test targets the most dangerous type of CRUD bug in enterprise systems: invalid state transitions. Approval is a privileged action, and stale review queues or double-clicks should not be able to resurrect a request once it is `REJECTED`. The test exercises [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) directly so the core rule stays protected even if more routes or background paths are added later.

A fuller production suite would cover every legal and illegal transition, including approval of `SUBMITTED`, rejection-after-provisioning, duplicate approvals, and audit-log assertions inside the transaction.

## `tests/repositories/workerRepository.test.ts` — `scopes worker lookup by organizationId`
This is the highest-value lightweight repository test in the repo because multi-tenant isolation often fails through a single omitted filter. The test inspects the query shape emitted by [src/repositories/workerRepository.ts](../../src/repositories/workerRepository.ts) and ensures `organizationId` travels with the worker lookup. That catches the exact category of bug where someone refactors a repository function and accidentally turns it into a global id lookup.

A more complete production suite would run against a real test database with data from multiple organizations and assert that cross-tenant reads return empty results across workers, bundles, requests, and review items.

One limit of this test: it uses `expect.objectContaining` on `where` (lines 19-26). A refactor that **adds** a predicate passes it, and so does one that wraps the call in an `OR` with a global branch, provided the top-level keys still include `organizationId` and `id`. The review-cycle lab below uses `assert.deepEqual` on the whole `where` object instead, which is stricter.

## `tests/runtime-review-cycle.test.mjs` — six `node:test` cases for `reviewCycleService.decideItem`
This file is different in kind from the four Vitest files. It loads the real `src/services/reviewCycleService.ts` through `tests/helpers/load-typescript.mjs`, which strips TypeScript types and evaluates the module in a `node:vm` context with explicit stubs for Prisma, the transaction runner, and the three repositories. The real `HttpError` class runs. Every double records `[operation, db.name, ...]`, so assertions can check **call order**, not just return values. That matters here because the bug being guarded against is an ordering bug: revoking or auditing after losing a race.

What each case protects:

- Successful revocation produces exactly `find, decide, find, revoke, audit` (lines 39-47).
- A zero-row conditional update throws 409 before any revoke or audit (49-54). This is the core regression test for the compare-and-set change.
- A non-`OPEN` cycle stops after the first read (56-61).
- The real repository's `updateMany` predicate deep-equals `{ organizationId, id, decision: 'PENDING' }` (63-68).
- Certification never revokes, and every call runs on the transaction client (69-75).
- A failing write propagates the same error object and stops the flow (76-81).

What it cannot protect: the fake runner does not roll back, so it cannot prove that a failed revocation leaves the item `PENDING`. It does not run two transactions at once. It never loads the route, so the "note required for revocation" rule in `reviewSchemas.ts` is outside its reach. Case 2 actually sends `REVOKED` with no note and the service accepts it.

## Gaps worth a test next

Ranked by the risk they carry, with the code they would protect:

1. `getSessionFromRequest` with no headers. Today it returns the default `ORG_OWNER` (`src/lib/auth/session.ts:26-27`), and a test would make that behavior explicit before anyone deploys it.
2. `expireTemporaryGrants` racing a revocation. `expireGrant` updates by id with no status predicate (`accessRequestRepository.ts:148-158`).
3. A concurrent double-approve. A unique-constraint violation on `sourceRequestId` surfaces as a 500 (`schema.prisma:230`, `route.ts:53-58`).
4. Self-approval. No test documents whether a requester may approve their own request (`accessRequestService.ts:104-175`).
5. `createWorker` with a `managerUserId` from another tenant (`workerService.ts:64`).
