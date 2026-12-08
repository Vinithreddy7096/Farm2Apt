# Phase 7 production hardening evidence

**Production V1 decision as of December 8, 2026 — Hold.** Phase 7 was built and verified locally from Phase 6 revision `35c5869`. Phase 6 and Phase 7 tables were absent when Supabase staging was checked. The Render service list showed the two Farm2Apartment web services and no Farm2Apartment background worker. Hosted sandbox acceptance and FTA-28 live acceptance remain open.

## FTA-29 · Access and audit

| Role | Access exercised locally | Boundary |
| --- | --- | --- |
| Resident | Own order and historical read, active membership for checkout and campaign access | Other resident orders, settlement and reports denied. Revocation blocks the next checkout |
| Supplier | Own settlement history | Other farmers' settlements and staff actions denied |
| Coordinator | Assigned apartment handoffs | Other apartment stops and Procurement dispositions denied |
| Warehouse | Receipt, dispatch and audited return quality | Finance and Procurement support mutations denied |
| Driver | Assigned stop updates | Other driver stops and Procurement dispositions denied |
| Procurement | Residents' pilot order trace and append-only dispositions | Finance settlements and payout registration denied. Role removal applies on next request |
| Finance | Reconciliation, payout reference, settlements and pilot reports | Procurement dispositions denied. Role removal applies on next request |

The recovered local database used a temporary restricted PostgreSQL role to exercise real Django reads, sessions, support inserts and sequence use, and heartbeat column updates. Attempts at DDL, audit update/delete/truncate, and account staff flag updates failed with PostgreSQL permission errors. The temporary role was removed. Hosted runtime and release-role grants and the Data API setting still need independent verification. Handoff proof is restricted database text. There is no proof media store to restore for this revision.

## FTA-30 · Recovery

Approved local targets were 30 minutes recovery time and 24 hours recovery point. The synthetic source was frozen during a PostgreSQL 17 custom-format export. The snapshot cutoff was December 8 at 11:35:31 a.m. Eastern. Restore and validation took **1.52 seconds** from the start of the isolated restore. Snapshot age at restore start was **0.23 seconds** and the frozen fixture had no observed record loss.

The source and recovered digest matched across one order, one capture, two refunds, one lot, one settlement, one payable and one fulfillment record. The recovered lot reconciled to its movement ledger and active reservations. The payout reference and database-text handoff proof were present. Workers and external integrations stayed disconnected from the recovery database during restore. The small local timings do not establish hosted recovery capacity. Confirm the selected Supabase plan and run an isolated hosted exercise before launch. [Backup and restore runbook](runbooks/backup-restore.md)

## FTA-31 · Jobs and alerts

- A child worker process was terminated before and after the simulated refund receipt commit. The pre-commit work rolled back. The committed receipt survived and duplicate sweeps resolved the refund once. Existing tests verified that a failing payment step does not stop later records within its selected batch. Persistent failures can fill an oldest-first batch, so backlog age still requires attention even if task heartbeats advance.
- The isolated Celery and Redis drill detected an overdue refund and missing heartbeats before the worker recovered. It drained the pending refund and preserved exactly two existing simulated provider receipts. Stopping Redis made the broker probe report unavailable. After restarting Redis, all three scheduled task heartbeats advanced.
- The authenticated health panel exposes the broker, worker ages and backlog counts. It flags paid, qualified overdue orders before and after pick. Provisional worker and backlog thresholds are 60 and 300 seconds. Engineering owns worker and broker alerts. Finance owns payment and refund exceptions. Warehouse and Procurement own fulfillment and support escalations. The drill checked signals by polling. Named responders, automatic alert delivery and threshold acceptance remain open. [Incident response runbook](runbooks/incident-response.md)

## FTA-32 · Support and delivery exceptions

Procurement can trace a resident order from its lot and packed quantities through handoff proof, audit records, payment events and refunds. It can append a reasoned disposition with a replay-safe request key. Other roles cannot access the Procurement trace. The Stitch review used synthetic screen `d55ea4b07fc3447aae293f9c2cf1227a` in project `6916368455980354100`. Playwright exercised the trace, escalation and degraded operations panel.

The PostgreSQL suite verified that a short shipment followed by failed handoff refunds only the remaining amount. Unsellable stock stays unavailable until Warehouse makes a separately audited return-quality decision. Operations approval and named escalation contacts for real use remain pending.

## FTA-33 · Release, contention and rollback

- **130 PostgreSQL tests and 30 Playwright tests passed.** Django migration consistency, frontend typecheck and production build passed.
- The approved local, loopback PostgreSQL test profile submitted 12 concurrent checkout attempts for two available packs. Two succeeded and ten returned `stock_unavailable`. The two winning order lines owned exactly the two active reservations, totaling four kilograms. The isolated run measured 39.3 attempts per second, 155.5 ms median and 197.0 ms maximum request latency, with 13 sampled PostgreSQL sessions. Hosted peak capacity remains unverified.
- The compatible rollback exercise applied Phase 7 migrations to the recovered Phase 6 database, then ran the Phase 6 backend against the upgraded schema. Health, Finance settlement and reporting, and resident history passed. This verified schema compatibility locally. Hosted deploy and rollback verification remain open.
- Checkout pause blocked new quotes and placements while retaining exact replays, history and reconciliation. Normal checkout resumed when the flag was cleared. The hosted Phase 5 worker-driven rehearsal and Phase 6 role and reconciliation smoke remain open.

## FTA-34 and FTA-35 · Operating gate and handoff

The local missed-minimum cycle refunded the resident's **18,500 paise**. Finance booked and approved the separate **18,000 paise** produce payable. The report returned zero settlement variance and **18,000 paise unpaid**. No payout was sent.

| Outstanding gate | Responsible role |
| --- | --- |
| Phase 6 and 7 deployment, runtime grants, Data API check, hosted backup, worker and sandbox evidence | Staging owner and Engineering |
| Gateway onboarding, real integration evidence and settlement sign-off | Finance and Engineering |
| Applicable approvals, trained responders, approved returns, supplier fallback, staffed apartment and coordinator coverage | Operations and Community |
| Live sample and threshold approval, named sign-offs, alert routes and next review date | Product, Engineering, Operations and Finance |

Phase 8 can use this revision and the recovery, incident and staging runbooks for engineering follow-up. Live buying stays on Hold until the required evidence and sign-offs are recorded. [Staging runbook](runbooks/staging.md)
