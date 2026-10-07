# Concepts Demonstrated

## Service layer
Where to look: [src/services/workerService.ts](../../src/services/workerService.ts) — `createWorker()` owns the worker onboarding workflow instead of the route handler.
Also see: [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) for a more explicit state machine.
Risk if wrong: Business rules get duplicated across routes, jobs, and components until behavior diverges.

## Repository pattern
Where to look: [src/repositories/workerRepository.ts](../../src/repositories/workerRepository.ts) — `findById()` and `listByOrganization()` encapsulate tenant-scoped queries.
Also see: [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts) for authorization-domain persistence.
Risk if wrong: Query shapes become scattered and tenant isolation becomes hard to review.

## Zod validation boundary
Where to look: [src/lib/validation/grantRequestSchemas.ts](../../src/lib/validation/grantRequestSchemas.ts) — `createGrantRequestSchema` uses `superRefine()` to enforce temporary-grant rules.
Also see: [app/api/workers/route.ts](../../app/api/workers/route.ts) for where parsing happens.
Risk if wrong: Invalid payloads leak into service logic and create ambiguous or partial state.

## Auth/session flow
Where to look: [src/lib/auth/session.ts](../../src/lib/auth/session.ts) — `getSessionFromRequest()` resolves the actor into a typed `SessionContext`.
Also see: [src/lib/guards/require-session.ts](../../src/lib/guards/require-session.ts) for the reusable request guard.
Risk if wrong: The wrong user or tenant can be attached to a request before authorization even starts.

## Role-based access control
Where to look: [src/lib/permissions/permissions.ts](../../src/lib/permissions/permissions.ts) — `rolePermissions` maps each role to explicit capabilities.
Also see: [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts) for enforcement.
Risk if wrong: Protected endpoints become reachable by roles that should only have read or operational access.

## Status and state transitions
Where to look: [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) — `assertRequestApprovable()` and `approveGrantRequest()` enforce the `SUBMITTED -> APPROVED -> PROVISIONED` path.
Also see: [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts) for `PENDING -> CERTIFIED/REVOKED`.
Risk if wrong: Stale or already-rejected records can be reactivated through unsafe transitions.

## Audit logging
Where to look: [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts) — `create()` records privileged actions.
Also see: [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts) where each decision writes an audit event inside the transaction.
Risk if wrong: Sensitive actions happen without a reliable operational or compliance trail.

## Background job design
Where to look: [src/jobs/expireTemporaryGrantsJob.ts](../../src/jobs/expireTemporaryGrantsJob.ts) — the async entrypoint delegates to `accessRequestService.expireTemporaryGrants()`.
Also see: [app/api/internal/jobs/expire-grants/route.ts](../../app/api/internal/jobs/expire-grants/route.ts) for the internal trigger.
Risk if wrong: Expiry logic forks away from the interactive path and temporary access lives longer than approved.

## Multi-tenancy
Where to look: [src/repositories/workerRepository.ts](../../src/repositories/workerRepository.ts) — `organizationId` is part of every worker query.
Also see: [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts) for the same pattern on bundles, requests, and grants.
Risk if wrong: Cross-tenant data leakage becomes a security incident, not just a bug.

## Transaction boundary abstraction
Where to look: [src/lib/db/transaction.ts](../../src/lib/db/transaction.ts) — `TransactionRunner` lets services stay testable while still using real Prisma transactions in production.
Also see: [tests/services/accessRequestService.test.ts](../../tests/services/accessRequestService.test.ts) for dependency injection in practice.
Risk if wrong: Complex workflows become hard to test and partial writes become easier to introduce.

## Optimistic concurrency (compare-and-set)
Where to look: [src/repositories/reviewCycleRepository.ts](../../src/repositories/reviewCycleRepository.ts) — `decideItem()` (lines 82-103) uses `updateMany` with `decision: "PENDING"` in the predicate and returns `{ count }`. [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts) turns `count !== 1` into a 409 before any revocation or audit (lines 126-128).
Also see: [tests/runtime-review-cycle.test.mjs](../../tests/runtime-review-cycle.test.mjs) for call-order assertions on the win and lose paths.
Counter-example in the same repo: `expireGrant()` and `revokeGrant()` in [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts) (lines 148-158 and 174-184) still update by `id` alone, with no status predicate.
Risk if wrong: Two actors who both read the same "pending" state each believe they won, and both apply side effects.
