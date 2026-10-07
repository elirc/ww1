# Verification and limits

This page separates three kinds of claim: what the original Astra run **recorded**, what this documentation revision **read** in the source, and what has **never been executed**.

## 1. Recorded by the original Astra run (not re-run for this revision)

[evidence/results.json](evidence/results.json) records one check:

- command `node --experimental-vm-modules --test tests/runtime-review-cycle.test.mjs`
- started `2026-09-22T03:00:23Z`, finished after 7.87 s, `exitCode: 0`, `passed: true`, `executedTests: 6`
- `cwd` was a staging directory on the author's machine (`...\astra-remaining-improvements\stage\5007ac6ecdec`), not this clone

The JSON names a log file, `crud-b05-astra-runtime.log`, but that log is **not committed** in this clone. Only `evidence/results.json` is tracked under `astraupskill/evidence/`. Earlier versions of these chapters linked to the log; those links are broken here. Treat the pass result as the author's record, not as something you have seen.

The JSON also records three limits, which still apply:

1. The six cases run the real review service, the real `HttpError`, and the changed repository predicate builder, with explicit doubles for the database, transaction, and repositories. No Prisma provider ran, and nothing ran concurrently.
2. The conditional write guards organization, item id, and `PENDING`, but not the review cycle's `OPEN` status.
3. The normal application typecheck and provider-backed integration were not run after dependency cleanup.

## 2. Confirmed by reading this clone (2026-10 documentation pass)

These are static facts you can check yourself with an editor:

- `src/repositories/reviewCycleRepository.ts:95-102` uses `updateMany` with `{ organizationId, id: itemId, decision: "PENDING" }`.
- `src/services/reviewCycleService.ts:126-128` throws 409 when `transition.count !== 1`. That throw comes before the re-read (130-139), the revocation (141-148), and the audit (150-160).
- `git diff --no-index` between `astraupskill/snapshots/...` and `src/...` shows only the changes described in chapter 03 (repository: 5 insertions, 2 deletions).
- `tests/runtime-review-cycle.test.mjs` contains six `test(...)` calls (lines 39, 49, 56, 63, 69, 76) and stubs every service dependency except `@/src/lib/http/errors`.
- `tests/helpers/load-typescript.mjs:6` imports `stripTypeScriptTypes` from `node:module`, so the lab needs a Node release that exports it.

## 3. Never executed by anyone, as far as this repo records

- `npm test` (Vitest) over `tests/auth`, `tests/repositories`, `tests/services`, and `tests/validation`. No evidence of a run is committed.
- `next build`, `tsc`, or `next lint`.
- `prisma migrate dev`. The repo has **no** `prisma/migrations/` directory, so a fresh database needs `prisma db push` or a first migration. Then `prisma/seed.ts` (run via `npm run prisma:seed`, `package.json:14`).
- Any HTTP call against the running app. The route-level outcomes in chapter 07 Table C come from reading code.
- Two concurrent reviewer transactions against PostgreSQL.
- Rollback of the decision after a real `revokeGrant` failure.

## What would close the gaps

1. Run the six-case lab locally, and keep the log next to `results.json` so the link resolves.
2. Run `npm test` and record the four Vitest results.
3. Add a provider-backed test: two transactions decide the same item, and exactly one sees count 1.
4. Add a provider-backed rollback test: `revokeGrant` throws, and the item is still `PENDING` afterwards.
5. Add route tests for the 401/403/422/404/409 rows in chapter 07 Table C, including the "no headers authenticates as ORG_OWNER" behavior from chapter 06 finding 1.

Any deployment should run the normal typecheck and provider-backed tests before release.
