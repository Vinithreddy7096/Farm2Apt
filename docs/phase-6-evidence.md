# Phase 6 pilot evidence

**Pilot decision as of December 8, 2026 — Hold**

Phase 6 ran locally with PostgreSQL 17 and synthetic fixtures. The baseline is Phase 5 revision `197de06`, which includes checkpoints `c10ae91` and `34991be`. Phase 6 hosted migrations and the live pilot are pending.

## Cohort and operating assumptions

The local rehearsal uses the synthetic Gulmohar Residency fixture, one submitting resident per isolated run, the synthetic supplier's tomato lot, and a 2 kg pack. The hub delivery window starts one day after fixture creation and lasts two hours. Cutoff is two hours before the window. The successful scenario has a one-order minimum, and the exception scenario has a two-order minimum. Campaign capacity is two in both fixtures. No fallback supplier or real contacts were exercised.

For this engineering sample, the success thresholds are complete delivery and zero settlement variance in the qualified scenario, and full refund, zero remaining reservations, and an opt-in notice in the missed-minimum scenario. Sample size is one order per scenario. These checks do not establish live pilot thresholds.

| Responsibility | Rehearsal owner | Live prerequisite |
| --- | --- | --- |
| Cohort cap, supplier fallback and available slots | Operations and Community | Approve the real cohort, supplier roster and fallback, coordinator coverage, availability, and escalation contacts |
| Pickup, handoff and return quality exceptions | Warehouse and coordination roles | Name on-duty staff and approve handling and return-quality procedures |
| Order, refund and notice exceptions | Procurement support | Name the escalation owner, verify the real providers, and rehearse incident response |
| Rounding, payroll register and reconciliation | Finance | Half-up to the nearest paise per source line approved for synthetic work. Approve live cost allocation, reporting windows, and register controls before using real funds |
| Go, hold or rerun | Product and Operations | Obtain named sign-offs and agree a minimum sample size and thresholds |

## Settlement and reporting contracts

- Finance imports positive receipt and authorized quarantine-release movements using the issued purchase order price. Each movement produces at most one payable line. Adjustments retain their reason and authorizer. Approval freezes the amount. Late receipts go into a new draft. Recording a payout stores a unique external reference and evidence, and a conflicting replay returns 409.
- The farmer history endpoint restricts records to the authenticated farmer's active supplier profiles. Finance can see reconciliation and evidence fields. Residents and other staff roles are denied.
- The report selects one registered campaign cycle with an explicit synthetic or real label. Its fill rate groups comparable pack snapshots, handoff timing uses the frozen order window, and wastage uses explicitly linked receipts. Empty denominators are unavailable.
- Contribution is defined for rehearsal as cycle captures less successful refunds and variable procurement, packing, payment, and delivery costs, divided by delivered orders. Missing costs, unbooked payables, unresolved payment items and mixed-scope settlements make contribution provisional. Booked accrual and payout status are tracked separately. Complaints require an explicit count. A provider event without an associated payment cannot be attributed to a cycle and remains in the existing Finance reconciliation queue.
- Register a synthetic cycle from the Django release or development shell while sandbox payments are enabled. The operator must verify that the campaign and receipts are synthetic fixtures before registration, because Phase 5 source records do not carry a durable cohort marker. Supply each receipt only once across cycles. Optional cost inputs are cycle totals in integer paise.

```text
python manage.py register_pilot_cycle CAMPAIGN_ID "Synthetic rehearsal 1" --receipt RECEIPT_ID --packing-paise 100 --payment-paise 50 --delivery-paise 500 --complaints 0
```

## Stitch design review

All three screens were generated in project `6916368455980354100` using synthetic data. The React views use the existing workspace header, cards and responsive layouts. Finance actions and private details are scoped by Django. The reporting view exposes cycle type, raw counts, definitions and provisional costs.

| View | Stitch screen ID | Adaptation |
| --- | --- | --- |
| Finance settlement queue | `ab2b56b304b54dc7af6d595df9c67790` | Pending imports and states, receipt line disclosures, approval and payout reference |
| Farmer history | `03c8c9e8612b4bda9355d0065d046cb3` | Own records, amounts and payout status, empty and error states |
| Pilot dashboard | `82cd16c1c379402cb4d362a056eba441` | Cycle selector, delivery and product rates, drilldowns and reconciliation |

## Local dry runs

`backend/tests/test_phase6_rehearsal.py` ran two independent PostgreSQL fixtures. Cutoff and the successful handoff time were controlled by the test clock. Payment and notification processing used the sandbox services.

| Scenario | Fixture identifiers | Orders | Delivered packs | Refunded | Sent notices | Settlement variance |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Qualified, successful handoff | Cycle 1, campaign 1, order 1, lot 1 | 1 | 1 | 0 paise | 3 | 0 paise after recording synthetic reference `SIM-CYCLE-1` |
| Minimum missed | Cycle 2, campaign 2, order 2, lot 2 | 1 | 0 | 18,500 paise | 2 | −18,000 paise while the accepted receipt remained unbooked |

Both lots ended with zero reserved stock and reconciled to their movement ledgers. The missed-minimum refund did not reverse the farmer's entitlement for already accepted stock. Finance owns the resulting unbooked payable. Procurement support owns the missed-order escalation.

Settlement tests also verified that a 10 kg receipt with 6 kg accepted at 1,800 paise/kg starts at 10,800 paise and reaches 14,400 paise after a 2 kg authorized release. Replay created no duplicate line. The 400 paise authorized credit, concurrent approval, late receipt, payout replay and role denials were covered.

## Verification and gate status

- Local PostgreSQL suite passed 123 tests and Playwright passed 29. The desktop browser run posted a real local receipt, imported its payable, approved it and recorded a synthetic payout reference visible to the farmer. Django migration consistency, frontend typecheck and build passed. The Phase 5 upgrade applied the two Phase 6 migrations and preserved the exact historical row digest for one order, one receipt, two refunds, five fulfillment events and four inventory movements.
- FTA-24 and FTA-27 have two local engineering runs. Real-cycle acceptance is open.
- FTA-25 and FTA-26 are implemented and verified locally. Hosted runtime grants, role smoke and Finance sign-off are open.
- FTA-28 remains **Hold**. The full Phase 5 hosted sandbox rehearsal, worker and broker setup, Phase 6 staging release and runtime permissions, real payment and notification evidence, operating approvals, and named sign-offs remain open. No real payouts were initiated.

## Phase 7 handoff

The Finance register is under `/api/v1/staff/settlements/` and farmer history is under `/api/v1/supplier/settlements/`. The cycle selector and report use `/api/v1/staff/pilot-report/` with optional `cycle_id`. Hosted staging needs runtime SELECT on the reporting tables and sources, SELECT/INSERT/UPDATE on the settlement parent, SELECT/INSERT on settlement lines and adjustments, and sequence USAGE for inserted rows. Verify those grants with the release and runtime roles before any staged rehearsal.
