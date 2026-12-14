# Verified collection implementation plan

The [approved design](../specs/2026-12-14-verified-collection-design.md) defines driver drop-off as the custody prerequisite for coordinator collection.

- Add the feature flag, credential digests, persistent attempt budgets and receipt model. Reuse paid and qualified order checks for resident-only credential issuance.
- Add driver drop-off and coordinator verification to fulfillment. Serialize both paths through the order lock and recheck current coordinator assignment and apartment approval. Commit consumption, audit event and notification with the delivered transition.
- Extend resident order details with the collection pass. Extend the staff workspace with six-digit PIN entry, camera scanning where supported and a manual fallback.
- Verify concurrent requests against PostgreSQL. Exercise the real driver, resident and coordinator browser flow, preserve legacy and failure-path tests, and record migration and rollout evidence.
