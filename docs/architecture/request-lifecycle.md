# Request Lifecycle

Request: Create a worker with an active contract and starter compliance tasks
1. [app/api/workers/route.ts](../../app/api/workers/route.ts) — `POST` resolves the actor session and checks `workers:write`.
2. [src/lib/guards/require-session.ts](../../src/lib/guards/require-session.ts) — `requireSession()` converts headers into a `SessionContext`.
3. [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts) — `requirePermission()` blocks actors without worker-write permission.
4. [src/lib/validation/workerSchemas.ts](../../src/lib/validation/workerSchemas.ts) — `createWorkerSchema.parse()` validates the incoming payload.
5. [src/services/workerService.ts](../../src/services/workerService.ts) — `createWorker()` opens a transaction and enforces the onboarding workflow.
6. [src/repositories/workerRepository.ts](../../src/repositories/workerRepository.ts) — `create()` inserts the worker row scoped to `organizationId`.
7. [src/repositories/employmentRepository.ts](../../src/repositories/employmentRepository.ts) — `createContract()` and `createComplianceTasks()` persist related onboarding records.
8. [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts) — `create()` records `worker.created`.
9. Returns `201` with `{ worker }`

Request: Approve a submitted access request and provision the entitlement
1. [app/api/grant-requests/[requestId]/approve/route.ts](../../app/api/grant-requests/[requestId]/approve/route.ts) — `POST` resolves the session and checks `grant-requests:approve`.
2. [src/lib/guards/require-session.ts](../../src/lib/guards/require-session.ts) — `requireSession()` resolves the acting reviewer.
3. [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts) — `requirePermission()` rejects low-privilege actors.
4. [src/lib/validation/grantRequestSchemas.ts](../../src/lib/validation/grantRequestSchemas.ts) — `approveGrantRequestSchema.parse()` validates the reviewer note shape.
5. [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) — `approveGrantRequest()` checks that the request is still `SUBMITTED`.
6. [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts) — `findGrantRequestById()` loads the tenant-scoped request, `updateGrantRequestApproval()` marks it approved, `createAccessGrant()` provisions the grant, and `markGrantRequestProvisioned()` finalizes the transition.
7. [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts) — `create()` records `grant.provisioned`.
8. Returns `200` with `{ result: { requestId, grantId, status } }`

Request: Open a certification cycle from currently active grants
1. [app/api/review-cycles/route.ts](../../app/api/review-cycles/route.ts) — `POST` authenticates the caller and checks `review-cycles:manage`.
2. [src/lib/validation/reviewSchemas.ts](../../src/lib/validation/reviewSchemas.ts) — `createReviewCycleSchema.parse()` validates the cycle name.
3. [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts) — `createReviewCycle()` reads the current active grants and rejects empty cycles.
4. [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts) — `listActiveGrantsForOrganization()` builds the review snapshot input set.
5. [src/repositories/reviewCycleRepository.ts](../../src/repositories/reviewCycleRepository.ts) — `createCycle()` inserts the cycle and `createItems()` inserts one review item per active grant.
6. [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts) — `create()` records `review-cycle.opened`.
7. Returns `201` with `{ reviewCycle }`

Request: Reject an unauthorized grant approval attempt
1. [app/api/grant-requests/[requestId]/approve/route.ts](../../app/api/grant-requests/[requestId]/approve/route.ts) — `POST` begins approval handling.
2. [src/lib/guards/require-session.ts](../../src/lib/guards/require-session.ts) — `requireSession()` resolves the actor.
3. [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts) — `requirePermission()` throws `HttpError(403)` when the role lacks `grant-requests:approve`.
4. [src/lib/http/route.ts](../../src/lib/http/route.ts) — `handleRouteError()` serializes the failure.
5. Returns `403` with `{ error: "Missing permission: grant-requests:approve" }`

Note: `handleRouteError` serializes `{ error, details }` for an `HttpError` (`src/lib/http/route.ts:43-50`). `details` is `undefined` for this throw, so `NextResponse.json` omits it and the body is just `{ error }`.

