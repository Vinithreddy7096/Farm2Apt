# Phase 5 group buying, simulated payments, and fulfillment

The Phase 5 worktree starts at the Phase 4 checkpoint `e36b209`. Payments and notifications are simulated and only run where `APP_ENV` is `development` or `test`.

## Scope

| Area | Behavior |
| --- | --- |
| Campaigns | Procurement opens a campaign for an apartment's collection window with a minimum, a capacity, and a cutoff. A Celery beat sweep decides each campaign at its cutoff. Qualified campaigns keep paid orders and cancel unpaid ones. Missed or cancelled campaigns cancel every order, release its stock, and refund captured payments. A campaign cannot open where simulated payments are disabled. Cancelled and missed campaigns return the window to regular checkout. |
| Payments | Residents start one payment attempt per order. Signed provider events are idempotent and validated against the stored order. Captures that arrive after the cutoff, or after the window or membership becomes ineligible, are refunded. Refunds retry with backoff and move to Finance as exceptions after five attempts. The resident payment view reports `confirmation_pending` when the simulator has an outcome that has not been applied yet. |
| Fulfillment | The warehouse picks, packs, assigns a driver, and dispatches qualified, paid orders. Dispatch consumes the packed stock, releases the remainder, and refunds the short shipment immediately. A failed handoff refunds the rest of the order. Drivers only see their own stops. Coordinators only see handoffs for their assigned apartments. |
| Finance | Reconciliation compares Django records with the simulator's captures and refund receipts. Totals cover every payment. Payment rows load 100 at a time with a `before` cursor. Unresolved exceptions are always listed. |
| Notifications | Residents opt in. Delivery is recorded in a sandbox outbox with retries. |

The cutoff, payment, and notification sweeps log a failing record and continue, so one bad record cannot stop later work.

## Policy addendum (2026-12-07)

These rules apply the approved Phase 5 policy addendum, `docs/superpowers/plans/2026-12-07-phase-5-policy-addendum.md` in the planning folder.

| Rule | Tracker | Behavior | Tests in `backend/tests/test_phase5_policy.py` |
| --- | --- | --- | --- |
| Failed handoff keeps stock out of sellable inventory | FTA-19, FTA-21 | Dispatched stock stays consumed. The failure records a stock disposition per order line and lot in the handoff event and opens a `StockReturn` awaiting a decision. The refund covers the captured amount minus every existing refund intent, pending or settled, so a prior short-shipment or goodwill refund is never repeated. Warehouse staff record returned and restocked packs with a reason. A restock posts one `return_restock` movement on the traceable lot with actor, time, quantity, and reason. Restock cannot exceed what came back, and recall-restricted lots refuse restock. | `test_failed_handoff_*`, `test_*return*` |
| Resident self-service cancellation closes at cutoff | FTA-17, FTA-19 | `POST /api/v1/orders/<id>/cancel/` accepts the owner's cancellation only while the campaign is open and before `cutoff_at`, checked under the campaign lock. Exactly at cutoff and afterward it returns `409 cancellation_closed`, even if the cutoff sweep has not run. A replay with the same reason returns the accepted result. Orders report `cancellation.self_service_until`, `self_service_available`, and `cancelled_by`. Checkout shows the cutoff in IST, and the order hides the cancel action once it is unavailable. Procurement handles support exceptions before dispatch through the staff cancel endpoint with a required reason, recorded actor, and time. | `test_resident_*`, `test_self_service_*`, `test_support_*`, `test_regular_checkout_*` |
| Staff can cancel a qualified campaign before dispatch | FTA-17, FTA-19, FTA-21 | Procurement can cancel a qualified campaign with a reason when no order has dispatched. A `CampaignCancellation` row records the campaign, prior state, prior decision fields, actor, time, and reason. The campaign keeps its original `closed_at`, `closed_by`, and `captured_at_close`, and orders keep `qualified_at`. Cancellation and dispatch both lock the campaign first, so exactly one wins. Cancelled orders refund their outstanding captured balance and release reservations once. Resident notices go to the outbox in the same transaction and are delivered after commit. A late capture is refunded without reopening the campaign. | `test_qualified_campaign_*`, `test_dispatched_order_blocks_*`, `test_late_capture_*`, `test_dispatch_racing_*` |

Order cancellation now refunds only the captured balance not already covered by an earlier refund intent.

There is no separate Support or campaign-operations role. Procurement holds both permissions, as it already managed campaigns and staff order cancellation.

## Automated checks

Fresh results on 2026-12-07, after the policy addendum:

- 113 PostgreSQL-backed backend tests passed: the 96 baseline tests and 17 policy tests. The dispatch and cancellation race test passed five consecutive runs.
- `makemigrations --check` reported no changes after `campaigns.0002_campaigncancellation` and `fulfillment.0002_stockreturn`.
- TypeScript and the production build passed.
- Seven Phase 5 Playwright workspace tests passed against mocked API responses, including resident cancellation before and after cutoff, the warehouse return decision, and qualified campaign cancellation.

