# Phase 8 stabilization and expansion evidence

**Expansion decision as of December 8, 2026 — Hold.** FTA-28 and Production V1 also remain **Hold**. The engineering baseline is `72793d2da33fe38614068819ce3f5f775bb7244c`. A fresh local run repeated Phase 7's 130 PostgreSQL and 30 Playwright passes. The existing Phase 7 hosted preflight is carried forward in this worktree. [Phase 7 evidence](phase-7-evidence.md)

## FTA-36 · Operations stabilization

An opted-in synthetic notice and a 100 paise synthetic refund were due and intentionally backlogged. The operations panel's pending-refund and pending-notice signals both fired in the service test. A forced gateway timeout and notice transport error each produced one retry. Replaying the sweeps delivered the notice, reconciled the refund with one simulator receipt, and left zero outstanding refund paise.

A separate loopback Docker exercise started with no worker and broker, one overdue refund, and one opted-in due notice. The snapshot showed broker, worker and both backlog alerts. A single local Redis and Celery beat/worker recovered both records, advanced all three task heartbeats and left zero queued refunds or notices and one simulated refund receipt. Finance owns refund reconciliation, Engineering owns worker recovery, and Procurement owns resident notice escalation. Named responders and automatic alert delivery are still open.

Read-only Supabase staging inspection found 38 recorded Django migrations and no Phase 6 or 7 migrations. The carried-forward preflight identifies a production-class Vercel alias and no isolated hosted worker route. Hosted web revision and role smoke, runtime grant verification, and hosted worker rehearsal remain open. Phase 8 made no hosted changes.

## FTA-37 · Unit economics and demand

Finance's report supports apartment and synthetic/real selectors while keeping a single cycle per report. The delivery window and cutoff come from the selected campaign. Comparable packs retain product, unit and pack-size snapshots. Orders and payment events follow their campaign, and receipts follow their explicit cycle links. Late confirmed refunds can still reconcile against their originating campaign.

| Local evidence | Captured | Successful refunds | Net | Procurement accrual | Other variable costs | Contribution |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Partial order delivered | 36,500 | 18,000 | 18,500 | 18,000 | Packing 100, payment 50, delivery 500 | −150 paise per completed order |
| Missed minimum | 18,500 | 18,500 | 0 | 18,000 approved and unpaid | Packing 100, payment 50, delivery 500 | Unavailable with zero completed orders |

The partial-delivery fixture discarded 1.500 of 6.000 received kg. Already-accrued produce cost was counted once. The wastage measure is physical quantity and does not create another procurement charge. Payout status stays separate from accrual. The missed-minimum report retained zero settlement variance and 18,000 paise unpaid. Phase 8 initiated no real payout.

Finance records reviewed shared packing, payment and delivery cost splits in each cycle's integer-paise fields. The second-apartment fixture splits a 400 paise delivery cost into 150 and 250. Both reports stay provisional when a receipt feeds multiple campaigns. The linked receipt ledger identifies unallocated costs, and contribution is unavailable until procurement and other cost inputs are complete. The report counts discarded returns across all dispatches from the linked lot so the wastage numerator and denominator use the same receipt scope. Unreconciled payments remain provisional. Unauthorized roles and mismatched apartment or cycle kinds were denied.

The dashboard refinement used Stitch project `6916368455980354100`, screen `de772d2244544b348c8052101de43f91`. It shows apartment, source revenue and costs, and shared-receipt exceptions in the existing Finance workspace.

## FTA-38 · Second apartment

The local rehearsal used two synthetic apartments, two active collection windows staggered by 30 minutes, two coordinators, one shared 4 kg accepted lot and two comparable 2 kg packs. Both residents could quote their own campaign. A separate contention run raced three valid, prequoted placements across the two campaigns. Two succeeded and a third returned a stock conflict, leaving exactly two active reservations. The first resident could not quote the second apartment, and each coordinator could see only the assigned handoff.

