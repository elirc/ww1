# Auth And Permissions

## Session resolution

Session resolution is centralized in [src/lib/auth/session.ts](../../src/lib/auth/session.ts). `getSessionFromRequest()` (lines 50-55) reads the `x-demo-user-id` and `x-demo-tenant-slug` headers and passes them to `resolveDemoSession()` (lines 25-40). That function looks them up in the static directory in [src/lib/auth/demo-users.ts](../../src/lib/auth/demo-users.ts) and returns a typed `SessionContext`. In the browser, [src/lib/http/api-client.ts](../../src/lib/http/api-client.ts) injects those demo headers on every fetch (lines 31-36), so the UI goes through the same session flow as the API.

Three details of `resolveDemoSession()` matter for review:

- **Missing headers fall back to a default actor.** Lines 26-27 replace a missing header with `DEFAULT_DEMO_HEADERS`, which is `user-org-owner-acme` / `acme-global` (`demo-users.ts:22-25`). A request with no auth headers at all is therefore treated as the Acme `ORG_OWNER`. A 401 (line 36) only happens when a header is present and does not match a directory entry.
- **The platform admin matches any slug.** The predicate at line 32 is `(record.organizationSlug ?? fallbackOrgSlug) === fallbackOrgSlug`. The platform admin record has `organizationSlug: null` (`demo-users.ts:31`), so it matches whatever slug the caller sends. Its `organizationId` stays `null`, which is why tenant services reject it (below).
- **The directory is smaller than the role enum.** `UserRole` has eight values (`prisma/schema.prisma:10-19`), but `DEMO_SESSIONS` contains only six identities and no `MANAGER` or `WORKER` (`demo-users.ts:27-76`). Those roles exist in the permission map but cannot sign in.

`getSessionFromHeaders()` (lines 42-48) is an alternative for server components that reads `next/headers`. Nothing in the repo calls it.

## Authentication

Authentication is enforced in [src/lib/guards/require-session.ts](../../src/lib/guards/require-session.ts). It is a one-line wrapper around `getSessionFromRequest` (lines 14-16). Every route under `app/api/` calls `requireSession(request)` first inside its `try` block, before permission checks, validation, or service code. For example, [app/api/workers/route.ts](../../app/api/workers/route.ts) resolves the session at lines 20 and 36 before listing or creating workers, and [app/api/internal/jobs/expire-grants/route.ts](../../app/api/internal/jobs/expire-grants/route.ts) does the same at line 19 before running the internal job.

## Authorization

Authorization is centralized in [src/lib/permissions/permissions.ts](../../src/lib/permissions/permissions.ts) and [src/lib/guards/require-permission.ts](../../src/lib/guards/require-permission.ts). The policy vocabulary lives in the `permissions` object (lines 15-29) and the role-to-permission map in `rolePermissions` (lines 35-75). Routes call `requirePermission(session, permission)` (require-permission.ts:16-20) before handing off to services. Example: [app/api/grant-requests/[requestId]/approve/route.ts](../../app/api/grant-requests/[requestId]/approve/route.ts) checks `permissions.grantRequestsApprove` at line 24, before the approval logic reaches [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts).

Route-to-permission table (read from each route file):

| Route | Method | Permission | Roles that pass |
|---|---|---|---|
| `/api/workers` | GET | `workers:read` | every role |
| `/api/workers` | POST | `workers:write` | PLATFORM_ADMIN, ORG_OWNER, HR_MANAGER |
| `/api/workers/[workerId]/grant-requests` | POST | `grant-requests:submit` | PLATFORM_ADMIN, ORG_OWNER, IT_ADMIN, MANAGER |
| `/api/grant-requests` | GET | `grant-requests:read` | all except WORKER |
| `/api/grant-requests/[requestId]/approve` | POST | `grant-requests:approve` | PLATFORM_ADMIN, ORG_OWNER, SECURITY_REVIEWER |
| `/api/review-cycles` | GET, POST | `review-cycles:manage` | PLATFORM_ADMIN, ORG_OWNER, SECURITY_REVIEWER, AUDITOR |
| `/api/review-cycles/[cycleId]/items/[itemId]/decision` | POST | `review-items:decide` | PLATFORM_ADMIN, ORG_OWNER, SECURITY_REVIEWER |
| `/api/internal/jobs/expire-grants` | POST | `internal-jobs:run` | PLATFORM_ADMIN only |

Permission does not mean the route will succeed. `PLATFORM_ADMIN` passes every permission check, but every tenant service starts with `if (!session.organizationId) throw new HttpError(400, "Organization context required.")`. Examples are `workerService.ts:39-41` and `accessRequestService.ts:38-40`. So the platform admin gets a 400 from every tenant route. The expiry job is the only route it can actually use.

## Tenant isolation

Tenant isolation lives in two places: the session's `organizationId`, and repository query shapes. `require-permission.ts` also exports `requireTenantContext()` (lines 22-28) and `assertTenantAccess()` (lines 30-38), but **no route or service calls either one**. The organization-context check is repeated inline in each service method instead. Repositories carry the tenant filter in their read queries. The clearest examples are [src/repositories/workerRepository.ts](../../src/repositories/workerRepository.ts) in `findById()` (lines 52-64) and [src/repositories/accessRequestRepository.ts](../../src/repositories/accessRequestRepository.ts) in `getBundleById()` (26-33) and `findGrantRequestById()` (74-86), where `organizationId` is always part of the lookup.

Writes are less consistent. `updateGrantRequestApproval`, `markGrantRequestProvisioned`, `expireGrant`, and `revokeGrant` (`accessRequestRepository.ts:88-114, 148-158, 174-184`) all accept an `organizationId` argument and then update by `id` alone. Each one relies on the caller having done a tenant-scoped read first. `reviewCycleRepository.decideItem` is the exception: it includes `organizationId` in its `updateMany` predicate (lines 95-100).

## Platform versus org powers

`PLATFORM_ADMIN` gets every permission, including `internal-jobs:run` (line 36). `ORG_OWNER` gets everything except that one (line 37). The other org roles get narrower slices. This separation is exercised in [tests/auth/permissionGuard.test.ts](../../tests/auth/permissionGuard.test.ts), where an HR manager is rejected for grant approval. That is the only permission test. It checks the guard, not a route.

Two role choices deserve a reviewer's attention:

- `AUDITOR` holds `review-cycles:manage` (line 72), so a role that sounds read-only can open a review cycle through `POST /api/review-cycles`.
- `ORG_OWNER` holds both `grant-requests:submit` and `grant-requests:approve`, and `approveGrantRequest` never compares the approver to `requestedByUserId`. The same person can request and approve access.

## Replacing demo auth

To replace demo auth with a real IdP later, there are **two** swap points, not one:

1. [src/lib/auth/session.ts](../../src/lib/auth/session.ts) on the server. Remove the default-header fallback and verify a signed session or token.
2. [src/lib/http/api-client.ts](../../src/lib/http/api-client.ts) in the browser, which hard-codes `DEFAULT_DEMO_HEADERS` into every request (lines 33-34).

Route handlers, guards, services, and repositories would not need a rewrite as long as the replacement still produces the same `SessionContext` shape.

## Exercise

**Goal:** Prove to yourself that a header-less request is authorized as an org owner.
**Check:** Trace `getSessionFromRequest` with both headers `null`. `fallbackUserId` becomes `user-org-owner-acme`, `fallbackOrgSlug` becomes `acme-global`, and the `find` at `session.ts:29-33` returns the Olivia Owner record. Then explain which single line you would change so that missing headers produce a 401.