The backend tests ran from a local virtual environment against the Phase 5 Compose PostgreSQL, which creates its own test database. The running containers were not rebuilt.

## Full-stack walkthrough (2026-12-07)

The `web`, `worker`, and `frontend` images were rebuilt from this worktree and restarted as Compose project `farm2apt-phase5`. `migrate` applied `campaigns.0002_campaigncancellation`, `fulfillment.0002_stockreturn`, and the pending `payments.0002_alter_refund_reason`. The walkthrough used the seeded `procurement`, `resident`, `warehouse`, and `driver` accounts through the HTTP API on port 5177. Two campaigns shared the cutoff `2026-12-07T16:10:20Z`, and the Celery beat sweep made both cutoff decisions.

| Scenario | Records | Result |
| --- | --- | --- |
| Before-cutoff cancellation | Campaign 1, order 3 | The resident cancelled with `200`. The order reports `cancelled_by: resident`, the reservation was released, and one `order-cancelled` refund of ₹51 succeeded. A replay returned the identical response. |
| After-cutoff self-service cancellation | Campaign 1, order 4 | At cutoff, with the campaign still `open` before the sweep, the resident received `409 cancellation_closed`. The order stayed staged and reported `self_service_available: false`. |
| Qualified campaign cancelled before dispatch | Campaign 1 | The sweep qualified the campaign at 16:10:22. Procurement cancelled it with a reason, and a duplicate request returned the same `cancelled` result. The `CampaignCancellation` row kept the prior state, closing time, and captured count, and the campaign kept its original decision fields. Order 4 kept `qualified_at`, reports `cancelled_by: campaign`, and received one ₹51 refund. |
| Failed handoff after a short-shipment refund | Campaign 2, order 5 | One of two packs was dispatched. The ₹45 short-shipment refund succeeded before the handoff. The driver's failed handoff, replayed once, added a single ₹51 refund, so refunds total the ₹96 order. The failure event recorded lot 1, 0.500 kg, `awaiting_return`. Lot 1 availability did not change until warehouse restocked the returned pack. One `return_restock` movement of 0.500 kg recorded the warehouse actor, time, and reason, and a replay changed nothing. Lot 1 ended at 30.000 on hand and 29.500 available, matching its starting balance. |

The walkthrough found that orders cancelled by a campaign-wide decision were labelled `support`. They now report `campaign`, a test covers it, and the rebuilt stack shows the corrected label. Resident notices were not delivered because the seeded resident has not opted in.

## Tracker evidence

| Item | Evidence |
| --- | --- |
| FTA-17 Campaign and cutoff | Cutoff-enforced self-service cancellation, qualified campaign cancellation, and their tests and walkthrough scenarios above. |
| FTA-19 Refunds and reconciliation | Remaining-balance refunds after short shipment and failed handoff, refunds limited to the outstanding captured balance, and one refund per business key in the walkthrough. |
| FTA-21 Fulfillment and handoff | Failed handoff stock disposition, warehouse return decisions with audited restock, recall restriction, and dispatch serialized against campaign cancellation. |

## Hosted rehearsal preparation

Staging can now opt in to the sandbox payment simulator and notification outbox with `SANDBOX_INTEGRATIONS_ENABLED=1`. This works only when `APP_ENV=staging`, and Django refuses to start without a `SIMULATED_PAYMENT_WEBHOOK_SECRET` of at least 32 characters. Production never enables either sandbox. Three settings tests cover this, and the backend suite now has 116 passing tests.

`scripts/phase5_rehearsal.py` runs the four policy scenarios through the public API. It opts a test resident in to notifications first, then confirms the sandbox outbox delivers every expected notice. The staging runbook describes the hosted setup and run.

A local dry run against the rebuilt Compose stack on 2026-12-07 passed all 22 checks: campaigns 3 and 4, orders 6–8, and the Celery sweep deciding both cutoffs. The opted-in resident received seven notices, all `sent`: payment confirmed for orders 6–8, qualified and cancelled for order 7, and qualified and handoff failed for order 8.

The hosted rehearsal has not run. Staging still serves `main`, which predates Phases 2–5. It has no Celery worker or Redis, and its sandbox and migration settings are not configured.

## Remaining gates

- Deploy the Phase 5 revision to staging, add Redis and the worker, configure sandbox settings, apply migrations, provision the rehearsal accounts, and run the hosted rehearsal. See the [staging runbook](runbooks/staging.md).
- Before a live pilot, integrate and verify the real payment gateway and notification channel. Only the sandbox simulator and outbox exist today.
- Operations approval of the [returned stock quality runbook](runbooks/return-quality.md), including its quality criteria.
- A product decision on whether Support needs its own role. Procurement currently holds support exceptions and campaign cancellation.
