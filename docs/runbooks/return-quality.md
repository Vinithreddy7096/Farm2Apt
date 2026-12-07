# Returned stock quality decision

**Status · Draft for Operations approval.** Do not use for a live pilot until the approval record below is complete.

When a driver records a failed handoff, the dispatched packs stay out of sellable stock. Warehouse staff decide what happens to anything that comes back. The app records that decision against the traceable lot.

## When this applies

- A failed handoff appears in the warehouse fulfillment queue as **Handoff failed**, with each line awaiting a return decision.
- The driver has brought the packs back to the hub.
- The resident's refund for the undelivered balance is created automatically. Warehouse decisions do not change refunds.

## Before restocking

Operations sets these criteria with the food-safety advisor. Warehouse staff restock a pack only when every criterion is met:

| Check | Criterion | Owner |
| --- | --- | --- |
| Time out of controlled storage since dispatch | _To be set by Operations_ | Operations |
| Temperature on return, for chilled produce | _To be set by Operations_ | Operations |
| Pack seal and label intact | _To be set by Operations_ | Operations |
| Visible damage, bruising, or contamination | _To be set by Operations_ | Operations |
| Lot recall or restriction status | The app refuses restock for restricted lots | System |

## Record the decision

1. Open **Warehouse → Fulfillment** and select the failed order.
2. For each line, enter **Packs returned** (what physically came back) and **Packs to restock** (what passed every check).
3. Enter the **Quality decision reason**: the checks performed and the outcome, for example "Seal intact, 4 °C on return, restocked 1 of 1".
4. Select **Record return decision**.

To reject every returned pack, enter 0 packs to restock. Packs that did not come back count as not returned.

The decision is final. The app records the actor, time, returned and restocked quantities, and reason. A restock posts one stock movement on the original lot, so the lot stays traceable. Correct a mistaken decision through a stock adjustment with its own reason, never by reusing the return.

## Rejected stock

Rejected packs never re-enter sellable stock. Dispose of them under the hub's waste procedure, and record the waste against the lot when it reduces physical stock.

## Escalation

- Contact the warehouse lead when the returned count differs from the dispatched count, the lot is restricted, or a criterion is unclear.
- Raise a food-safety incident with Operations when returned produce shows contamination or a cold-chain break.

## Approval record

| Role | Name | Decision | Date |
| --- | --- | --- | --- |
| Operations lead | | | |
| Food-safety advisor | | | |
| Warehouse lead | | | |
