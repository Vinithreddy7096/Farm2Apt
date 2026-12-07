# Phase 2 supplier intake evidence

## Approval and offer rules

- Existing supplier identities retain the same owner, active flag and scope. The upgrade puts existing profiles into Pending. Pending and Suspended farmers can still view their own status and offer history. Only Approved farmers can create or amend offers.
- Procurement can approve a Pending or Suspended profile, or suspend an Approved profile. Each transition requires a reason. The audit entry stores the previous and resulting statuses, actor and timestamp.
- Farmers can amend a Submitted offer until procurement reviews or declines it. Review and decline both require a reason. A reviewed offer supplies input for Week 3 procurement without creating stock, a purchase order or an amount payable.
- Supported units are kg, g, piece and bunch. Quantities allow up to three decimal places. Expected INR prices are stored as positive integer paise per unit. Harvest dates are inclusive and in chronological order.
- A farmer supplies a UUID for each new offer. An identical retry returns the existing offer. A different submission using that same key receives HTTP 409. Amending an offer preserves the original submission key and fingerprint.
- `seed_dev` creates `farmer` and `farmer2` as Pending and `farmer-approved` as Approved. Rerunning the command preserves existing profile statuses.

## Verification and handoff

| Tracker | Evidence or open dependency |
| --- | --- |
| FTA-6 | Backend and mobile browser tests cover owner scoping, procurement approval and suspension, invalid transitions, and audit records. |
| FTA-7 | Backend and mobile browser tests cover private submission and amendment, validation, retry after a lost response, procurement review, resident denial, and suspension on an existing session. |
| FTA-8 | Operations owns the restricted real supplier roster and sign-off. The synthetic fixtures contain no real contact or capacity data. |

Phase 1 baseline verified in Docker Compose on December 5, 2026 with 11 backend tests and four browser tests. The current Phase 2 checkout passed 26 PostgreSQL-backed tests, five browser tests, the migration consistency check, frontend typecheck and production build. The Phase 2 supplier migrations were rehearsed on a fresh database and on a database with a Phase 1 supplier and apartment membership. The upgrade preserved both scopes.

## Stitch design references

Project `6916368455980354100` uses screen `fd2d964ac6954547a9fec1e89ea35dee` for the farmer intake portal and `f7b19b91d34543fa8cffb4aadc1a2817` for the procurement queue. The implementation retains the Phase 1 header, shows the farmer's current status, and stacks the procurement panels on mobile. Only valid status actions are offered. Sample-only navigation and simulated error controls were omitted. Product approval of these differences is pending.

## Week 3 inputs

Procurement can retrieve reviewed offers from `GET /api/v1/staff/supply-offers/?state=reviewed`. The response includes supplier and offer identifiers, unit, decimal quantity, expected unit price in paise, harvest window, and the review actor, time and reason. Farmers access only their own profile and offers through `/api/v1/supplier/`.

Operations still needs to prepare and sign off the restricted roster. Record each supplier, contact owner, products, units, expected capacity, pickup windows, grades and fallback coverage in approved storage. Store personal contact details separately from the project repository.

Hosted Phase 2 smoke and production deployment are pending. The staging database migration role must apply Django migrations before the runtime service is released. Update or verify the runtime role’s access to the new tables and sequences as part of the release.
