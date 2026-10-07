# Codebase map and ownership

## The decision request, file by file

A review decision enters `app/api/review-cycles/[cycleId]/items/[itemId]/decision/route.ts`. Inside its `try` block the route does four things in a fixed order:

1. `requireSession(request)` (line 23) resolves the demo session from the `x-demo-user-id` and `x-demo-tenant-slug` headers. The real work happens in `src/lib/auth/session.ts:25-40`.
2. `requirePermission(session, permissions.reviewItemsDecide)` (line 24) checks the static role map in `src/lib/permissions/permissions.ts:35-75`. Only `PLATFORM_ADMIN`, `ORG_OWNER`, and `SECURITY_REVIEWER` hold `review-items:decide`.
3. `reviewDecisionSchema.parse(...)` (line 27) validates `{ decision, note }`. The `superRefine` at `src/lib/validation/reviewSchemas.ts:22-30` requires a note when `decision` is `REVOKED`.
4. `reviewCycleService.decideItem(session, cycleId, itemId, input)` (line 28), with the result returned as `{ reviewItem }`.

Any throw falls into `handleRouteError` (`src/lib/http/route.ts:32-59`). A `ZodError` becomes 422 with `issues`. An `HttpError` keeps its status and message. Anything else, including a Prisma error, becomes a generic 500.

## The service: `src/services/reviewCycleService.ts`

`decideItem` (lines 84-164) is the policy owner. In order, it:

- rejects a session without `organizationId` with 400 (lines 90-92). The platform admin has `organizationId: null` (`src/lib/auth/demo-users.ts:28-35`), so this check is what stops a platform actor from deciding items.
- opens `deps.runner.runInTransaction` (line 94), so every later call receives the transaction client `db`.
- reads the item with `findReviewItem(db, org, cycleId, itemId)` (lines 95-100). The read includes the cycle and the grant with its worker and bundle.
- refuses a missing item with 404 (102-104), a non-`OPEN` cycle with 409 (106-108), and an already-decided item with 409 (110-112).
- performs the guarded transition (114-124) and turns `count !== 1` into 409 (126-128).
- re-reads the item (130-139) so the response shows the stored decision rather than echoing the input.
- revokes the grant only for `REVOKED` (141-148).
- appends the audit row `review-item.certified` or `review-item.revoked` (150-160).

The service is built by a factory, `createReviewCycleService(deps)` (line 26). The exported singleton wires in the real runner and repositories (168-173). Tests call the factory with doubles, which is why the lab never needs a database.

## The repositories

| File | Function | Lines | Tenant-scoped? |
|---|---|---|---|
| `src/repositories/reviewCycleRepository.ts` | `listByOrganization` | 14-33 | yes, `where: { organizationId }` |
| | `createCycle` / `createItems` | 35-61 | caller supplies `organizationId` in data |
| | `findReviewItem` | 63-80 | yes, org + cycle + id |
| | `decideItem` | 82-103 | yes, org + id + `PENDING` |
| `src/repositories/accessRequestRepository.ts` | `revokeGrant` | 174-184 | **no**, `where: { id }` only, and the `organizationId` argument is ignored |
| `src/repositories/auditLogRepository.ts` | `create` | 14-28 | caller supplies `organizationId` |

The `revokeGrant` row matters. Its comment (line 177) says revocation "follows a tenant-scoped review item lookup". That holds only because the grant id comes from `item.accessGrant.id` on a tenant-scoped read. The repository accepts an `organizationId` parameter and never uses it. The same pattern shows up in `updateGrantRequestApproval` (88-104), `markGrantRequestProvisioned` (106-114), and `expireGrant` (148-158).

## Who owns what

- **Policy** (is this transition legal?) belongs to the service. Its checks are advisory: they run on a snapshot read.
- **Atomic settlement** (did this transition actually happen?) belongs to the repository's `updateMany` predicate. Only that predicate is evaluated against the row at write time.
- **Entitlement change** belongs to `accessRequestRepository.revokeGrant`.
- **History** belongs to `auditLogRepository.create`, and it shares the same `db` transaction client.

## Where the tests sit

- `tests/runtime-review-cycle.test.mjs` loads the real service and stubs `@/src/lib/db/prisma`, `@/src/lib/db/transaction`, and all three repositories (lines 28-36). It does **not** stub `@/src/lib/http/errors`, so the real `HttpError` class runs. Every fake records `[operation, db.name, ...]`, which lets the assertions check both call order and that the transaction client was used.
- One case (lines 63-68) loads the real `reviewCycleRepository.ts` and asserts the exact `where` object passed to `updateMany`.
- `tests/services/accessRequestService.test.ts`, `tests/auth/permissionGuard.test.ts`, `tests/repositories/workerRepository.test.ts`, and `tests/validation/createGrantRequestSchema.test.ts` are Vitest unit tests for other areas. None of them touches the review-cycle path.

## Exercise

**Goal:** Build your own call graph for `POST .../decision` with `decision: "REVOKED"`.
**Check:** Your list has exactly these calls in this order: `requireSession`, `requirePermission`, `reviewDecisionSchema.parse`, `findReviewItem`, `decideItem` (repository), `findReviewItem`, `revokeGrant`, `auditLogRepository.create`. Its last four service-level entries match the array the first runtime test asserts at line 44: `['find', 'decide', 'find', 'revoke', 'audit']`.

**Reviewer question to carry forward:** if someone adds a bulk-decide endpoint, does it go through `decideItem`, or does it bring back an unconditional `update`? The trailing SENIOR NOTE in the service (lines 175-176) raises the same concern.
