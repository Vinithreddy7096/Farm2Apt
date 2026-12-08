from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP

from django.db.models import F, Q, Sum

from fulfillment.models import Fulfillment, StockReturn
from inventory.models import Movement
from orders.models import Order, OrderLine
from payments.models import PaymentAttempt, ProviderEvent, Refund, SimulatedIntent
from procurement.models import Receipt
from settlements.models import PayableLine
from settlements.services import payable_amount


def rate(numerator, denominator, definition):
    return {
        "numerator": numerator, "denominator": denominator,
        "value": numerator / denominator if denominator else None, "definition": definition,
    }


def describe(cycle):
    return {
        "id": cycle.pk, "label": cycle.label, "kind": cycle.kind, "campaign_id": cycle.campaign_id,
        "apartment": {"id": cycle.campaign.apartment_id, "name": cycle.campaign.apartment.name},
        "period": {
            "starts_at": cycle.campaign.window.starts_at, "ends_at": cycle.campaign.window.ends_at,
            "cutoff_at": cycle.campaign.cutoff_at,
        },
    }


def report(cycle):
    orders = cycle.campaign.orders.all()
    lines = OrderLine.objects.filter(order__in=orders).select_related(
        "order__fulfillment", "fulfillment_line", "reservation__lot",
    )
    receipts = {receipt.pk: receipt for receipt in Receipt.objects.filter(
        cyclereceipt__cycle=cycle,
    ).select_related("order")}
    receipt_ids = receipts.keys()
    fill = defaultdict(lambda: [0, 0])
    shortage = 0
    used_receipt_ids = set()
    for line in lines:
        fulfillment = getattr(line.order, "fulfillment", None)
        packed_line = getattr(line, "fulfillment_line", None)
        packed = (packed_line.packed_quantity or 0) if packed_line else 0
        delivered = packed if fulfillment and fulfillment.state == Fulfillment.State.DELIVERED else 0
        pack_counts = fill[(line.pack_id, line.product_name, line.name, line.unit, str(line.inventory_quantity))]
        pack_counts[0] += delivered
        pack_counts[1] += line.quantity
        if fulfillment and fulfillment.state in (
            Fulfillment.State.DISPATCHED, Fulfillment.State.DELIVERED, Fulfillment.State.FAILED,
        ):
            shortage += line.quantity - packed
            if packed:
                used_receipt_ids.add(line.reservation.lot.receipt_id)

    handoffs = Fulfillment.objects.filter(order__in=orders)
    completed = handoffs.filter(state=Fulfillment.State.DELIVERED)
    completed_count = completed.count()
    on_time = completed.filter(handoff_at__gte=F("order__starts_at"), handoff_at__lte=F("order__ends_at")).count()
    order_count = orders.count()
    discarded = defaultdict(Decimal)
    received = defaultdict(Decimal)
    for receipt in receipts.values():
        key = (receipt.order.product, receipt.order.unit)
        received[key] += receipt.accepted + receipt.rejected + receipt.quarantined
        discarded[key] += receipt.rejected
    for movement in Movement.objects.filter(
        lot__receipt_id__in=receipt_ids, action__in=("waste", "quarantine_reject"),
    ).select_related("lot"):
        receipt = receipts[movement.lot.receipt_id]
        discarded[(receipt.order.product, receipt.order.unit)] += -(
            movement.held_delta if movement.action == "quarantine_reject" else movement.on_hand_delta
        )
    returns = StockReturn.objects.filter(lot__receipt_id__in=receipt_ids).exclude(
        state=StockReturn.State.AWAITING,
    ).select_related("lot__receipt__order")
    for returned in returns:
        source_order = returned.lot.receipt.order
        discarded[(source_order.product, source_order.unit)] += returned.returned_quantity - returned.restocked_quantity

    payments = PaymentAttempt.objects.filter(order__in=orders)
    captured = payments.filter(status=PaymentAttempt.Status.CAPTURED)
    refunds = Refund.objects.filter(payment__in=payments)
    succeeded = refunds.filter(status=Refund.Status.SUCCEEDED)
    captured_paise = captured.aggregate(total=Sum("amount_paise", default=0))["total"]
    refunded_paise = succeeded.aggregate(total=Sum("amount_paise", default=0))["total"]
    net_revenue = captured_paise - refunded_paise
    acceptance = Movement.objects.filter(
        lot__receipt_id__in=receipt_ids, action__in=("receipt", "quarantine_release"), on_hand_delta__gt=0,
    ).select_related("lot__receipt__order")
    expected = sum(payable_amount(source.on_hand_delta, source.lot.receipt.order.price_paise) for source in acceptance)
    payable = PayableLine.objects.filter(source__in=acceptance).select_related("settlement")
    booked = sum(line.amount_paise for line in payable)
    settlement_ids = {line.settlement_id for line in payable}
    settlements = {line.settlement_id: line.settlement for line in payable}
    complete_ids = settlement_ids - set(PayableLine.objects.filter(settlement_id__in=settlement_ids).exclude(
        source__lot__receipt_id__in=receipt_ids,
    ).values_list("settlement_id", flat=True))
    adjustments = sum(settlements[row_id].adjustments.aggregate(total=Sum("amount_paise", default=0))["total"]
                      for row_id in complete_ids)
    unpaid = sum(line.amount_paise for line in payable if line.settlement.status != "paid")
    unpaid += sum(settlements[row_id].adjustments.aggregate(total=Sum("amount_paise", default=0))["total"]
                  for row_id in complete_ids if settlements[row_id].status != "paid")
    unmatched_refunds = ~Q(status=Refund.Status.SUCCEEDED)
    if cycle.kind == cycle.Kind.SYNTHETIC:
        unmatched_refunds |= ~Q(simulated_receipt__amount_paise=F("amount_paise"),
                                simulated_receipt__provider_refund_id=F("provider_refund_id"))
    pending_refunds = refunds.filter(unmatched_refunds).count()
    unresolved_attempts = ProviderEvent.objects.filter(
        attempt__in=payments, status=ProviderEvent.Status.EXCEPTION, resolved_at__isnull=True,
    ).values("attempt_id")
    capture_issues = Q(pk__in=unresolved_attempts)
    if cycle.kind == cycle.Kind.SYNTHETIC:
        capture_issues |= Q(simulated_intent__status=SimulatedIntent.Status.CAPTURED) & ~Q(
            status=PaymentAttempt.Status.CAPTURED,
        )
    capture_exceptions = payments.filter(capture_issues).count()
    missing_receipts = sorted(used_receipt_ids - receipt_ids)
    shared_receipts = list(OrderLine.objects.filter(
        reservation__lot__receipt_id__in=receipt_ids,
        fulfillment_line__packed_quantity__gt=0,
        order__fulfillment__state__in=(Fulfillment.State.DISPATCHED, Fulfillment.State.DELIVERED, Fulfillment.State.FAILED),
    ).exclude(order__campaign_id=cycle.campaign_id).order_by("reservation__lot__receipt_id").values_list(
        "reservation__lot__receipt_id", flat=True,
    ).distinct())
    costs = {
        "procurement": expected + adjustments if (
            receipt_ids and not missing_receipts and not shared_receipts and complete_ids == settlement_ids
        ) else None,
        "packing": cycle.packing_paise, "payment": cycle.payment_paise, "delivery": cycle.delivery_paise,
    }
    missing = [name for name, value in costs.items() if value is None]
    known_total = net_revenue - sum(value for value in costs.values() if value is not None)
    per_order = int((Decimal(known_total) / completed_count).quantize(
        Decimal("1"), rounding=ROUND_HALF_UP,
    )) if completed_count and not missing else None
    return {
        **describe(cycle), "orders": order_count, "completed_handoffs": completed_count,
        "failed_handoffs": handoffs.filter(state=Fulfillment.State.FAILED).count(),
        "shortage_packs": shortage, "complaints": cycle.complaints,
        "captured_before_cutoff": captured.filter(captured_at__lt=cycle.campaign.cutoff_at).count(),
        "fill": [{"pack_id": key[0], "product": key[1], "pack": key[2], "unit": key[3], "pack_size": key[4],
                  **rate(counts[0], counts[1], "Delivered packs / placed packs of the same size")}
                 for key, counts in sorted(fill.items())],
        "on_time": rate(on_time, completed_count, "Delivered handoffs within the order window / delivered handoffs"),
        "wastage": [{"product": key[0], "unit": key[1],
                     **rate(discarded[key], quantity, "Discarded quantity / received quantity for linked receipts")}
                    for key, quantity in sorted(received.items())],
        "cancellations": rate(orders.filter(status=Order.Status.CANCELLED).count(), order_count,
                              "Cancelled orders / placed orders"),
        "contribution": {"captured_paise": captured_paise, "successful_refunds_paise": refunded_paise,
                         "net_revenue_paise": net_revenue, "costs_paise": costs, "missing": missing,
                         "provisional": bool(missing or pending_refunds or capture_exceptions or booked != expected),
                         "per_completed_order_paise": per_order, "completed_orders": completed_count},
        "reconciliation": {"expected_paise": expected, "booked_paise": booked, "adjustments_paise": adjustments,
                           "variance_paise": booked - expected, "unpaid_paise": unpaid + expected - booked,
                           "unmatched_captures": capture_exceptions, "unmatched_refunds": pending_refunds,
                           "unlinked_receipt_ids": missing_receipts,
                           "shared_receipt_ids": shared_receipts,
                           "shared_settlements": len(settlement_ids - complete_ids)},
    }
