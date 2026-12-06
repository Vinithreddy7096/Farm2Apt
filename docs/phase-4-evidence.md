# Phase 4 catalog, apartment eligibility, and staged checkout

The Phase 4 worktree starts at the Phase 3 checkpoint `9244741`. The local preview uses PostgreSQL 17 and synthetic pilot accounts.

| Tracker | Local evidence |
| --- | --- |
| FTA-13 | Procurement creates company products, explicitly maps received lots by ID and unit, and publishes or edits pack terms in INR. Eligible residents see published packs and the maximum whole-pack quantity available from a single unrestricted lot. The resident projection omits supplier, lot, and purchase-rate details. |
| FTA-14 | Apartment operators approve apartments, maintain resident memberships, assign coordinators, and manage collection windows. The browser rehearsal covered two coordinator scopes and verified that only the assigned coordinator could see the handoff. |
| FTA-15 | The mobile browser rehearsal created one ₹51.00 staged order against received stock, discarded the first response after the server committed, and retried the identical request. The retry returned the original order. A different resident received 404 on the order detail. Procurement cancelled the order and stock returned to eight available packs. |
| FTA-16 | The production build passed Chromium installability checks using a Pixel 7 viewport. The public app shell loaded after the local preview server was shut down. Cache inspection and the signed-out offline view verified that catalog and order data were absent. Reloading an uncertain checkout required the resident to check authenticated order history first. |

## Stitch

