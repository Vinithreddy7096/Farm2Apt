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

## Hosted release preflight · December 8, 2026

The candidate is `72793d2da33fe38614068819ce3f5f775bb7244c`. It descends from `35c5869` and includes `scripts/phase5_rehearsal.py` from `34991be`. The branch `phase-7/production-hardening` exists locally. The remote branch was absent at preflight.

| Hosted check | Verified result or blocker |
| --- | --- |
| Vercel and Render boundary | The existing `farm2apt.vercel.app` alias is assigned to the Vercel Production deployment at `197de065ee27383f44af3b9df17345e61082bda6`. Its current repository rewrites forward API calls to `farm2apt-backend.onrender.com`. That Render service follows `main` with automatic deploys. Another Render web service, `farm2apt-api`, also follows `main`; its isolation from the existing app was not established. Use a separate staging frontend and backend with staging-only API routing before enabling the sandbox. |
| Worker and broker | Render listed no Farm2Apartment worker and no existing Key Value instance. One Starter worker and the proposed free staging broker and web service await provisioning approval. Create only one scheduler. |
| Staging database | Supabase project `farm2apt-staging` (`bgrzzkffpxeegrpqogcj`) runs PostgreSQL 17.12. Its Django ledger contains 38 entries. The Phase 6 and 7 application migrations are pending: `reporting.0001_initial`, `settlements.0001_initial`, and `operations.0001_initial`. |
| Runtime privileges | The existing runtime role cannot create in `farm2apt`, assume the migration role, or update, delete or truncate the checked inventory and fulfillment audit tables. It only has table-level INSERT on `accounts_user` and `django_session` and lacks many Phase 2–5 reads. Rehearsal needs a verified staging-only runtime role with workflow-specific grants and sequence use. Full runtime command verification is pending. |
| Data API | Neither `anon` nor `authenticated` has schema USAGE on `farm2apt`. A publishable-key request to the staging REST root returned HTTP 401 and required a secret API key. Confirm the actual Data API toggle in the staging project dashboard. |
| Rehearsal and reconciliation | Pending isolated app deployment, release credentials and grants, one healthy worker, and synthetic specimens. No hosted cutoffs, refunds, stock changes, settlements or deliveries were exercised in preflight. |
| Backup and restore, peak load, deployment rollback | Each is a separate hosted check and remains open. The existing local drills do not close them. |

The staging owner must approve the exact branch push, confirm the isolated hosting targets and spending limit, and make the staging release and runtime credentials available through the secret store. The release operator must confirm the Data API setting and pin both staging services before the rehearsal. FTA-28 and Production V1 remain **Hold**.
