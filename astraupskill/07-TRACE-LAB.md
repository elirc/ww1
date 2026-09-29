# Trace lab

Use this table as a prediction exercise. The `db` value is the transaction client supplied by the runner.

| Scenario | Service read | Conditional write | Later calls | Result |
|---|---|---|---|---|
| Revoke pending item | `find(org, cycle, item)` returns OPEN/PENDING | count 1 with `org,id,PENDING` | re-find, revoke, audit | REVOKED |
| Competing writer lost | same stale read | count 0 | none after decide | HTTP 409 |
| Closed cycle | find returns CLOSED | no call | none | HTTP 409 |

For the first row, predict the metadata: cycle id and grant id identify the audit event, while actor and organization come from the session. For the second, note that a stale item object is not evidence of success; the database count is the decisive observation. For the third, the transition check protects the repository from an invalid call even though the repository itself also has a pending predicate.

Run [runtime-review-cycle.test.mjs](../tests/runtime-review-cycle.test.mjs) and compare its recorded call arrays with the table. Then add a temporary assertion that all repository operations receive `name: transaction`; remove it only if the service intentionally permits a nontransactional read. The trace proves control flow and boundary arguments. It cannot prove two real clients interleave exactly as hypothesized, nor can it prove provider-specific row-count semantics.