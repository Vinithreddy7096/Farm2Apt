# Phase 1 role views

These screen outlines are ready for Product and Design review. The application shell displays only the roles derived from the signed-in account.

| Role | Mobile-first prototype | Review prompt |
| --- | --- | --- |
| Resident | Browse packs with price/size, campaign threshold, cutoff and pickup window. Select a pack to see details. | Can residents tell whether an order will proceed and where collection happens? |
| Farmer | Apply online (details, identity and land documents, farm location, crops, photos, bank account), then list produce, answer purchase orders (accept, request an adjustment, decline), mark harvests ready, follow hub QC and settlements, and raise disputes or support requests. | Can farmers submit from a phone and understand what company staff review? |
| Company procurement | Review supplier submissions with status, pack and quantity. Approve or return a submission with a reason. | Can staff trace an approval and identify when the fallback is required? |
| Coordinator | See assigned apartment, window and collection roster. Mark a handoff or record a missed collection. | Does the roster contain enough information for handoff? |
| Warehouse | Open expected receipts and compare promised with received quantities. Record shortages or quality exceptions. | Can staff record the discrepancy before confirming receipt? |
| Driver | Follow today's tasks and route: collect farm pickups with crate count, weight and photos, drop lots at the hub, check the outbound load, hand each apartment's bags to its coordinator with the coordinator's one-time code, record photo and signature proof of delivery, record doorstep handoffs, and report delays or incidents. | Can drivers see the next action without scrolling across columns? |
| Finance and analytics | Review captured payments, refunds, settlement exceptions and pilot measures. Filter by window. | Can Finance reconcile a below-minimum campaign and verify refund status? |

Resident and farmer pilot feedback, reviewer names and sign-off dates are pending. Record feedback, owner and carryover in FTA-5.

Audit events for later write workflows should capture actor ID, scope ID, action and UTC timestamp. Keep credentials and personal payloads out of event data. Django's staff flag provides no cross-scope access on its own. Assign company access through named groups and coordinator access through active apartment assignments.