The first apartment collected one pack. The second handoff failed and received an 18,500 paise refund. In the approved-return run, Warehouse cleared one 2 kg pack for restock, leaving 2 kg on hand and no reservations. In the quality-rejected run it discarded the same quantity and the originating receipt showed an additional 2 kg of wastage. Both opted-in residents received three simulator notices each. Finance booked one 18,000 paise settlement with zero variance and left it unpaid. Each report counted only its own order.

The automated rerun took 0.97 seconds with controlled time and local fixtures. Its fixture identifiers were apartments 5 and 6, cycles 3 and 4, orders 4 and 3, and lot 3. It modeled one Procurement role, one Warehouse role, one driver, two coordinators and one Finance reviewer. Human staffing time, a live primary/fallback roster and hub and slot throughput were not measured. [Onboarding runbook](runbooks/community-onboarding.md)

## FTA-39 · Decision and release gates

The engineering sample was one order per apartment. The synthetic checks required no oversell or cross-scope data, a full refund for the failed handoff, an audited return, opted-in notices and zero settlement variance. All checks passed. This sample does not supply live thresholds, a live minimum sample or evidence of positive contribution. The negative synthetic contribution and unallocated shared procurement prevent an expansion case from being inferred.

| Gate | Owner | Status |
| --- | --- | --- |
| Isolated staging deploy and grants, broker and worker, hosted rehearsal, recovery and rollback | Staging owner and Engineering | Open. Hosted worker and broker deferred |
| Real payment and notification verification, funding, allocation and settlement approval | Finance and Engineering | Open |
| Return quality, primary and fallback capacity, hub staffing, staffed windows and coordinator readiness | Operations and Community | Open |
| Live pilot measurements, approved minimum sample and thresholds, named sign-offs, next decision date | Product, Operations, Finance and Engineering | Open |

The next decision review is pending named owners and receipt of required hosted and live evidence. Keep synthetic work separate from live acceptance.

## FTA-40 · Future planning

| Rank | Work | Readiness and measurement |
| --- | --- | --- |
| 1 | Demand forecast by apartment, window and comparable pack | Orders, cancellations and fulfillment are present. Need repeated date-stamped demand and stockout observations. Compare a forecast with a trailing comparable-window median using holdout absolute pack error and stockout rate. |
| 2 | Route and stop sequencing | Windows and completion times are available. Need consented, access-controlled geocodes, drive-time observations, capacity and stop durations. Compare a planner with the approved current ordering on lateness and route minutes. |
| 3 | Optional LangGraph-assisted exception triage | Support dispositions and audited events exist. Need an anonymized labeled set and reviewer rubric. Compare with a static decision table on correct ownership, escalation recall and unresolved cases. Keep action approval with staff. |

Proposed experiment after enough real cycles are approved and captured: replay the next four comparable windows per apartment against the median baseline. A provisional success criterion is at least 10% lower absolute pack error without increasing stockouts. Record stockout-censored demand separately. Retain apartment-level aggregates and keep personal addresses, proof and private payouts out of model inputs.

## Verification commands

The local backend used Django's test settings with loopback PostgreSQL 17. The browser runner used the Phase 8 Vite app with a local synthetic fixture database. The worker drill used an isolated PostgreSQL database, Redis and one Celery worker with beat. No hosted benchmark or deployment was part of these commands.

**135 PostgreSQL tests and 31 Playwright tests passed.** Migration consistency and application, frontend typecheck and build also passed. Phase 8 introduced no schema migrations.

| Working directory | Checks |
| --- | --- |
| `backend/` | `python -m pytest -q`, `python manage.py makemigrations --check --dry-run`, `python manage.py migrate --check` |
| `frontend/` | `npm run typecheck`, `npm run build`, `npx playwright test --workers=2` |
| Local worker fixture | Query the operations snapshot before the worker starts and after the refund and opted-in notice drain. Verify one durable refund receipt, one sent notice and all three heartbeats |
