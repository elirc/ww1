# Testing and debugging the transition

Start from the question you need answered, not from a broad integration install. The question here: **can a zero-row guarded update leak into revocation or audit?**

## How the harness works

`tests/helpers/load-typescript.mjs` is a small, dependency-free module loader.

- It reads the real `.ts` file, strips type annotations with `stripTypeScriptTypes` from `node:module` (line 38), and evaluates the result as a `vm.SourceTextModule` (line 39). It does not rewrite behavior.
- Imports resolve in this order: explicit `stubs` (line 45), a short allow-list of `node:` builtins (line 46), `@/` aliases under `aliasRoot` (line 47), and relative paths (line 48). Anything else throws `Unstubbed external dependency` (line 49). That is why `@prisma/client` and `next/*` never load.
- It refuses source files outside `root` (line 35).

`tests/runtime-review-cycle.test.mjs` uses it as follows:

- `makeFixture` (lines 9-26) builds four doubles: `review` (`findReviewItem`, `decideItem`), `access` (`revokeGrant`), `audit` (`create`), and a `runner` whose `runInTransaction(fn)` simply calls `fn({ name: 'transaction' })`. Every double pushes `[op, db.name, ...args]` into `calls`.
- The `review.decideItem` double changes `currentDecision` only when `transitionCount === 1` (lines 15-20). That is how the follow-up `find` call observes the "committed" decision.
- `serviceFor` (28-36) stubs `@/src/lib/db/prisma`, `@/src/lib/db/transaction`, and the three repositories. `@/src/lib/http/errors` is **not** stubbed, so the real `HttpError` class executes. The rejection predicates check `e.name === 'HttpError' && e.status === 409` (lines 52 and 59).

## The six cases

| # | Lines | Setup | Asserted trace / outcome |
|---|---|---|---|
| 1 | 39-47 | REVOKED, count 1 | `find, decide, find, revoke, audit`; org `org-1` reaches `decide` |
| 2 | 49-54 | REVOKED, count 0 | rejects 409; trace stops at `find, decide` |
| 3 | 56-61 | cycle CLOSED | rejects 409; trace is only `find` |
| 4 | 63-68 | real repository | `updateMany` `where` deep-equals `{ organizationId, id, decision: 'PENDING' }` |
| 5 | 69-75 | CERTIFIED, count 1 | `find, decide, find, audit`; every call got `db.name === 'transaction'`; audit action `review-item.certified` |
| 6 | 76-81 | `decideItem` throws | the same error object propagates; trace stops at `find, decide` |

Case 2 sends `REVOKED` with no note. That is fine at service level, because the "note required" rule lives in the route-level Zod schema (`src/lib/validation/reviewSchemas.ts:22-30`), not in the service. Keep that in mind. A service-level caller, such as a future bulk endpoint, would bypass it.

## Debugging playbook

Look at the **first unexpected call** in the recorded trace:

- **`revoke` or `audit` appears after a count-0 `decide`:** the count check moved below a side effect. Look at `reviewCycleService.ts:126-128` relative to 141-160.
- **The result decision is still `PENDING` after success:** the post-write re-read (130-135) is missing, or the double does not update `currentDecision`.
- **A `db.name` of `prisma` appears in a decision trace:** some call used the module-level `prisma` instead of the transaction client. In this service, only `listReviewCycles` (line 33) and the pre-transaction grant read in `createReviewCycle` (41-44) use `prisma`. `decideItem` must not.
- **A different organization reaches `decide`:** compare the `findReviewItem` predicate (repo 65-69) with the `updateMany` predicate (96-100). Both must carry the session org.
- **`Unstubbed external dependency: ...`:** you imported a new package into the service. Either stub it in `serviceFor` or keep the dependency behind a repository.
- **`Cannot resolve test source`:** the `@/` alias resolves against `aliasRoot`. This test passes `aliasRoot: root` (line 29), so `@/src/...` maps to `<repo>/src/...`.

## What this harness cannot show

The runner double never rolls back. Its `runInTransaction` just awaits the callback, so a thrown error after `decide` leaves the fake's `currentDecision` changed. A real `prisma.$transaction` would undo it. The harness also cannot show the SQL Prisma generates, row-lock behavior when two transactions update the same row, or route-level auth. A provider-backed follow-up would need two real concurrent transactions and an assertion that exactly one gets count 1. It would also need an injected `revokeGrant` failure, with an assertion that the item is still `PENDING` afterwards.

## Exercises

**Goal:** Add a seventh case where `access.revokeGrant` throws after a count-1 decide.
**Check:** The assertion expects `service.decideItem(...)` to reject with your error, and the trace equals `['find', 'decide', 'find', 'revoke']` with no `audit`. Then write one sentence explaining why the fake's `currentDecision` being `REVOKED` afterwards does **not** model production.

**Goal:** Prove the route-level note rule is not enforced in the service.
**Check:** Case 2 already passes `{ decision: 'REVOKED' }` with no `note` and reaches `decide`. Point to the line (`runtime-review-cycle.test.mjs:52`) and to the schema line that would have rejected it (`reviewSchemas.ts:23`).
