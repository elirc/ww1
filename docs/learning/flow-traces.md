# Flow Traces

## Flow: Create worker from the dashboard
1. [app/dashboard/workers/page.tsx](../../app/dashboard/workers/page.tsx) — renders `WorkersPageClient`.
2. [src/components/workers-page-client.tsx](../../src/components/workers-page-client.tsx) — form submit calls `useCreateWorker().mutateAsync()`.
3. [src/hooks/useWorkers.ts](../../src/hooks/useWorkers.ts) — `useCreateWorker()` fires `POST /api/workers`.
4. [app/api/workers/route.ts](../../app/api/workers/route.ts) — `POST()` route handler.
5. [src/lib/guards/require-session.ts](../../src/lib/guards/require-session.ts) — `requireSession()` resolves the actor.
6. [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts) — `requirePermission()` checks `workers:write`.
7. [src/lib/validation/workerSchemas.ts](../../src/lib/validation/workerSchemas.ts) — `createWorkerSchema.parse()`.
8. [src/services/workerService.ts](../../src/services/workerService.ts) — `createWorker()` applies onboarding rules.
9. [src/repositories/workerRepository.ts](../../src/repositories/workerRepository.ts) — `create()` writes the worker row.
10. [src/repositories/employmentRepository.ts](../../src/repositories/employmentRepository.ts) — `createContract()` and `createComplianceTasks()` add related records.
11. [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts) — `create()` logs `worker.created`.
12. Returns created worker payload and invalidates the `workers` query.

## Flow: Approve a submitted access request
1. [app/dashboard/access-requests/page.tsx](../../app/dashboard/access-requests/page.tsx) — renders `AccessRequestsPageClient`.
2. [src/components/access-requests-page-client.tsx](../../src/components/access-requests-page-client.tsx) — Approve button calls `useApproveGrantRequest().mutateAsync()`.
3. [src/hooks/useGrantRequests.ts](../../src/hooks/useGrantRequests.ts) — `useApproveGrantRequest()` fires `POST /api/grant-requests/[requestId]/approve`.
4. [app/api/grant-requests/[requestId]/approve/route.ts](../../app/api/grant-requests/[requestId]/approve/route.ts) — `POST()` route handler.
5. [src/lib/guards/require-session.ts](../../src/lib/guards/require-session.ts) — `requireSession()`.
6. [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts) — `requirePermission()` checks `grant-requests:approve`.
7. [src/lib/validation/grantRequestSchemas.ts](../../src/lib/validation/grantRequestSchemas.ts) — `approveGrantRequestSchema.parse()`.
8. [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) — `approveGrantRequest()` validates the `SUBMITTED` transition.
9. [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts) — `findGrantRequestById()`, `updateGrantRequestApproval()`, `createAccessGrant()`, and `markGrantRequestProvisioned()`.
10. [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts) — `create()` logs provisioning.
11. Returns `{ result }` and invalidates `grant-requests` plus `review-cycles`.

## Flow: Open a certification cycle
1. [app/dashboard/reviews/page.tsx](../../app/dashboard/reviews/page.tsx) — renders `ReviewCyclesPageClient`.
2. [src/components/review-cycles-page-client.tsx](../../src/components/review-cycles-page-client.tsx) — Open Review button calls `useCreateReviewCycle().mutateAsync()`.
3. [src/hooks/useReviewCycles.ts](../../src/hooks/useReviewCycles.ts) — `useCreateReviewCycle()` fires `POST /api/review-cycles`.
4. [app/api/review-cycles/route.ts](../../app/api/review-cycles/route.ts) — `POST()` route handler.
5. [src/lib/guards/require-session.ts](../../src/lib/guards/require-session.ts) — `requireSession()`.
6. [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts) — `requirePermission()` checks `review-cycles:manage`.
7. [src/lib/validation/reviewSchemas.ts](../../src/lib/validation/reviewSchemas.ts) — `createReviewCycleSchema.parse()`.
8. [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts) — `createReviewCycle()` loads active grants and creates the snapshot.
9. [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts) — `listActiveGrantsForOrganization()`.
10. [src/repositories/reviewCycleRepository.ts](../../src/repositories/reviewCycleRepository.ts) — `createCycle()` and `createItems()`.
11. [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts) — `create()` logs cycle creation.
12. Returns `{ reviewCycle }`.

## Flow: Revoke a grant during certification
1. [src/components/review-cycles-page-client.tsx](../../src/components/review-cycles-page-client.tsx) — Revoke button calls `handleDecision()` and passes a note.
2. [src/hooks/useReviewCycles.ts](../../src/hooks/useReviewCycles.ts) — `useDecideReviewItem()` fires `POST /api/review-cycles/[cycleId]/items/[itemId]/decision`.
3. [app/api/review-cycles/[cycleId]/items/[itemId]/decision/route.ts](../../app/api/review-cycles/[cycleId]/items/[itemId]/decision/route.ts) — `POST()` route handler.
4. [src/lib/validation/reviewSchemas.ts](../../src/lib/validation/reviewSchemas.ts) — `reviewDecisionSchema.parse()` enforces a note for revocation.
5. [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts) — `decideItem()` checks that the cycle is `OPEN` and the item is still `PENDING`.
6. [src/repositories/reviewCycleRepository.ts](../../src/repositories/reviewCycleRepository.ts) — `findReviewItem()` and `decideItem()`.
7. [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts) — `revokeGrant()` updates the live access grant.
8. [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts) — `create()` logs the review decision.
9. Returns `{ reviewItem }`.

## Flow: Expire temporary grants in the background workflow
1. [app/api/internal/jobs/expire-grants/route.ts](../../app/api/internal/jobs/expire-grants/route.ts) — internal trigger route receives `POST`.
2. [src/lib/guards/require-session.ts](../../src/lib/guards/require-session.ts) — `requireSession()`.
3. [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts) — `requirePermission()` checks `internal-jobs:run`.
4. [src/jobs/expireTemporaryGrantsJob.ts](../../src/jobs/expireTemporaryGrantsJob.ts) — `expireTemporaryGrantsJob()` delegates to the service layer.
5. [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) — `expireTemporaryGrants()` finds expired grants and transitions them.
6. [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts) — `listExpiringActiveGrants()` and `expireGrant()`.
7. [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts) — `create()` records `grant.expired`.
8. Returns `{ result: { expiredCount, grants } }`.

## Flow: Reject an unauthorized approval attempt
1. [app/api/grant-requests/[requestId]/approve/route.ts](../../app/api/grant-requests/[requestId]/approve/route.ts) — approval request enters the route.
2. [src/lib/guards/require-session.ts](../../src/lib/guards/require-session.ts) — `requireSession()` resolves the actor.
3. [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts) — `requirePermission()` throws before validation or service code runs.
4. [src/lib/http/route.ts](../../src/lib/http/route.ts) — `handleRouteError()` serializes the 403.
5. The caller receives a permission rejection with no access to the underlying business transition path.
