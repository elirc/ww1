# Trace lab

Use these tables as prediction exercises. Fill in the right-hand columns on paper **before** you open `tests/runtime-review-cycle.test.mjs`. `db` is the transaction client the runner supplies. In the lab it is the object `{ name: 'transaction' }` (test line 24).

## Table A: review decisions (service level)

| Scenario | Service read | Conditional write | Later calls | Result | Lab case |
|---|---|---|---|---|---|
| Revoke pending item | `find(org, cycle, item)` returns OPEN/PENDING | count 1 with `org, id, PENDING` | re-find, revoke, audit | REVOKED row | 1 (lines 39-47) |
| Certify pending item | same | count 1 | re-find, audit | CERTIFIED row | 5 (69-75) |
| Competing writer lost | same stale read | count 0 | none after decide | HTTP 409 | 2 (49-54) |
| Closed cycle | find returns CLOSED | no call | none | HTTP 409 | 3 (56-61) |
| Write throws | find returns OPEN/PENDING | throws | none | original error propagates | 6 (76-81) |
| Item already decided at read time | find returns CERTIFIED | no call | none | HTTP 409 "already decided as CERTIFIED" | not covered |
| Wrong tenant / unknown item | find returns `null` | no call | none | HTTP 404 | not covered |

The last two rows come from `reviewCycleService.ts:102-112`. The lab does not cover them. Writing them is exercise 1 below.

## Table B: what each audit row carries

For the first row of Table A, predict the audit payload before you read lines 150-160:

| Field | Source |
|---|---|
| `organizationId` | `session.organizationId` |
| `actorUserId` | `session.userId` |
| `entityType` | literal `"ReviewItem"` |
| `entityId` | `item.id` (from the **first** read) |
| `action` | `` `review-item.${input.decision.toLowerCase()}` `` |
| `metadata` | `{ cycleId, accessGrantId: item.accessGrant.id }` |

The note is **not** in the audit metadata. It is stored on the `ReviewItem` row (`note`, `schema.prisma:268`) through the `data` passed to `updateMany`. If an auditor wants the revocation reason, they have to join to the item.

## Table C: route-level outcomes (read the code, not the lab)

The runtime lab never loads a route. Trace these by reading `app/api/review-cycles/[cycleId]/items/[itemId]/decision/route.ts` and `src/lib/http/route.ts`:

| Request | First failing line | Status | Body shape |
|---|---|---|---|
| Headers `x-demo-user-id: user-auditor-zenith`, `x-demo-tenant-slug: zenith-payroll` | `requirePermission` (route 24) | 403 | `{ error: "Missing permission: review-items:decide" }` |
| Headers `x-demo-user-id: nobody` | `requireSession` via `session.ts:36` | 401 | `{ error: "Unauthenticated request." }` |
| No headers, body `{ "decision": "REVOKED" }` | `reviewDecisionSchema.parse` (route 27) | 422 | `{ error: "Invalid request payload.", issues: { fieldErrors: { note: [...] } } }` |
| No headers, body `{ "decision": "APPROVED" }` | schema enum | 422 | `issues` names `decision` |
| No headers, valid body, unknown item | service line 103 | 404 | `{ error: "Review item not found." }` |

Notice row 3: with **no** headers the request still authenticates, as the default `ORG_OWNER` (`session.ts:26-27`). That is finding 1 in chapter 06.

## Exercises

**Goal:** Add the two uncovered Table A rows as runtime cases.
**Check:** For "already decided", build the fixture with `decision: 'CERTIFIED'` (the `makeFixture` option exists at line 9). Assert a 409 rejection and a trace of exactly `['find']`. For "not found", override `f.review.findReviewItem` to return `null`, and assert a 404 rejection and a trace with no `decide`.

**Goal:** Confirm that every service-level call in a decision runs on the transaction client.
**Check:** Case 5 already loops `for (const call of f.calls) assert.equal(call[1], 'transaction')` (line 73). Copy that loop into case 1 and confirm that the `revoke` and `audit` entries also report `transaction`.

## Limits

These traces prove control flow and the arguments that cross each boundary. They cannot prove that two real clients interleave as Table A assumes, or how a given provider counts rows under concurrent updates. Those need a real database.
