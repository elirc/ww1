# Graduated practice

**Level 1, trace reading.** Given a pending item and a `CERTIFIED` request, predict the repository predicates, returned count, and audit action. Then explain why no grant revocation occurs. Check your answer against the service and repository source.

**Level 2, stale writer.** Two workers read `PENDING`. Worker A returns count one and records `CERTIFIED`. Worker B returns count zero. List every operation B must avoid. Include the response status and the reason an audit row for B would be misleading.

**Level 3, tenant boundary.** A caller has `organizationId = org-a` but supplies an item belonging to `org-b`. Identify the read predicate and the write predicate that must both exclude the item. Explain why filtering only in the service is insufficient.

**Level 4, failure ordering.** The decision succeeds, grant revocation throws, and the transaction runner rejects. Predict which durable writes should remain after rollback and which fake call records should appear before the rejection. State one provider-level test needed to validate your prediction.

**Level 5, design review.** Propose an API for bulk decisions without duplicating this state machine. Your proposal must preserve per-item conflict reporting, avoid partial entitlement changes unless explicitly designed, and retain actor and organization fields in every audit row. Write a short review comment naming the tradeoff between one large transaction and independently retriable items.