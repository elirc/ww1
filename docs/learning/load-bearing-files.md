# Load-Bearing Files

## [src/lib/auth/session.ts](../../src/lib/auth/session.ts)
- What it does: Turns request headers into the `SessionContext` every protected path depends on.
- What calls it: [src/lib/guards/require-session.ts](../../src/lib/guards/require-session.ts).
- What it calls: [src/lib/auth/demo-users.ts](../../src/lib/auth/demo-users.ts) and [src/lib/http/errors.ts](../../src/lib/http/errors.ts).
- What would break or become insecure if this file were wrong: Actors could impersonate the wrong tenant or become unauthenticated without being rejected.
- What a junior engineer would likely miswrite here: Trusting only a user id and forgetting to bind the session to tenant context.

## [src/lib/permissions/permissions.ts](../../src/lib/permissions/permissions.ts)
- What it does: Defines the permission vocabulary and role mapping.
- What calls it: [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts), plus tests in [tests/auth/permissionGuard.test.ts](../../tests/auth/permissionGuard.test.ts).
- What it calls: Nothing.
- What would break or become insecure if this file were wrong: Routes would authorize the wrong actors, and policy reviews would become guesswork.
- What a junior engineer would likely miswrite here: Duplicating permission strings in routes instead of using one shared map.

## [src/services/workerService.ts](../../src/services/workerService.ts)
- What it does: Creates workers, active contracts, compliance tasks, and audit logs inside one transaction.
- What calls it: [app/api/workers/route.ts](../../app/api/workers/route.ts).
- What it calls: [src/repositories/workerRepository.ts](../../src/repositories/workerRepository.ts), [src/repositories/employmentRepository.ts](../../src/repositories/employmentRepository.ts), and [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts).
- What would break or become insecure if this file were wrong: Worker onboarding could leave the org with incomplete payroll or compliance setup.
- What a junior engineer would likely miswrite here: Splitting the onboarding flow across route code and multiple requests.

## [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts)
- What it does: Owns access-request submission, approval, provisioning, and expiry.
- What calls it: [app/api/workers/[workerId]/grant-requests/route.ts](../../app/api/workers/[workerId]/grant-requests/route.ts), [app/api/grant-requests/route.ts](../../app/api/grant-requests/route.ts), [app/api/grant-requests/[requestId]/approve/route.ts](../../app/api/grant-requests/[requestId]/approve/route.ts), and [src/jobs/expireTemporaryGrantsJob.ts](../../src/jobs/expireTemporaryGrantsJob.ts).
- What it calls: [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts), [src/repositories/workerRepository.ts](../../src/repositories/workerRepository.ts), and [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts).
- What would break or become insecure if this file were wrong: Invalid request transitions, stranded approvals, or temporary grants that never expire.
- What a junior engineer would likely miswrite here: Treating approval as a single row update and skipping the actual grant creation.

## [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts)
- What it does: Performs tenant-scoped reads and writes for bundles, grant requests, and access grants.
- What calls it: [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) and [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts).
- What it calls: Prisma queries through the injected db client.
- What would break or become insecure if this file were wrong: A single missing `organizationId` filter could leak another org’s workers, bundles, or entitlements.
- What a junior engineer would likely miswrite here: Reusing a global “find by id” helper for tenant-owned records.

## [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts)
- What it does: Opens review cycles from active grants and applies certification or revocation decisions.
- What calls it: [app/api/review-cycles/route.ts](../../app/api/review-cycles/route.ts) and [app/api/review-cycles/[cycleId]/items/[itemId]/decision/route.ts](../../app/api/review-cycles/[cycleId]/items/[itemId]/decision/route.ts).
- What it calls: [src/repositories/reviewCycleRepository.ts](../../src/repositories/reviewCycleRepository.ts), [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts), and [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts).
- What would break or become insecure if this file were wrong: Review cycles would not represent a stable snapshot, or revoked access would stay active.
- What a junior engineer would likely miswrite here: Forgetting that `REVOKED` must update the access grant as well as the review item.

## [src/jobs/expireTemporaryGrantsJob.ts](../../src/jobs/expireTemporaryGrantsJob.ts)
- What it does: Runs the async expiration workflow for temporary grants.
- What calls it: [app/api/internal/jobs/expire-grants/route.ts](../../app/api/internal/jobs/expire-grants/route.ts).
- What it calls: [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts).
- What would break or become insecure if this file were wrong: Temporary elevated access would outlive its approved window.
- What a junior engineer would likely miswrite here: Duplicating expiry logic instead of routing it back through the service layer.
- Caveat in the current code: the service it calls lists expiring grants outside a transaction (`accessRequestService.ts:178`), and `expireGrant` updates by id with no `status: "ACTIVE"` guard. So a grant revoked between the list and the update is rewritten to `EXPIRED`.

## [src/repositories/reviewCycleRepository.ts](../../src/repositories/reviewCycleRepository.ts)
- What it does: Persists review cycles and items, and owns the only compare-and-set write in the repo (`decideItem`, lines 82-103).
- What calls it: [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts).
- What it calls: Prisma `reviewCycle` and `reviewItem` queries through the injected db client.
- What would break or become insecure if this file were wrong: If `decideItem` went back to `update({ where: { id } })`, two reviewers could both "win" the same item, and both revoke and audit. If `findReviewItem` dropped `organizationId`, a reviewer could act on another tenant's items.
- What a junior engineer would likely miswrite here: Treating `updateMany`'s `{ count }` as optional, or returning it to the client as if it were the updated row.

## [src/lib/http/route.ts](../../src/lib/http/route.ts)
- What it does: Defines `jsonOk`/`jsonCreated`, `parseJson`, and `handleRouteError`, which maps `ZodError` to 422, `HttpError` to its own status, and everything else to 500 (lines 32-59).
- What calls it: Every route under `app/api/`.
- What it calls: `NextResponse` and the `HttpError` class.
- What would break or become insecure if this file were wrong: Every client-facing error shape would change at once. Leaking raw error messages from the 500 branch would expose internals.
- What a junior engineer would likely miswrite here: Forgetting that JSON parse failures and Prisma constraint errors currently land in the 500 branch.
