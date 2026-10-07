# Worked change: make the decision a compare-and-set

## Before

The snapshot at [snapshots/src/repositories/reviewCycleRepository.ts](snapshots/src/repositories/reviewCycleRepository.ts) shows the original write:

```ts
return db.reviewItem.update({
  where: {
    // The tenant check already happened in findReviewItem(); update() can only use the unique id.
    id: itemId,
  },
  data: input,
});
```

The [service snapshot](snapshots/src/services/reviewCycleService.ts) assigned that result straight to `updatedItem` and returned it. Two consequences follow:

1. `update` returns the row whatever `decision` held before. The service had no way to find out that another transaction had decided first. It then revoked the grant and wrote an audit event based on its own stale read.
2. `update` without `include` returns a bare `ReviewItem` row. The returned shape therefore lacked the `accessGrant` relation that `findReviewItem` loads.

## After

Repository (`src/repositories/reviewCycleRepository.ts:93-102`):

```ts
// Keep the state transition conditional at the database boundary. The service's
// earlier read is advisory; another transaction may decide this item first.
return db.reviewItem.updateMany({
  where: { organizationId, id: itemId, decision: "PENDING" },
  data: input,
});
```

Service (`src/services/reviewCycleService.ts:114-139`):

```ts
const transition = await deps.reviewCycleRepository.decideItem(db, org, item.id, { ... });
if (transition.count !== 1) {
  throw new HttpError(409, "Review item was already decided.");
}
const updatedItem = await deps.reviewCycleRepository.findReviewItem(db, org, cycleId, itemId);
if (!updatedItem) {
  throw new HttpError(404, "Review item not found after decision.");
}
```

You can reproduce the whole diff yourself:

```text
git diff --no-index astraupskill/snapshots/src/repositories/reviewCycleRepository.ts src/repositories/reviewCycleRepository.ts
git diff --no-index astraupskill/snapshots/src/services/reviewCycleService.ts src/services/reviewCycleService.ts
```

The repository diff is 5 insertions and 2 deletions. The service diff replaces the `updatedItem =` assignment with `transition =` and adds the 15 lines shown above. Nothing else in either file changed.

## Line-by-line reasoning

| Line(s) | What it does | Why it is placed there |
|---|---|---|
| repo 95 `updateMany` | lets the predicate use non-unique columns | `update` accepts only unique-key filters (`where: { id }`) |
| repo 97 `organizationId` | tenant predicate at write time | the old comment relied on the earlier read for the tenant check |
| repo 99 `decision: "PENDING"` | the "compare" in compare-and-set | the only predicate that settles a race |
| svc 126-128 | zero count becomes 409 | must come before any side effect |
| svc 130-135 | re-read through the same `db` | response reflects stored state and includes `accessGrant` |
| svc 137-139 | defensive 404 | nearly unreachable inside one transaction, but it narrows the type |
| svc 141-148 | revoke only after winning | entitlement change cannot follow a lost race |
| svc 150-160 | audit last | history describes a transition that actually matched |

## What the route sees

The route (`decision/route.ts:28-29`) returns `jsonOk({ reviewItem })`. After the change, `reviewItem` is the re-read row with `reviewCycle` and `accessGrant` (plus its `worker` and `bundle`) included, because `findReviewItem` includes them (`reviewCycleRepository.ts:70-78`). The hook `useDecideReviewItem` types the response as `{ reviewItem: { id: string; decision: string } }` (`src/hooks/useReviewCycles.ts:65`). It ignores the payload anyway and just invalidates `["review-cycles"]` (line 76). So the shape change is backward compatible for this client.

## What the change deliberately does not do

- It does not add a bulk API, a retry policy, or a database-specific isolation level.
- It does not make the cycle status (`OPEN`) part of the atomic predicate. A nested condition on the relation would be needed, and Prisma's `updateMany` cannot filter on a relation in the same statement here without a raw query or a second guarded update on the cycle.
- It does not distinguish "already decided" from "not found" in the zero-count branch.
- It does not touch the other unguarded writes in `accessRequestRepository.ts` (`expireGrant`, `revokeGrant`, `updateGrantRequestApproval`, `markGrantRequestProvisioned`).

## Exercise: replay the change on a sibling

**Goal:** Apply the same compare-and-set pattern to `accessRequestRepository.expireGrant` (lines 148-158) so that a grant already `REVOKED` by a review is not overwritten to `EXPIRED`.
**Check:** Your version (1) uses `updateMany` with `{ organizationId, id: grantId, status: "ACTIVE" }`, (2) makes `expireTemporaryGrants` (`accessRequestService.ts:181-201`) skip the audit insert and the `results.push` when the count is 0, and (3) leaves `expiredCount` at 0 when you feed it a double that returns `{ count: 0 }`. Write the double in the style of `tests/runtime-review-cycle.test.mjs:9-26`. Note that `expireGrant` currently ignores its `organizationId` argument, so your change also starts using a parameter that has always been passed in.
