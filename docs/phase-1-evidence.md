# Phase 1 evidence

Local verification date · December 5, 2026

| Tracker item | Evidence or blocker | Next owner |
| --- | --- | --- |
| FTA-1 · Pilot scope | Operating brief drafted. Pilot location, hub, packs, suppliers, apartment cohort, policies, thresholds and sign-offs await decisions. | Product and Operations |
| FTA-2 · Application foundation | Compose builds and runs the stack. A fresh PostgreSQL 17 instance migrated successfully. Health returned 503 with a generic body while PostgreSQL was stopped and recovered after restart. Frontend typecheck and build passed. CI workflow and staging runbook are ready for their targets. | Engineering, for GitHub and staging provisioning |
| FTA-3 · Identity and scope | Backend tests exercise real sessions, CSRF, scope isolation, membership revocation and explicit staff permissions. The browser smoke covers anonymous access, signs in a synthetic farmer and validates its scope, rejects bad credentials and signs out. | Engineering |
| FTA-4 · Launch dependencies | Readiness register drafted. Provider submissions, local review evidence, responsible names and due dates remain open. | Operations and Finance |
| FTA-5 · Role views | Seven role outlines documented. Farmer sign-in and landing verified at a mobile viewport. Product and Design review and resident/farmer pilot feedback are open. | Product and Design |

## Verification notes

- Health tests initially returned 404. Identity tests initially returned 404 or reported missing scope models. Mobile smoke initially reported missing controls. The proxy integration then exposed a CSRF origin mismatch. Preserving the browser Host header resolved it.
- The independent review detected that an omitted environment setting silently selected development. A regression test reproduced the behavior. Production configuration checks now apply when `APP_ENV` is absent. The local Compose file and CI set their environments explicitly.
- GitHub is the source and container release destination. Hosted smoke is pending. The connected Supabase account has no dedicated Farm to Apartment project. Select the intended organization and deployment target before provisioning.
- See the [staging runbook](runbooks/staging.md) for release checks and the [launch readiness register](launch-readiness.md) for the Week 2 handoff. Dates for outstanding actions await owner assignment.
