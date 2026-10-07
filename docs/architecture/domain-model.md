# Domain Model

```mermaid
erDiagram
  Organization ||--o{ AppUser : has
  Organization ||--o{ Worker : owns
  Worker ||--o{ EmploymentContract : has
  Worker ||--o{ ComplianceTask : has
  Organization ||--o{ AccessBundle : defines
  Worker ||--o{ AccessGrantRequest : receives
  AccessBundle ||--o{ AccessGrantRequest : requested_as
  AccessGrantRequest ||--o| AccessGrant : provisions
  Worker ||--o{ AccessGrant : holds
  Organization ||--o{ ReviewCycle : runs
  ReviewCycle ||--o{ ReviewItem : contains
  AccessGrant ||--o{ ReviewItem : reviewed_in
  AppUser ||--o{ AuditLog : acts_in
```

Entity ownership map:

- `Organization`
  Schema: [prisma/schema.prisma](../../prisma/schema.prisma)
  Primary service: [src/services/workerService.ts](../../src/services/workerService.ts) and [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) both use `organizationId` as the tenant boundary.
- `AppUser`
  Schema: [prisma/schema.prisma](../../prisma/schema.prisma)
  Primary service: [src/lib/auth/session.ts](../../src/lib/auth/session.ts) resolves the acting user into a typed session.
- `Worker`
  Schema: [prisma/schema.prisma](../../prisma/schema.prisma)
  Primary service: [src/services/workerService.ts](../../src/services/workerService.ts) owns worker creation and initial onboarding setup.
- `EmploymentContract`
  Schema: [prisma/schema.prisma](../../prisma/schema.prisma)
  Primary service: [src/services/workerService.ts](../../src/services/workerService.ts) creates the active contract in the same onboarding transaction.
- `ComplianceTask`
  Schema: [prisma/schema.prisma](../../prisma/schema.prisma)
  Primary service: [src/services/workerService.ts](../../src/services/workerService.ts) generates initial compliance tasks from the hire date.
- `AccessBundle`
  Schema: [prisma/schema.prisma](../../prisma/schema.prisma)
  Primary service: [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) validates that requested bundles belong to the same tenant before submission.
- `AccessGrantRequest`
  Schema: [prisma/schema.prisma](../../prisma/schema.prisma)
  Primary service: [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) owns submission and approval transitions.
- `AccessGrant`
  Schema: [prisma/schema.prisma](../../prisma/schema.prisma)
  Primary service: [src/services/accessRequestService.ts](../../src/services/accessRequestService.ts) provisions grants, and [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts) can revoke them during certification.
- `ReviewCycle`
  Schema: [prisma/schema.prisma](../../prisma/schema.prisma)
  Primary service: [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts) opens cycles from the current active-grant snapshot.
- `ReviewItem`
  Schema: [prisma/schema.prisma](../../prisma/schema.prisma)
  Primary service: [src/services/reviewCycleService.ts](../../src/services/reviewCycleService.ts) records certification or revocation decisions.
- `AuditLog`
  Schema: [prisma/schema.prisma](../../prisma/schema.prisma)
  Primary service: [src/repositories/auditLogRepository.ts](../../src/repositories/auditLogRepository.ts) is called from all three main services.

## State machines as the code actually implements them

The enums in `prisma/schema.prisma` declare more states than the services ever write. A reviewer should know which transitions exist in code and which exist only in the schema.

**Worker** (`WorkerStatus`, schema lines 21-26). `createWorker` writes `workerStatus: "ACTIVE"` and `onboardingStatus: "IN_PROGRESS"` directly (`src/services/workerService.ts:66-67`). The schema defaults (`DRAFT`, `NOT_STARTED`) are never used by the API, and no code moves a worker to `LEAVE_OF_ABSENCE`, `TERMINATED`, or onboarding `COMPLETE`. Because new workers start `ACTIVE`, they pass the "Access can only be requested for ACTIVE workers" check (`accessRequestService.ts:55-57`) right away, while all four compliance tasks are still `PENDING`.

