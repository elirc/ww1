# Architecture Overview

Workforce Access Ops combines Employer of Record workflows with identity and entitlement management in one multi-tenant SaaS codebase. The main product surface lives in [app/](../../app), where route handlers such as [app/api/workers/route.ts](../../app/api/workers/route.ts) stay thin and pages such as [app/dashboard/workers/page.tsx](../../app/dashboard/workers/page.tsx) mount UI-specific components.

The backend domain layers live under [src/](../../src). Business rules sit in services like [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts), tenant-scoped persistence sits in repositories like [src/repositories/workerRepository.ts](../../src/repositories/workerRepository.ts), and auth, guards, validation, and HTTP helpers live in focused libraries such as [src/lib/auth/session.ts](../../src/lib/auth/session.ts), [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts), and [src/lib/validation/grantRequestSchemas.ts](../../src/lib/validation/grantRequestSchemas.ts).

The database contract is defined in [prisma/schema.prisma](../../prisma/schema.prisma), with sample tenant and catalog data in [prisma/seed.ts](../../prisma/seed.ts). Tests live in [tests/](../../tests). Four Vitest files each target one boundary: authorization (`tests/auth/permissionGuard.test.ts`), validation (`tests/validation/createGrantRequestSchema.test.ts`), transition safety (`tests/services/accessRequestService.test.ts`), and tenant scoping of one query (`tests/repositories/workerRepository.test.ts`). A fifth file, `tests/runtime-review-cycle.test.mjs`, is a `node:test` suite. It loads the real `reviewCycleService.ts` through `tests/helpers/load-typescript.mjs` and is meant to be run with `node --experimental-vm-modules --test`. `vitest.config.ts` sets no `include`, and Vitest's default test glob also matches `*.test.mjs`, so `npm test` may try to collect this file even though it registers no Vitest tests. How Vitest reports that file has not been checked. There is no `prisma/migrations/` directory, so a fresh database must be created with `prisma db push` or a first `prisma migrate dev` before `npm run prisma:seed`.

Top-level folder responsibilities:

- [app/](../../app) contains route handlers and page entrypoints. Example: [app/api/grant-requests/[requestId]/approve/route.ts](../../app/api/grant-requests/[requestId]/approve/route.ts) verifies auth and delegates approval to the service layer.
- [src/services/](../../src/services) owns workflow and state changes. Example: [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts) opens review cycles and revokes grants on review decisions.
- [src/repositories/](../../src/repositories) owns data access. Example: [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts) scopes bundle, request, and grant reads by `organizationId`.
- [src/lib/](../../src/lib) contains cross-cutting boundaries. Example: [src/lib/permissions/permissions.ts](../../src/lib/permissions/permissions.ts) is the single RBAC policy file.
- [src/hooks/](../../src/hooks) bridges the UI to REST APIs. Example: [src/hooks/useReviewCycles.ts](../../src/hooks/useReviewCycles.ts) calls the review endpoints and invalidates query caches.
- [src/components/](../../src/components) contains thin dashboard components. Example: [src/components/access-requests-page-client.tsx](../../src/components/access-requests-page-client.tsx) renders the review queue but does not own approval rules.
- [src/jobs/](../../src/jobs) contains background workflow entrypoints. Example: [src/jobs/expireTemporaryGrantsJob.ts](../../src/jobs/expireTemporaryGrantsJob.ts) reuses the same access service used by interactive routes.
- [docs/](../../docs) is the learning layer tied to real code paths. [astraupskill/](../../astraupskill) is a separate, narrower course on one change: the compare-and-set review decision.

## Layer rules, with the places they bend

| Rule | Where it holds | Where it bends |
|---|---|---|
| Routes are thin: session, permission, parse, delegate | every file under `app/api/` (each is under 50 lines including its header comment) | none found |
| Services own transactions | `workerService.createWorker`, `accessRequestService.approveGrantRequest`, `reviewCycleService.decideItem` | `createReviewCycle` reads active grants with the global `prisma` before its transaction (`reviewCycleService.ts:41-44`). `expireTemporaryGrants` does the same (`accessRequestService.ts:178`) |
| Repositories own tenant filters | all `find*`/`list*` reads | the update helpers in `accessRequestRepository.ts` ignore their `organizationId` argument (lines 88-114, 148-158, 174-184). `listExpiringActiveGrants` is deliberately cross-tenant (133-146), because the job runs for all orgs |
| Audit writes share the business transaction | every service passes `db` to `auditLogRepository.create` | none found |
| Errors map through one helper | `handleRouteError` (`src/lib/http/route.ts:32-59`) | Prisma errors (unique, FK) and JSON parse errors fall through to a generic 500 |

## UI surface

`app/dashboard/layout.tsx` links four pages: Overview, Workers, Access Requests, and Reviews. There is **no UI for submitting a grant request**. `POST /api/workers/[workerId]/grant-requests` exists, but no hook or component calls it (its own header comment says "Future worker access-request UI", line 5). To exercise the approval and review flows end to end, you must send that request yourself with an HTTP client. All UI requests run as the default `ORG_OWNER`, because `apiFetch` always sends `DEFAULT_DEMO_HEADERS` (`src/lib/http/api-client.ts:33-34`).

## Exercise

**Goal:** Find every place a service reads with the global `prisma` client instead of the transaction client.
**Check:** You find `listGrantRequests`, `createGrantRequest` (worker and bundle lookups, `accessRequestService.ts:50` and `:59-63`), `expireTemporaryGrants` (178), `listWorkers` (`workerService.ts:43`), `listReviewCycles`, and `createReviewCycle` (`reviewCycleService.ts:33` and `:41-44`). For each one, say whether a stale read there could cause a wrong **write**. It can for `createReviewCycle` and `expireTemporaryGrants`. For `createGrantRequest`, the worker status could change between the check and the insert.