Request: Submit an access request for a worker (API only; no UI calls this route)
1. [app/api/workers/[workerId]/grant-requests/route.ts](../../app/api/workers/[workerId]/grant-requests/route.ts) — `POST` resolves the session (line 23) and checks `grant-requests:submit` (line 24).
2. [src/lib/validation/grantRequestSchemas.ts](../../src/lib/validation/grantRequestSchemas.ts) — `createGrantRequestSchema.parse()` (route line 27) requires `justification` of 20-500 characters, and `durationDays` (1-90) exactly when `requestType` is `TEMPORARY` (`superRefine`, lines 20-36).
3. [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) — `createGrantRequest()` (lines 45-102) loads the worker with tenant scope (line 50, 404 if missing), requires `workerStatus === "ACTIVE"` (55-57, 409 otherwise), loads the bundle with tenant scope (59-66, 404 if missing), and computes a provisional `expiresAt` (68-71).
4. The same service opens a transaction (line 73), inserts the request directly as `SUBMITTED` with `submittedAt: new Date()` (74-85), and writes audit `grant-request.submitted` (87-98).
5. Returns `201` with `{ grantRequest }`. The created row includes `worker` and `requestedBundle` (`accessRequestRepository.ts:67-70`).

## Line-level notes on the flows above

**Create worker.** The route parses with `createWorkerSchema` (`workerSchemas.ts:18-27`): `countryCode` exactly 2 characters, `currency` exactly 3, `hireDate` an ISO datetime string, `annualSalaryUsd` a positive integer. The service repeats a `hireDate` NaN check (`workerService.ts:51-54`) that the schema has already made unreachable. Inside the transaction it writes the worker as `ACTIVE`/`IN_PROGRESS` (66-67), one `ACTIVE` contract (70-78), and four compliance tasks due 2, 4, 7, and 14 days after hire (`buildComplianceDueDates`, lines 20-27). It then re-reads the worker with `contracts` and `complianceTasks` included (line 101), which is what the 201 body contains. `managerUserId` is passed through unchecked (line 64).

**Approve.** `approveGrantRequest` recomputes `expiresAt` from **approval** time (`accessRequestService.ts:122-125`), overwriting the value computed at submission. A temporary grant therefore lasts `durationDays` from approval, not from request. The service writes `APPROVED` (127-137), creates the grant (140-148), then writes `PROVISIONED` (150-154), all in one transaction. The audit row is `grant.provisioned` on the **grant** entity (156-167). No separate `grant-request.approved` row is written. The response body hard-codes `status: "PROVISIONED"` (line 172). The approve route parses the body with `approveGrantRequestSchema` (`note` up to 250 characters, optional), so the request must still carry a JSON body. The UI always sends `{ note }` (`useGrantRequests.ts:45`).

**Open review cycle.** The 409 for zero active grants (`reviewCycleService.ts:46-48`) is based on a read made **before** the transaction (41-44). Items are created with `createMany` (`reviewCycleRepository.ts:50-61`). The response comes from re-listing every cycle in the organization and picking the new one (`reviewCycleService.ts:79-80`), which costs a full org-wide query on each create.

**Expire grants.** `listExpiringActiveGrants` (`accessRequestRepository.ts:133-146`) has **no** `organizationId` filter. That is intentional for a platform job, and it is why the route requires `internal-jobs:run`, which only `PLATFORM_ADMIN` holds. Each grant is expired in its own transaction (`accessRequestService.ts:182-195`). If one fails, the grants processed before it stay expired and the job rejects with the error, and the route turns that into a 500.

## Error paths every request shares

| Thrown | Mapped to | Source |
|---|---|---|
| `HttpError(401)` from unknown demo header | 401 | `session.ts:36` |
| `HttpError(403)` from `requirePermission` | 403 | `require-permission.ts:18` |
| `ZodError` from any schema | 422 `{ error, issues }` | `route.ts:33-41` |
| `HttpError(400)` when the session has no org | 400 | e.g. `workerService.ts:40` |
| `SyntaxError` from `request.json()` | 500 | `route.ts:28-30`, then `53-58` |
| Prisma unique/FK error | 500 | falls through `handleRouteError` |

## Exercise

**Goal:** Trace a double-click on Approve where both requests reach the server.
**Check:** Your trace shows both requests passing `requirePermission`. The second transaction blocks on the row lock taken by the first one's `updateGrantRequestApproval`. After the first commits, the second runs its unconditional update and then fails in `createAccessGrant` on `sourceRequestId @unique` (`prisma/schema.prisma:230`). The client gets a 500, not a 409. The UI's disabled state (`access-requests-page-client.tsx:59`) narrows this window but cannot close it.