**AccessGrantRequest** (`GrantRequestStatus`, lines 69-75). The code path is `SUBMITTED -> APPROVED -> PROVISIONED`, all inside one transaction. `createGrantRequest` writes `SUBMITTED` directly (`accessRequestService.ts:82`), so the `DRAFT` default is unused. `approveGrantRequest` writes `APPROVED` (line 132) and then `PROVISIONED` (`accessRequestRepository.ts:111`) in the same transaction. No other transaction can ever observe `APPROVED`. No endpoint writes `REJECTED`. The only place `REJECTED` appears is the fixture in `tests/services/accessRequestService.test.ts:24`.

**AccessGrant** (`AccessGrantStatus`, lines 77-81). `ACTIVE` on creation (the schema default). `EXPIRED` comes from the expiry job (`accessRequestRepository.ts:148-158`) and `REVOKED` from a review decision (`174-184`). Neither write checks the current status. `EXPIRED -> REVOKED` happens whenever a reviewer revokes a grant that expired after its cycle opened. `REVOKED -> EXPIRED` happens only in a race: the job lists only `ACTIVE` grants (line 136), but it reads outside a transaction (`accessRequestService.ts:178`), so a grant revoked after that read is still expired by id.

**ReviewCycle** (`ReviewCycleStatus`, lines 83-87). Always created as `OPEN` (`reviewCycleService.ts:54`). No code writes `CLOSED` or `DRAFT`, and `closedAt` is never set.

**ReviewItem** (`ReviewDecision`, lines 89-93). `PENDING -> CERTIFIED` or `PENDING -> REVOKED`, guarded at write time by `updateMany({ where: { organizationId, id, decision: "PENDING" } })` (`reviewCycleRepository.ts:95-102`). This is the only compare-and-set transition in the repo.

## Constraints that do real work

| Constraint | Schema line | What it prevents |
|---|---|---|
| `AccessGrant.sourceRequestId @unique` | 230 | two grants provisioned from one request. A concurrent double-approve fails here, but as a Prisma error and a 500, not a 409 |
| `ReviewItem @@unique([reviewCycleId, accessGrantId])` | 275 | the same grant appearing twice in one cycle |
| `AccessBundle @@unique([organizationId, systemName])` | 196 | duplicate system names within a tenant (different tenants may reuse one) |
| `AppUser.email @unique` | 116 | the same email in two tenants. This is global, not per-tenant, which a reviewer may want to question |
| `Organization.slug @unique` | 98 | ambiguous tenant slugs in the demo session lookup |

Notably absent: there is no uniqueness on `Worker.email` per organization, and nothing in the schema stops two `ACTIVE` `EmploymentContract` rows for one worker. `workerRepository.listByOrganization` shows only the first active contract (`take: 1`, `src/repositories/workerRepository.ts:42-45`).

## Tenant columns and relations

Every tenant-owned model carries its own `organizationId`, including child rows such as `ReviewItem` (line 263) and `ComplianceTask` (line 173). But the foreign keys do not force a child's organization to match its parent's. For example, nothing in the schema stops a `ReviewItem` in org A from pointing at an `AccessGrant` in org B. Consistency depends on the services always copying `session.organizationId` into child rows. `createItems` does this at `reviewCycleService.ts:61-65`. `Worker.managerUserId` is a plain FK to `AppUser`, with no organization check in `workerService.ts:64`.

## Seed data

`prisma/seed.ts` creates two organizations (`org-acme`, `org-zenith`), the six demo users, and two Acme bundles (`bundle-payroll-admin`, `bundle-hris-operator`). It creates no workers, requests, or grants. On a freshly seeded database, `POST /api/review-cycles` returns 409 "Cannot open a review cycle with no active grants." (`reviewCycleService.ts:46-48`) until you create a worker, submit a request, and approve it.

## Exercise

**Goal:** Draw the reachable state graph for `AccessGrant` from the code, not from the enum.
**Check:** Your graph has `ACTIVE -> EXPIRED` (job), `ACTIVE -> REVOKED` (review), **and** the unguarded edges `EXPIRED -> REVOKED` and `REVOKED -> EXPIRED`. You cite the two repository functions that make the last two possible.
