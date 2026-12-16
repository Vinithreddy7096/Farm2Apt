# Farm2Apt Phase 10 — In-App Notification Center Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Use test-driven-development and verification-before-completion. Read the repository's AGENTS.md before editing.

**Goal:** Give all eight authenticated Farm2Apt workspaces a secure, persistent notification inbox with unread counts, action-oriented updates, and read controls, entirely within Farm2Apt.

**Architecture:** Extend the existing Django notifications app with a separate database-backed inbox, published within the same transaction as committed business transitions. The legacy sandbox delivery queue remains isolated. React's shared authenticated workspace shell hosts the inbox; it uses the existing session/CSRF API and lightweight polling rather than external messaging or a new infrastructure component.

**Tech Stack:** Existing Django/DRF, PostgreSQL, pytest, Python 3.14, React 19, TypeScript, Vite, Playwright, GitHub Actions; no new dependencies required.

**Spec:** The proposed implementation design is embedded in this document (§1). Copy this file into the repo as `docs/superpowers/plans/2026-12-16-phase-10-in-app-notifications.md` before execution. Treat the current checkout as authoritative if any paths or behavior have since changed.

**Reviewed Git baseline:** [243c5b04bfcf57d9f48210b7da3bbb702ac88cb8](https://github.com/Vinithreddy7096/Farm2Apt/commit/243c5b04bfcf57d9f48210b7da3bbb702ac88cb8), December 14, 2026. The preceding review found successful [CI](https://github.com/Vinithreddy7096/Farm2Apt/actions/runs/49366838867). This is a plan, not an executed implementation or a fresh test result.

## Global constraints

- No new external integrations: no SMS, SMTP/email, WhatsApp, push provider, Firebase, Twilio, SendGrid, new queues, WebSockets or new scheduled services. Existing Auth0 and Razorpay pathways stay intact.
- Farmers transact with Farm2Apt procurement, not apartment residents. Never disclose resident contact details or apartment orders to farmers, or farmer payout data to residents.
- Preserve Phase 9 collection, verified QR/PIN behavior, driver workflows, payment state machines and legacy simulated notifications.
- Do not expose OTPs, collection codes, QR token/secret, payment gateway identifiers, phone/email, bank data, document contents, addresses, free-form incident text or authentication credentials in inbox rows, API responses, logs, or links.
- Server-derived recipients, templates, event keys, workspace destinations and access checks only; no client endpoint to send or fabricate an event.
- Use additive migrations; no historical backfill, no deletion or rewrite of old notifications, no production seed, no live flag or deployment changes.
- Kill switch: `IN_APP_NOTIFICATIONS=0` by default in every environment; explicitly enable via `IN_APP_NOTIFICATIONS=1` for local/test/staging verification. Do not enable live without approval.
- UI uses existing style, shared workspace navigation, accessible controls, and a 320px minimum test viewport. No redesign of existing screens.
- All persisted timestamps UTC; display in India locale/time zone (Asia/Kolkata), consistent with existing formatting where available.
- No user-facing claim that an actual payment, refund or payout happened unless the appropriate committed state supports it; simulated payment/refund copy explicitly says “Simulated”.
- No dependency upgrades or unsolicited refactors. Tests first, focused commits, no push/deploy unless the user explicitly requests it.

## Review focus

- A resident leaves an apartment or a driver is reassigned: previously visible notices become inaccessible, including in counts and read endpoints. Test in Tasks 2 and 4.
- Replay, concurrent calls, rollback and repeated legitimate transitions: exactly one row per business occurrence and recipient, never a phantom on rollback. Test in Tasks 1, 3 and 4.
- An old sandbox record or a simulated payment must never look like a live financial notice. Test in Tasks 1 and 3.
- A new notice arrives while “Mark all as read” executes or the inbox loads another page: never mark new unseen notices or skip older rows. Test in Tasks 2 and 5.
- Logout/account switch, expired session, disabled flag, temporary network errors: no stale account data, no misleading zero and no polling flood. Test in Task 5.

---

## 1. Product / design specification

### 1.1 Pilot outcomes

| Workspace | Useful first-release notifications |
|---|---|
| Resident | Payment confirmed, campaign outcome, incomplete payment, dispatch, ready for collection, completed/failed handoff, confirmed refund |
| Farmer | Purchase order issued, pickup assignment, payout recorded |
| Apartment operator | New apartment join request |
| Coordinator | Verified building drop-off ready for collection |
| Procurement | Driver incident requires review |
| Warehouse | Inbound farm pickup dropped at hub |
| Driver | Farm pickup assigned, outbound delivery dispatched |
| Finance | Settlement approved awaiting recorded payout |

Provide one account inbox, combining only authorized roles. Each notice is labelled by role. A multi-role user sees role-specific entries in a single list; unread count counts visible entries. The inbox is a convenience, never a replacement for the existing dashboard/task queues or business state.

### 1.2 User experience

- Shared workspace header “Notifications” bell/button; unread total, capped visually at 99+; accessible label includes actual count.
- Open an accessible drawer on desktop and full-width panel on mobile. Header “Notifications”, “All” / “Unread” filters, “Mark all as read”, preference toggle “Routine updates”, close control. Initial load 25 items; “Load more” for subsequent pages.
- Each item shows title, concise message, role label, timestamp, unread indicator, “Mark as read” and “Open workspace”. Do not mark on render. A successful explicit mark or successful click of “Open workspace” marks the item; on mark failure remain in inbox and offer retry.
- Navigate through the existing workspace `open(role)` routine and existing `workspacePath(role)` mapping. Display a safe record reference in the row where permitted. Do not invent nested URLs: Phase 10 baseline opens the authorized existing workspace, not arbitrary entity deep links. Keep browser back/forward functioning; optionally use verified, existing entity routes only in a separately tested improvement.
- Empty All: “No notifications yet.” Empty Unread: “You're all caught up.” Failed load: “Could not load notifications. Try again.” Offline: retain only current-account in-memory data and indicate it may be out of date; never store messages in localStorage/sessionStorage/service worker caches.
- Essential operational and financial notices always enabled while the feature is enabled; routine information (initially only resident dispatch) optional, default on. Turning routine updates off affects new notices only. Legacy simulator preference must not control the inbox.
- Poll unread count every 60 seconds only while the document is visible and online; refresh immediately on opening, window focus/visibility resume, network reconnect or successful write. At most one in-flight request for each purpose, cancel on unmount/account change; on failure wait for next scheduled tick or explicit retry. No push delivery or background polling.

### 1.3 Existing repository seams (verified at baseline)

- `backend/notifications/models.py`: `NotificationPreference` has an opt-in enabled bool; `Notification` has required resident order FK, sandbox channel, delivery state and uniqueness on order/recipient/event/channel.
- `backend/notifications/services.py`: `queue_order_update(order,event)` is gated by `NOTIFICATION_SIMULATION_ENABLED`, and the sweep logs simulated delivery with retries. Do not repurpose it as inbox storage.
- `backend/notifications/urls.py`: preferences and procurement-only delivery history; `backend/config/urls.py` already mounts it at /api/v1/.
- `backend/accounts/access.py`: `workspace_roles`, `staff_roles`, `apartment_scope`, `supplier_scope`; staff roles require is_staff and group membership. Resident/coordinator use active relation rows, farmer uses active SupplierProfile.
- `frontend/src/workspace/Workspace.tsx`: shared header, eight workspace definitions, open(role) and existing route handling. `frontend/src/App.tsx` keys Workspace by identity.id; `frontend/src/api/session.ts` exports csrfToken and identity roles.
- `.github/workflows/ci.yml`: PostgreSQL 17, Python 3.14, Node 24, migration checks, pytest, frontend typecheck/build and Playwright.

### 1.4 Storage and security contract

Create `InboxNotice` in notifications/models.py (keep the existing two models unchanged):

| Field | Definition |
|---|---|
| id | Django default BigAutoField (use project default) |
| recipient | FK to AUTH_USER_MODEL, CASCADE |
| workspace | CharField(24), one of the eight roles |
| event | CharField(40), server registry choice |
| occurrence_key | CharField(160), deterministic immutable business event identity |
| target_kind | CharField(24), enumerated: resident_order, purchase_order, farm_pickup, delivery_incident, settlement, join_request |
| target_id | PositiveBigIntegerField, internal source primary key |
| title | CharField(100), fixed server template |
| message | CharField(250), fixed server template |
| category | CharField(12), operational or routine |
| created_at | DateTimeField(default=timezone.now, editable=False) |
| read_at | DateTimeField(null=True, blank=True) |

Unique constraint (recipient, workspace, event, occurrence_key) named inbox_notice_occurrence_uniq. Index (recipient, -id); partial index (recipient, -id) WHERE read_at IS NULL. Enforce valid workspace/category/target via choices and publishing registry; no generic foreign key resolution from client values. Store no sensitive metadata JSON. Create separate `InboxPreference(user OneToOne CASCADE, routine_enabled Boolean default=True)`. Missing preference means true.

**Access is evaluated at read time, not just insertion:** active authenticated recipient AND current role AND source still exists and user still has the actual scope. Use SQL Q/Exists/subquery conditions, not Python filtering after pagination. Inspect existing domain access predicates and match them or be stricter:
- resident_order/resident: order.resident=user AND active ApartmentMembership for order.apartment.
- resident_order/coordinator: active CoordinatorAssignment for order.apartment, and existing coordinator collection eligibility; never include resident name/contact/credential.
- resident_order/driver: fulfillment currently assigned to user AND driver role; use dispatch-eligible workload scope.
- purchase_order/farmer and farm_pickup/farmer: source order.supplier is current active own profile and supplier scope still allows source.
- farm_pickup/driver: pickup.driver=user and driver role. Warehouse notices only if existing warehouse receipt scope covers purchase order.
- settlement/farmer: settlement.order.supplier is current active own profile. settlement/finance: existing finance settlement scope.
- join_request/apartment_operator and delivery_incident/procurement: use actual existing staff endpoint scopes, including active group and is_staff. No access granted just because a target ID exists. An unknown or deleted source fails closed.
- No administrator or staff override of recipient ownership. Revocation hides historical notices; if access is restored they may reappear. No notification for public anonymous visitors or declined applicants without a workspace; existing join flow remains the source of truth.

### 1.5 API contract (prefix /api/v1/)

All routes require active authenticated session (existing API auth behavior, typically 403 for anonymous/session failure); no-cache/no-store, CSRF enforced on writes; server never accepts recipient, role, message, destination or event from request body. With feature off, all new routes return 404 to authenticated users; preserve old paths.

| Method and path | Input / output |
|---|---|
| GET notifications/inbox/ | query filter=all (default) or unread, before_id positive integer optional, limit 1–50 default 25. Returns {items, next_before_id: number or null, snapshot_id: number or null, unread_count: number}. |
| GET notifications/inbox/summary/ | {unread_count: number}; same visibility predicate as list. |
| POST notifications/inbox/<int:pk>/read/ | Empty body; {id, read_at}; repeat preserves the first timestamp. Missing, out-of-scope and other user's ID all return 404. |
| POST notifications/inbox/read-all/ | {through_id: positive integer, filter: "all" or "unread"}; {updated: number, unread_count: number}. through_id must identify a visible row. Mark only currently visible unread rows id<=through_id. |
| GET / PUT notifications/inbox/preferences/ | {routine_enabled: boolean}, PUT strict boolean and no extra fields. |

An item has exactly {id, workspace, event, category, title, message, created_at, read_at, target_kind, target_id}. No URL field; compute the destination from workspace. Timestamps ISO 8601. Target ID is a non-secret internal reference for a source the recipient is authorized to see. For a first page, snapshot_id is maximum visible ID in that filtered result or null. For subsequent pages use id<before_id, fetch limit+1, next_before_id = last returned id only if more rows exist; stable descending ID ordering. Keep first page snapshot in UI until full refresh; “mark all through snapshot” means all eligible older notices, not only loaded rows. Reject invalid filters, excessive limits, malformed IDs and extra mutation keys with 400. Unauthorized through_id returns 404. A row inserted after the snapshot with a larger ID remains unread; document that database IDs are monotonic allocation, not exact commit ordering.

### 1.6 Event registry and sources

Use the table below as the bounded Phase 10 scope. Every hook goes inside the actual committed transition's transaction after validation and state mutation, including the existing early-return/idempotency guards. Do not emit from polling or GET views. Use explicit category and role per registry, no free-form user content. `#ID` means the authorized source reference. Keep exact copy (title / message).

| Event / category | Source / occurrence key | Target and recipient | Title / message |
|---|---|---|---|
| payment_confirmed / operational | payments/services.py _apply_capture eligible branch; payment:<payment.pk> | resident_order / order.resident | Payment confirmed / Payment confirmed for order #ID. For simulated provider: Simulated payment confirmed / Simulated payment confirmed for order #ID. |
| campaign_qualified / operational | campaigns/services.py decide_campaign eligible orders; order:<order.pk>:campaign:<campaign.pk> | resident_order / resident | Group order confirmed / Group order minimum met for order #ID. |
| campaign_missed / operational | same decision; same key | resident_order / resident | Group order minimum not met / Check order #ID for refund status. |
| campaign_cancelled / operational | campaigns _cancel_qualified and actual cancellation decision; same key | resident_order / resident | Group order cancelled / Check order #ID for status. |
| payment_incomplete / operational | campaigns decide_campaign existing incomplete-payment branch; same key | resident_order / resident | Payment incomplete / Payment was incomplete at cutoff for order #ID. |
| order_dispatched / routine | fulfillment/services.py dispatch_order; order:<order.pk> | resident_order / resident | Order dispatched / Order #ID has left the warehouse. |
| delivery_dispatched / operational | same dispatch_order transition; order:<order.pk> | resident_order / assigned driver | Delivery assigned / Delivery #ID is ready on your route. |
| collection_ready / operational | fulfillment confirm_drop_off; order:<order.pk> | resident_order / resident AND each active assigned coordinator (separate role rows) | Ready for collection / Order #ID is ready for verified collection. |
| delivered / operational | fulfillment _finish_handoff successful final outcome (legacy or verified); order:<order.pk> | resident_order / resident | Collection completed / Order #ID has been handed over. |
| handoff_failed / operational | same failed outcome; order:<order.pk> | resident_order / resident | Handoff unsuccessful / Check order #ID for the next steps. |
| refund_confirmed / operational | payments _finish_refund after status SUCCEEDED; refund:<refund.pk> | resident_order (payment.order) / resident | Refund confirmed / Refund confirmed for order #ID. Use Simulated refund confirmed / Simulated refund confirmed for order #ID for simulated provider. |
| purchase_order_issued / operational | procurement/services.py issue_order DRAFT->ISSUED; purchase_order:<pk> | purchase_order / order.supplier.user | New purchase order / Review purchase order #ID from Farm2Apt. |
| pickup_assigned / operational | logistics/services.py assign_pickup after new/reassigned OrderEvent row; order_event:<event.pk> | farm_pickup / assigned driver and farmer | Farm pickup assigned / A pickup is assigned for Farm2Apt purchase order #ID. Here #ID is the authorized purchase order reference, target_id remains pickup.pk. |
| hub_dropoff / operational | logistics drop_at_hub first success; pickup:<pickup.pk> | farm_pickup / active warehouse staff with receipt access | Hub drop-off recorded / Review the inbound pickup for purchase order #ID. |
| delivery_incident / operational | logistics report_incident only newly created branch, after photos validated; incident:<incident.pk> | delivery_incident / active authorized procurement staff | Delivery incident / Review delivery incident #ID. Do not include description. |
| settlement_approved / operational | settlements/services.py approve only first transition; settlement:<pk> | settlement / active authorized finance staff | Payout awaiting review / Settlement #ID is approved and awaiting recorded payout. |
| payout_recorded / operational | settlements record_payout first successful save; settlement:<pk> | settlement / settlement.order.supplier.user | Payout recorded / Farm2Apt recorded payout for settlement #ID. |
| join_request_received / operational | communities/views.py join_requests inside transaction after create; join_request:<pk> | join_request / active authorized apartment operators | New join request / Review community join request #ID. |

The event registry's key includes workspace and recipient uniqueness, so shared event names and legitimate repeat assignments remain distinct. Payment simulation is determined by PaymentAttempt.provider, not the sandbox notification setting. Inspect current payment and settlement status enums before editing. Ensure community handover uses confirm_drop_off when enabled; if current code has an additional legitimate drop-off path, call the same idempotent helper there (do not emit collection_ready from dispatch or doorstep delivery). Do not add a speculative notification for direct farmer-to-consumer interactions.

## 2. File map

Existing files to change:
- backend/config/settings.py — strict opt-in feature flag.
- backend/notifications/models.py — new models only; generated additive migration under notifications/migrations/.
- backend/notifications/urls.py — append new routes; preserve existing endpoints.
- backend/payments/services.py, backend/campaigns/services.py, backend/fulfillment/services.py — resident and outbound events.
- backend/procurement/services.py, backend/logistics/services.py, backend/settlements/services.py, backend/communities/views.py — farmer and operations events.
- frontend/src/workspace/Workspace.tsx — bell and panel integration; use existing open(role).
- frontend/src/workspace/phase5.css — only if shell spacing adjustment necessary.
- docs/launch-readiness.md — reconcile new phase evidence with current Git, not stale assumptions.

New proposed files:
- backend/notifications/inbox_registry.py — immutable event/role/target/category/copy registry.
- backend/notifications/inbox_access.py — visibility and role/target scopes.
- backend/notifications/inbox_service.py — publish and read operations.
- backend/notifications/inbox_views.py — validation, serializer and API.
- backend/notifications/test_inbox.py, test_inbox_api.py, test_inbox_events.py — pytest tests; use repo existing test folder convention if required by discovery.
- frontend/src/api/inbox.ts — typed API with existing csrfToken.
- frontend/src/notifications/NotificationCenter.tsx, useInbox.ts, inbox.css — isolated presentation/controller.
- frontend/tests/phase10-notifications.spec.ts — use actual existing Playwright testDir if different.
- docs/runbooks/in-app-notifications.md, docs/phase10-notifications-evidence.md — operational guide and real evidence.

## 3. Execution checklist

### Task 0 — Baseline and branch

- [ ] Read AGENTS.md, repo README, Phase 9 runbook, current models/services/access policies, CI workflow and test conventions. Record current HEAD with git rev-parse HEAD; git status --short. Do not overwrite dirty changes. Search `rg 'queue_order_update|NOTIFICATION_SIMULATION_ENABLED|VERIFIED_COLLECTION' backend`, and compare all source hooks in §1.6 with current HEAD. If Phase 10 is partly built, reuse it rather than duplicating.
- [ ] Use a new branch (e.g. feat/phase-10-in-app-notifications) or the user's designated branch. Never force checkout or reset. Use git worktree skill only if isolation is required.
- [ ] Run baseline commands from §4 against isolated local/test PostgreSQL; note failures unrelated to Phase 10 before proceeding. Record actual fixture names and Playwright testDir.
- [ ] Confirm routes, recipient access scopes and provider enum values. Document any changed paths and semantic discrepancies in evidence; pause for a real security or scope conflict rather than guessing.

### Task 1 — Add inbox persistence and publishing service

**Files:** config/settings.py, notifications/models.py, inbox_registry.py, inbox_service.py, inbox_access.py, generated migration, test_inbox.py (backend/ prefix).

**Interfaces:** `publish_notice(*, event: str, recipient: User, workspace: str, occurrence_key: str, target_kind: str, target_id: int, simulated: bool = False) -> InboxNotice | None`. Publisher obtains display reference from validated source (farm_pickup -> purchase order ID). `visible_notices(user: User) -> QuerySet[InboxNotice]`, `eligible_target(user, workspace, target_kind, target_id) -> bool`, `staff_recipients(role: str) -> QuerySet[User]` with active/is_staff/group check. Reuse common access predicates between publisher and reader. Caller must be inside business transaction; publisher writes synchronously; no on_commit or Celery for database-only delivery.

- [ ] Write failing tests: test_disabled_publish_creates_no_rows (flag 0 returns None); test_default_preference_and_essential (missing pref => routine true; routine_enabled=false suppresses routine only); test_publish_deduplicates (same occurrence twice => same pk/count 1); test_distinct_occurrences (two refund IDs => count 2); test_rollback (raise inside atomic => count 0); test_unknown_event_or_target (reject invalid registry pair, no row); test_inactive_recipient (no row); test_simulator_unmodified (legacy model rows and preference behavior unchanged). Use PostgreSQL transactional test for two independent connections attempting same key: assert one committed row, neither caller fails uniqueness. Test same occurrence for two roles/recipients creates separate rows. Verify a recipient with no current workspace never receives an inbox row.
- [ ] Run: cd backend && pytest -q notifications/test_inbox.py. Expected RED for absent interface/model. Map test path if current repo conventions differ.
- [ ] Implement flag using existing strict environment boolean conventions, new schema exactly §1.4, migration via python manage.py makemigrations notifications. Implement registry choices and publish with get_or_create under unique constraint, no overwriting history/read_at. Return None when off, recipient ineligible or routine opted out; reject programmer-invalid event/role/target combinations; log only safe internal event identifiers for unexpected failures. Use existing target queryset permission checks, not hand-built user-supplied links.
- [ ] Run focused tests, migrations and makemigrations --check --dry-run; expected all pass. Check previous sandbox sweep tests unchanged; verify migration creates only new tables/indexes/constraints.
- [ ] Commit: git add named Task 1 backend files and migration; git commit -m "feat(notifications): add transactional in-app inbox".

### Task 2 — Secure list, summary, preferences and read actions

**Files:** backend/notifications/inbox_views.py, inbox_access.py, inbox_service.py, urls.py, test_inbox_api.py.

**Interfaces:** `list_inbox(user, *, filter: str, before_id: int | None, limit: int) -> dict`; `unread_count(user) -> int`; `mark_read(user, pk: int) -> InboxNotice`; `mark_all_read(user, through_id: int) -> dict`. All use visible_notices(user). Domain access enforced on query; Django DRF serializer validates strict request/response shape. Never cache private responses.

- [ ] Write failing tests: anonymous and inactive denied, flag-off authenticated 404, own vs other recipient list/summary/read 404, removed membership/assignment/group/driver reassignment and deleted target hidden in list/count/read/read-all, even procurement user cannot read other user's inbox. Multi-role includes only current permitted roles. Revoking resident membership hides order notices even if user still has another apartment. Use actual existing domain fixtures.
- [ ] Write failing tests: 26 notices returns 25 then 1; unread filter correct with no overlaps; invalid before_id/filter/limit/booleans 400; unknown body fields rejected; read repeated preserves timestamp; read-all marks old visible unread only (new larger ID remains unread), invalid/foreign through_id 404; optional pref default true, PUT false persists only current user; response omits internal occurrence_key/recipient and sensitive content; private no-store headers; enforce CSRF with real session client. Prove count uses visibility even when revoked rows would otherwise inflate it.
- [ ] Run cd backend && pytest -q notifications/test_inbox_api.py; expected RED routes missing.
- [ ] Implement §1.5 routes, scope query and serializers. Use filter(id__lt=...) ordered by -id and limit+1. For mark_read conditional update read_at__isnull=True, then fetch visible row; for mark_all validate visible cutoff within transaction and update visible unread id__lte. Return refreshed count and do not update out-of-scope rows. Use UTC timestamps and no request-provided timestamp.
- [ ] Run both inbox backend test files, then existing notification/account authorization tests; expected PASS. Inspect query counts with a 50-item page: no per-item target query loop.
- [ ] Commit: git commit -m "feat(notifications): expose scoped inbox API" after staging named changes.

### Task 3 — Resident, payment, campaign and fulfillment events

**Files:** backend/payments/services.py, campaigns/services.py, fulfillment/services.py, notifications/inbox_registry.py if needed, test_inbox_events.py.

**Interfaces:** Task 1 publish_notice; local domain helpers may derive occurrence keys, targets and recipients, but use same registry. Existing queue_order_update is unchanged and independent.

- [ ] Write failing tests for §1.6 first eleven rows. For payment eligible capture: correct simulated vs real title, provider-derived copy, no notice on invalid/failed/late capture, duplicate confirmation/webhook/sweep => one notice. Refund only after SUCCEEDED and distinct refunds => distinct notices; pending, exception and mismatched receipt => none.
- [ ] Write failing tests for each campaign outcome using real transition calls (qualified, missed, cancelled, payment incomplete once each). Dispatch: resident routine toggle honored; assigned driver gets operational event, nonassigned gets none. Verified drop-off: resident + only assigned coordinators; no ready notice on dispatch, doorstep or rejected code; final collection distinct; repeated handoff and concurrent replay => no duplicate; failed handoff never says completed. Test rollback after a publish, asserting both business mutation and inbox write absent. Test flag-off legacy workflow.
- [ ] Run cd backend && pytest -q notifications/test_inbox_events.py -k "payment or refund or campaign or dispatch or collection or handoff"; expected RED for missing hooks.
- [ ] Implement each hook at verified transition in §1.6. Do not change payment amount, eligibility, refund mechanics or fulfillment rules. Use actual actor/source ownership, fixed copy and provider enum. For collection_ready only emit on confirmed building drop-off, not resident final handoff; ensure separate events. Keep preexisting simulator calls intact, including its opt-in semantics.
- [ ] Run targeted tests and existing payment/campaign/fulfillment/verified-collection suites. Expected PASS including PostgreSQL replay/concurrency. Repeat concurrency cases at least 3 times and record counts. Assert no PIN, QR tokens or gateway IDs in serialized notices.
- [ ] Commit: git commit -m "feat(notifications): publish resident order and payment updates".

### Task 4 — Farmer, driver and staff events

**Files:** backend/procurement/services.py, logistics/services.py, settlements/services.py, communities/views.py, notifications/test_inbox_events.py.

**Interfaces:** Task 1 publisher, eligible_target and staff_recipients; use active group membership and domain permission scopes. Use actual OrderEvent identity for reassignment, not a random UUID on retry.

- [ ] Write failing tests: one PO issue notice only to owner; repeating issue no duplicate; failed issue none. Assign pickup to driver A then B then A: each actual assignment has unique occurrence; A cannot see notices while unassigned; B cannot see A's rows. Farmer receives pickup update without resident info. Hub drop-off notices only authorized warehouse users. Driver incident notices only authorized procurement users, no free-text incident description/photos; repeated request_key no duplicate.
- [ ] Write failing tests: first settlement approval => finance only; repeat no duplicate; paid receipt recorded => farmer notification only after successful save; duplicate payout reference failure => no notice; no bank/evidence in payload. Join request creation => authorized apartment operators, retry pending update => no duplicate, invalid or rolled back request => none. Verify all eight roles receive at least one valid event with the wrong role/recipient excluded.
- [ ] Run cd backend && pytest -q notifications/test_inbox_events.py -k "purchase or pickup or hub or incident or settlement or payout or join"; expected RED.
- [ ] Implement hooks for last seven rows in table (including settlement approval and join request), inside existing transaction branches. Retrieve actual created OrderEvent from assign_pickup. Respect existing staff scope; never fan out to raw group members without active/staff checks. Use authorized reference only. If finance cannot approve its own settlement under existing rules, do not alter the approval policy—only notify finance after an authorized transition.
- [ ] Run full inbox and existing farmer/procurement/logistics/settlement/community tests; expected PASS. Test role removal, driver reassignment and scope checks from Task 2 against real events. No notifications emitted while flag off.
- [ ] Commit: git commit -m "feat(notifications): publish farmer and operations updates".

### Task 5 — Shared React inbox and browser tests

**Files:** frontend/src/api/inbox.ts, src/notifications/useInbox.ts, NotificationCenter.tsx, inbox.css, src/workspace/Workspace.tsx, tests/phase10-notifications.spec.ts (actual testDir).

**Interfaces:** TypeScript Notice with exact API fields; InboxPage {items, next_before_id, snapshot_id, unread_count}; getInbox(params, signal?), getInboxSummary(signal?), markNoticeRead(id), markInboxRead(throughId, filter), getInboxPreference(), putInboxPreference(routineEnabled). Use fetch same-origin, cache no-store, csrfToken on writes. NotificationCenter props {identity: Identity, onOpenWorkspace: (role: string) => void}. Container mounts only for authenticated users with a workspace; summary 404 hides UI, other errors show retry/unavailable (not zero).

- [ ] Write browser tests with seeded role accounts and real backend events where possible. Assert bell accessible name/count and open drawer; initial empty and unread/all filters; successful explicit read and mark all; paging 25+1; new notice after snapshot remains unread. Test preference persistence and legacy preference untouched; no anonymous bell, no feature-off bell, all eight workspace headers, multi-role routing, back/forward. Use network mocks only for failure/timing cases and identify them separately.
- [ ] Write browser tests for 320px and desktop, keyboard focus/escape/return to trigger, no horizontal overflow, readable labels, loading/retry/offline, no polling hidden/offline, stale response after sign-out/account change cannot leak. On 403 clear data and show session-expired state; do not display old rows. Test mark-all failure retains unread state.
- [ ] Run cd frontend && npx playwright test phase10-notifications.spec.ts with isolated servers and flag enabled; expected RED missing UI. Seed only test DB through existing approved fixtures/management commands, not users' actual data.
- [ ] Implement typed API and hook (§1.2, §1.5); cancel requests via AbortController or generation guard. On flag-off 404 hide bell and stop polling. Keep count server authoritative; don't blindly decrement. Refresh list on opening and after successful mutations; maintain snapshot during pagination; prevent duplicate rows during append. Use Intl.DateTimeFormat with Asia/Kolkata, existing design tokens, native buttons, proper aria-label/pressed state and accessible dialog focus/escape. On “Open workspace” validate identity.roles contains item.workspace and call existing open(role) after successful mark. Reset inbox state on unmount/logout; never store private rows persistently.
- [ ] Run npm run typecheck && npm run build && npx playwright test phase10-notifications.spec.ts. Repeat with flag off and existing browser tests. Expected PASS; use separate flag-enabled and disabled local server runs rather than a test-only production API switch.
- [ ] Commit: git commit -m "feat(frontend): add shared notification center".

### Task 6 — Release verification and pilot runbook

**Files:** docs/runbooks/in-app-notifications.md, docs/phase10-notifications-evidence.md, docs/launch-readiness.md, CI workflow only if needed to add an explicit enabled test lane without weakening existing checks.

- [ ] Write/verify runbook: feature flag, additive migration, rollback (disable flag, preserve rows), polling behavior, access revocation, routine preference, event troubleshooting. Existing sandbox preference and worker are distinct. No secrets or sample real user data.
- [ ] Ensure CI executes flag-enabled new tests as well as legacy flag-off regression: explicit enabled backend tests and isolated Playwright lane; all previous tests preserved. Never skip a failing test to make CI green. Verify migration safe on empty and existing PostgreSQL data; no changes to existing notification rows.
- [ ] Execute §4 and record actual commands, test counts, failures/skips and commit SHA. Manual local/staging rehearsal: resident order through payment/campaign/dispatch/drop-off/collection; farmer PO through driver pickup/warehouse/settlement; join request, incident, staff finance notice; owner/nonowner read checks; feature-off smoke. Use simulated payment only or previously approved sandbox configuration; never charge or use real personal data.
- [ ] Update launch-readiness based on evidence; explicitly distinguish verified local, staging, CI and unverified hosted/physical tests, and note Phase 9 pending rehearsal separately. Phase 10 does not fix unrelated security/hosting gaps. Do not claim production readiness solely because tests pass.
- [ ] Review diff, migration SQL, access policies, event state/copy, query performance and frontend screenshots; confirm no new third-party deps, no secrets, no unrelated edits. Use superpowers:requesting-code-review / verification-before-completion as applicable. Fix issues and rerun affected suites.
- [ ] Commit: git commit -m "docs: record phase 10 verification and rollout runbook". Report changed files, actual tests, skipped cases, commits, feature flag status and remaining blockers. Do not merge/push/deploy without explicit approval.

## 4. Verification commands (adapt to existing checkout)

Use an isolated PostgreSQL database; do not point these commands at production. Existing CI sets APP_ENV=test and DATABASE_URL. Install locked/project dependencies by existing method.

```bash
cd backend
python manage.py migrate --noinput
python manage.py makemigrations --check --dry-run
python manage.py check
IN_APP_NOTIFICATIONS=0 pytest -q
IN_APP_NOTIFICATIONS=1 pytest -q
# Optional local fixtures only, per README: python manage.py seed_dev
cd ../frontend
npm ci
npm run typecheck
npm run build
npx playwright install chromium
# With local backend and frontend servers running as in .github/workflows/ci.yml:
npx playwright test
```

Run Playwright full suite once against flag off and once against flag on with corresponding explicit test configuration. Backend tests must exercise both values with override_settings independently of process env; new flag-on browser tests may use a separate Playwright project or explicit env guard, documented and executed in the enabled lane. Existing legacy suite must remain green. Do not treat an intentionally skipped flag-on test in the disabled lane as verification; record the enabled results. Use `git diff --check` and `git status --short` before the final report.

## 5. Definition of done

- [ ] Additive schema, deterministic event uniqueness and atomic persistence verified on PostgreSQL.
- [ ] Existing sandbox queue and preference unchanged; no dependency on worker, vendor or internet for inbox.
- [ ] All eight roles have at least one tested real business event; ownership and revocation enforced on list, count, read and mark-all.
- [ ] All event hooks in §1.6 implemented or a documented user-approved scope exception; no invented payment, collection or payout confirmation.
- [ ] Unread badge, drawer, filtering, pagination, read, mark all, preferences and authorized workspace navigation working on desktop and mobile.
- [ ] No sensitive information, credentials or cross-account data exposed; CSRF and private no-cache response tested.
- [ ] Both feature flag states, full regression and explicit enabled browser flow pass; evidence contains actual output summaries, not predicted counts.
- [ ] Feature stays OFF in live environments until separately approved. No new vendor configuration, secrets or costs.
- [ ] Docs and CI verification reflect current checkout.

## 6. Estimate and deferred scope

Estimated **4–6 focused working days** for one developer using Codex, assuming the existing test fixtures and CI are healthy: half-day baseline/design validation; 1–1.5 days backend storage/API/security; 1–1.5 days business hooks and regression tests; 1–1.5 days frontend/browser; half to one day verification and fixes. Estimate is not a measured completion time.

Not Phase 10: real SMS/email/WhatsApp or push, phone OTP identity verification, recurring auto-ordering, new admin/RBAC console, new payment provider, new warehouse QR system, live deployment, analytics or notification history backfill. Future external channels can consume a separately approved outbox, but do not build adapters now. A dedicated pending-applicant inbox and exact entity deep links can be scoped after this pilot; users without a workspace continue the existing join flow.

## 7. Codex handoff

Paste or attach this file in the Farm2Apt Codex workspace and say:

> Read AGENTS.md and this Phase 10 plan. Use Superpowers, verify the current Git baseline, and implement tasks in order with TDD and focused commits. Reuse existing APIs, role scopes and transaction boundaries; do not integrate any third-party service. Preserve Phase 9 and existing payments. Keep the feature flag OFF in live environments. Run the full regression and enabled pilot smoke tests. At completion report exact test results, commits, changed files, remaining risks and any deviations. Do not push, merge or deploy without approval.

Recommended execution: native task-by-task for lower overhead, with a final security/code review; use subagent-driven development only if the user chooses that strategy. Review and approve the plan before executing.

## Checkout reconciliation

- Baseline is 243c5b0 on the local main branch. The implementation branch starts at that commit. No AGENTS.md was found in the checkout or its parent.
- Keep the Django inbox independent of the legacy simulator. Publish application events in the existing service transactions. Keep the shared Workspace header as the only notification center entry point.
- The authorized building handover in logistics/services.py already calls fulfillment.confirm_drop_off when verified collection is enabled. Publish collection_ready there once for each order. Keep final collection publishing in fulfillment._finish_handoff.
- Keep the first page snapshot while paginating. A greater ID remains unread after mark-all. The snapshot represents ID allocation order, and a lower ID can commit after a higher ID.
- Preserve existing untracked main-worktree files. All implementation, fixtures and verification use the isolated worktree and a disposable local database.

Baseline verification on disposable local PostgreSQL 17. Backend pytest exit 0 with 244 passed. Frontend typecheck and build exit 0, with the existing Vite bundle-size warning.
