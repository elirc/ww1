# WW1 review-cycle CRUD lab

WW1 ("Workforce Access Ops", `package.json:2`) is a small Next.js 15 + Prisma 6 + PostgreSQL app that combines employer-of-record records (workers, contracts, compliance tasks) with access governance (bundles, grant requests, grants, certification review cycles). This course follows one bounded change in the review-cycle decision path, then uses that change as a lens for reviewing the rest of the codebase.

## The change in one paragraph

Before the change, `reviewCycleRepository.decideItem` called `reviewItem.update({ where: { id } })`, so the write used the item id alone (see [the snapshot](snapshots/src/repositories/reviewCycleRepository.ts)). The current repository (`src/repositories/reviewCycleRepository.ts:82-103`) calls `updateMany` with `organizationId`, `id`, and `decision: "PENDING"` in the predicate. The service (`src/services/reviewCycleService.ts:114-128`) treats any count other than one as HTTP 409, and it does that before it re-reads the item, revokes the grant, or writes audit. That is a compare-and-set at the database boundary. It does not serialize every caller, and it does not guard the parent cycle's `OPEN` status (more on that in chapter 06).

## Where to start

1. [The service](../src/services/reviewCycleService.ts): `decideItem` at lines 84-164.
2. [The repository](../src/repositories/reviewCycleRepository.ts): `findReviewItem` at 63-80 and `decideItem` at 82-103.
3. [The runtime lab](../tests/runtime-review-cycle.test.mjs): six `node:test` cases that load the real TypeScript service through `tests/helpers/load-typescript.mjs`.
4. [The route](../app/api/review-cycles/[cycleId]/items/[itemId]/decision/route.ts): session, permission, schema, then service.
5. The exact pre-change files are in [snapshots](snapshots/).

## Layer map

| Layer | Owns | Example in this repo |
|---|---|---|
| Route (`app/api/**/route.ts`) | session, permission, Zod parse, serialization | decision route lines 22-31 |
| Service (`src/services/*`) | policy checks, transaction ordering, audit | `reviewCycleService.ts:94-163` |
| Repository (`src/repositories/*`) | Prisma query shapes and tenant predicates | `reviewCycleRepository.ts:95-102` |
| Transaction runner (`src/lib/db/transaction.ts`) | `prisma.$transaction` boundary, swappable in tests | lines 21-25 |
| Error mapping (`src/lib/http/route.ts`) | `ZodError` to 422, `HttpError` to its status, everything else to 500 | lines 32-59 |

## How to use the chapters

- 01 maps the files and who owns what.
- 02 explains the concepts: compare-and-set, tenant predicates, and why a count is not a commit receipt.
- 03 walks the diff line by line.
- 04 covers the test harness and how to debug a failing trace.
- 05 has graded exercises. Each one has a **Goal** and a **Check** you can observe.
- 06 has solutions plus a senior-review findings list for the whole repo.
- 07 is a prediction table you fill in before you read the test.
- VERIFICATION.md lists what has and has not been executed.

## Running the lab

The suggested command, from the repo root, is:

```text
node --experimental-vm-modules --test tests/runtime-review-cycle.test.mjs
```

The loader imports `stripTypeScriptTypes` from `node:module` (`tests/helpers/load-typescript.mjs:6`), so you need a Node version that exports it. The lab runs production TypeScript against explicit boundary doubles. It does not open a Prisma connection. The repo also has four Vitest files under `tests/` (`npm test` runs `vitest run`, `package.json:10`). The `.mjs` lab is not a Vitest file. Read VERIFICATION.md before calling any of this a complete concurrency proof. That file also lists which results were recorded by the original Astra run and which were never executed.

## Prerequisites you should already have

- Reading a Prisma `where` clause and knowing the difference between `update` (unique key only, throws if missing) and `updateMany` (any filter, returns `{ count }`).
- Knowing that a Next.js App Router route exports `GET`/`POST` functions and gets dynamic params from `context.params` (a Promise in this codebase, see the decision route at line 20).
- Basic familiarity with what a database transaction does on failure.
