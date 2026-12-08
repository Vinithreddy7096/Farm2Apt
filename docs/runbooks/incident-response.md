# Incident response and checkout pause

The release operator coordinates incidents. Procurement owns order support, Finance owns money reconciliation, Warehouse owns stock and return quality, and Engineering owns application and worker recovery. Assign named primary and backup responders before activating alert routing.

## Detect and triage

The Procurement Operations health panel and authenticated `GET /api/v1/staff/operations-health/` show broker reachability, task completion ages and backlog counts. HTTP 503 carries a degraded snapshot to authorized staff. App readiness is independent. The provisional defaults are 60 seconds without a task heartbeat and 300 seconds for a backlog. Payment, refund and notice exceptions are visible immediately.

| Signal | First responder | Action |
| --- | --- | --- |
| Broker unreachable, missing heartbeat or overdue cutoff | Engineering | Restore connectivity and verify one scheduler |
| Pending refund or unreconciled capture | Finance | Compare provider evidence and internal state before a retry |
| Failed notice | Engineering and Procurement | Check opt-in and provider outcome before retry |
| Stuck fulfillment, unsafe stock or rejected return | Warehouse and Procurement | Trace dispatch, restrict affected lots and record a separate return-quality decision |
| Failed handoff, shortage or dispute | Procurement | Review packed counts, proof and audit, record a disposition and escalate funds to Finance |
| Possible access incident | Engineering and Operations | Pause checkout if data exposure or integrity is unresolved, and preserve restricted evidence |

## Pause and recover

1. The release operator sets `CHECKOUT_PAUSED=1` on the backend and deploys the compatible configuration. Use the pause for unresolved money or stock discrepancies, an access incident or critical worker failure. New quotes and placements return HTTP 503. Existing orders, exact replays and reconciliation stay available.
2. Record timestamps, release revision, backlog counts and responder. Keep customer details, handoff proof, credentials and raw provider payloads out of alerts and shared incident messages.
3. Confirm the rollback build tolerates the applied schema. Keep the pause at ingress if the previous build lacks the flag, or use its existing checkout switch where applicable. Stop scheduling, allow worker shutdown, switch the build and restart exactly one scheduler. For incompatible schema use forward recovery or an isolated restore.
4. Verify backlog recovery, inventory and payment balances, stable refund keys, opt-in notices and role boundaries. Reopen after Operations, Finance and Engineering agree the trigger has cleared and a synthetic checkout succeeds.