The React implementation uses the existing workspace header, the green and cream palette, stacked cards on mobile, side-by-side cart review on desktop, and explicit status messages for sold-out packs, changed quotes, unavailable windows, and uncertain submissions. The screens use the Django records and the product text entered by staff. The generated demonstration photos and prices stay in the prototypes. The resident flow was visually checked at widths of 412 px and 1440 px. Product review is pending. [Farm2Apartment Stitch project](https://stitch.withgoogle.com/projects/6916368455980354100)

| Screen | Stitch screen ID |
| --- | --- |
| Resident catalog | `8e1215ef9c2f42f1a0ff4b760d34043d` |
| Cart and delivery | `c387482462a44b619b4cb84d587e4e00` |
| Checkout review | `851f9109345c4292998caadb080f8aa1` |
| Staged order detail | `3b31a68d4f834079bae6d1bdef8e5214` |
| Staff catalog | `ff1c0d58a83543b3913a3fd578c05150` |
| Staff communities | `7ef4963cb2b14d8e93e0b15206a71e38` |

### Workspace design refresh

The shared workspace shell uses an evergreen sidebar on desktop and a workspace picker on mobile. Each workspace has its own URL. Direct links, refresh, and browser history open the requested workspace when the account has access. Switching workspaces preserves work already in progress. The resident catalog adds apartment context and produce search. Procurement can search listings, filter by publication status, and jump to the pack and stock forms. Apartment Operations pairs the searchable directory with the selected apartment's delivery windows and enrollment tools.

The refresh passed all 18 Playwright tests, TypeScript, and the production build. Browser checks covered the desktop and mobile layouts, all eight admin workspaces at 320 px, and cart preservation when switching workspaces. The route checks covered direct sign-in, assigned access, refresh, and browser Back.

| Refresh screen | Stitch screen ID |
| --- | --- |
| Sign-in | `8c434403b2ca4f6d880eba40e885a80c` |
| Resident catalog | `4f5646c15375413a95f3d541ad968005` |
| Checkout review | `298e2d3f23e54522903a0423ab704e9e` |
| Catalog operations | `dce3505bd34240e78d81a54dd1ae7173` |
| Apartment operations | `bbbd85fdde3e423fb8dd668aea0eb416` |

### Portal sign-in and access

The landing page links to Resident and Supplier sign-in. Staff use direct links to `/workspaces/apartment-operator` and `/workspaces/procurement`. Django checks the requested workspace against the account's assigned roles before issuing a session through that portal. Hosted sign-in uses the existing Auth0 provider. Staff portal sign-in requires an existing account with the matching role, and resident access follows apartment membership.

Workspace navigation is limited to assigned roles. The Apartment Operations APIs require the apartment-operator role. Procurement data and write actions require the procurement role. Resident catalog and checkout require an active membership in an approved apartment, and order history is scoped to the owning account. An account with multiple assignments, such as the local administrator, can open each assigned workspace.

The portal changes passed 60 PostgreSQL-backed tests and 20 Playwright tests. The production build also verified the three portal sign-in screens against a mocked Auth0 redirect.

The Stitch sign-in layout has a **Continue with Google** action that selects the Auth0 Google connection and keeps the requested workspace through the callback. Local password sign-in remains available in development. The Phase 4 preview uses `VITE_AUTH0_LOCAL_ORIGIN=http://localhost:5173` so the button on port 5174 can start the flow at the Auth0-approved callback origin. Browser verification reached Google's sign-in screen and all 21 Playwright tests passed. [Auth0 connection selection](https://support.auth0.com/center/s/article/Authenticating-users-through-a-specific-Connection-database-social-etc) · [Google button branding](https://developers.google.com/identity/branding-guidelines)

## Verification

- Docker Compose passed 57 PostgreSQL-backed tests and the Django migration consistency check. The tests cover stale terms, ownership, separate-connection races, selecting lots for multiple pack lines, and rollback of a partial reservation attempt.
- TypeScript, the Vite build, and 14 Playwright tests passed, including the PostgreSQL-backed browser rehearsal and the offline production preview.
- Upgrading the Phase 3 fixture preserved a reviewed offer, its issued purchase order, a received lot with 10 kg available, the resident membership, and the coordinator assignment. The existing apartment's pilot approval defaulted to off.
- A rollback-only PostgreSQL role rehearsal checked the privileges for checkout row locks and order history. It verified inserts and sequence usage for order lines, updates to cancellation metadata, and the absence of update, delete, and truncate privileges on order lines.

## Week 5 handoff

- The resident API serves eligible apartments, bookable windows, and the company catalog. Bookable windows belong to approved apartments with active memberships. Booking closes when the window starts. Windows and order snapshots store UTC instants and display Asia/Kolkata. The pilot has one hub and capacity is governed by stock. Window quotas and cutoff jobs are future work.
- Checkout puts one lot behind each cart line. It locks candidate lots in ascending ID order and allocates larger lines first to the smallest sufficient lot, breaking ties by lot ID. A cart that mixes sizes of the same product can need a quantity adjustment if the greedy allocation cannot fit it. Catalog availability is per pack listing and shared across pack sizes.
- `POST /api/v1/checkout/quote/` snapshots pack quantities, prices, the collection window, and delivery charges in integer paise and returns `quote_version`. Submit that version with the same cart and a resident-scoped UUID to `POST /api/v1/checkout/`. A changed quote requires confirmation and a fresh UUID. Matching retries return the original order with its current status. A changed payload for a used key returns 409.
- Orders are `staged` or `cancelled`. The order and line snapshots preserve the reviewed charges and reservation references. Procurement cancellation releases each reservation and records the actor, reason, and time. Payment integration and expiry orchestration belong to Week 5.
- Only an in-session retry retains the pending request and UUID. The tab keeps a generic recovery flag across reloads so the resident checks their online order history before starting another checkout. The service worker stores the public landing shell and allowlisted assets.

## Hosted staging

The hosted release and device smoke are pending. Apply Django migrations with the release credential after publishing and verifying the Phase 3 baseline. Use the staging runbook and verify the runtime role with the staged checkout exercise. [Staging runbook](runbooks/staging.md)

- Grant runtime SELECT and INSERT for `catalog_product`, `catalog_sellablepack`, `catalog_lotproductmapping`, `communities_deliverywindow`, `orders_order`, and `orders_orderline` with usage on the associated sequences. Grant runtime writes for apartment creation, approval, memberships, and coordinator enrollment with the associated sequences.
- Grant UPDATE on the mutable pack fields `name`, `inventory_quantity`, `price_paise`, and `published`, and window fields `starts_at`, `ends_at`, `delivery_fee_paise`, and `active`. Keep order updates limited to `status`, `cancelled_at`, `cancelled_by_id`, and `cancellation_reason`. Checkout uses PostgreSQL row locks and the existing Phase 3 stock write grants.
- Use an authorized account lookup to find the exact Django username for the verified Auth0 subject before enrolling a staging user. The local browser rehearsal uses the synthetic usernames from `seed_dev`.
- Set `STAGED_CHECKOUT_ENABLED=1` only for a controlled staging rehearsal. Production does not enable Week 4 checkout. Product and Operations still own the permitted pack sizes, charge schedule, and delivery policy.
