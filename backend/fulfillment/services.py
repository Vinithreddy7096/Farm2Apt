import secrets

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import F, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from notifications.inbox_service import publish_notice
from accounts.access import staff_roles
from accounts.models import CoordinatorAssignment
from campaigns.models import Campaign
from inventory.services import InventoryConflict, lock_lot, record_movement, settle_reservation
from orders.models import Order
from payments.models import PaymentAttempt, Refund
from payments.services import PaymentConflict, enqueue_refund

from . import credentials
from .models import Fulfillment, FulfillmentEvent, FulfillmentLine, StockReturn


DISPATCHED_STATES = (Fulfillment.State.DISPATCHED, Fulfillment.State.DELIVERED, Fulfillment.State.FAILED)
HANDOFF_STATES = (Fulfillment.State.DELIVERED, Fulfillment.State.FAILED)


class FulfillmentConflict(APIException):
    status_code = 409
    default_code = "fulfillment_conflict"


def available_drivers():
    return get_user_model().objects.filter(is_staff=True, is_active=True, groups__name="driver").order_by("username")


def eligible_for_warehouse(orders):
    return orders.filter(
        qualified_at__isnull=False, status=Order.Status.STAGED, campaign__state=Campaign.State.QUALIFIED,
        payment__status=PaymentAttempt.Status.CAPTURED, payment__eligible_for_qualification=True,
        payment__amount_paise=F("total_paise"),
    )


def _qualified_order(order_id):
    source = get_object_or_404(Order.objects.only("campaign_id"), pk=order_id)
    if source.campaign_id is None:
        raise FulfillmentConflict("This order has no group-buying campaign.")
    # Payments, cutoff, and fulfillment use the same owner locks before taking stock locks.
    campaign = Campaign.objects.select_for_update().get(pk=source.campaign_id)
    order = Order.objects.select_for_update().get(pk=order_id, campaign=campaign)
    if campaign.state != "qualified" or order.qualified_at is None or order.status != Order.Status.STAGED:
        raise FulfillmentConflict("Only qualified orders can be fulfilled.")
    payment = PaymentAttempt.objects.select_for_update().filter(order=order).first()
    if (
        not payment or payment.status != PaymentAttempt.Status.CAPTURED
        or not payment.eligible_for_qualification or payment.amount_paise != order.total_paise
    ):
        raise FulfillmentConflict("Only paid orders can be fulfilled.")
    return order


def _record(fulfillment, actor, action, **details):
    FulfillmentEvent.objects.create(fulfillment=fulfillment, actor=actor, action=action, details=details)


def _lines(order):
    return list(order.items.select_related("reservation__lot", "fulfillment_line"))


def _portion(items, lines, limits):
    quantities = {item["order_line_id"]: item["quantity"] for item in items}
    if quantities.keys() != {line.pk for line in lines}:
        raise ValidationError({"items": "Provide a pack quantity for every order line."})
    if any(quantities[line.pk] > limit for line, limit in zip(lines, limits, strict=True)):
        raise ValidationError({"items": "Line quantities cannot exceed the preceding stage."})
    return quantities


@transaction.atomic
def pick_order(order_id, actor, items):
    order = _qualified_order(order_id)
    lines = _lines(order)
    quantities = _portion(items, lines, [line.quantity for line in lines])
    fulfillment = getattr(order, "fulfillment", None)
    if fulfillment:
        if any(line.fulfillment_line.picked_quantity != quantities[line.pk] for line in lines):
            raise FulfillmentConflict("This order has already been picked with different quantities.")
        return fulfillment
    fulfillment = Fulfillment.objects.create(order=order)
    FulfillmentLine.objects.bulk_create(
        FulfillmentLine(order_line=line, picked_quantity=quantities[line.pk]) for line in lines
    )
    _record(fulfillment, actor, "pick", quantities=quantities)
    return fulfillment


@transaction.atomic
def pack_order(order_id, actor, items):
    order = _qualified_order(order_id)
    fulfillment = getattr(order, "fulfillment", None)
    if fulfillment is None:
        raise FulfillmentConflict("Pick the order before packing it.")
    lines = _lines(order)
    records = [line.fulfillment_line for line in lines]
    quantities = _portion(items, lines, [record.picked_quantity for record in records])
    if fulfillment.state != Fulfillment.State.PICKED:
        if any(record.packed_quantity != quantities[record.pk] for record in records):
            raise FulfillmentConflict("This order has already been packed with different quantities.")
        return fulfillment

    for record in records:
        record.packed_quantity = quantities[record.pk]
    FulfillmentLine.objects.bulk_update(records, ["packed_quantity"])
    fulfillment.state = Fulfillment.State.PACKED
    fulfillment.save(update_fields=["state"])
    _record(fulfillment, actor, "pack", quantities=quantities)
    return fulfillment


@transaction.atomic
def assign_driver(order_id, actor, driver_id):
    order = _qualified_order(order_id)
    fulfillment = getattr(order, "fulfillment", None)
    if fulfillment is None or fulfillment.state == Fulfillment.State.PICKED:
        raise FulfillmentConflict("Pack the order before assigning a stop.")
    if fulfillment.driver_id == driver_id:
        return fulfillment
    if fulfillment.state != Fulfillment.State.PACKED:
        raise FulfillmentConflict("A dispatched stop cannot be reassigned.")
    driver = available_drivers().filter(pk=driver_id).first()
    if driver is None:
        raise ValidationError({"driver_id": "Choose an active driver."})
    fulfillment.driver = driver
    fulfillment.save(update_fields=["driver"])
    _record(fulfillment, actor, "assign", driver_id=driver_id)
    return fulfillment


@transaction.atomic
def dispatch_order(order_id, actor):
    order = _qualified_order(order_id)
    fulfillment = getattr(order, "fulfillment", None)
    if fulfillment and fulfillment.state in DISPATCHED_STATES:
        return fulfillment
    if not fulfillment or fulfillment.state != Fulfillment.State.PACKED or not fulfillment.driver_id:
        raise FulfillmentConflict("Pack the order and assign a driver before dispatch.")
    if "driver" not in staff_roles(fulfillment.driver):
        raise FulfillmentConflict("Assign an active driver before dispatch.")

    lines = sorted(_lines(order), key=lambda line: (line.reservation.lot_id, line.reservation_id))
    if not any(line.fulfillment_line.packed_quantity for line in lines):
        raise FulfillmentConflict("No packs are ready to dispatch. Report the shortage to Procurement.")
    # Settle while holding lot locks in ascending order. A recalled or invalid lot rolls back every line.
    try:
        for line in lines:
            physical_quantity = line.fulfillment_line.packed_quantity * line.inventory_quantity
            settle_reservation(line.reservation_id, physical_quantity, actor=actor)
    except InventoryConflict as exc:
        raise FulfillmentConflict(str(exc)) from exc
    # Refund packs that never left the warehouse now, without waiting for the driver's handoff.
    short_paise = _short_paise(lines)
    _refund(order, "short", short_paise, "Short shipment")
    fulfillment.state = Fulfillment.State.DISPATCHED
    fulfillment.dispatched_at = timezone.now()
    fulfillment.refund_paise = short_paise
    fulfillment.save(update_fields=["state", "dispatched_at", "refund_paise"])
    _record(fulfillment, actor, "dispatch", driver_id=fulfillment.driver_id, refund_paise=short_paise)
    publish_notice("order_dispatched", order)
    publish_notice("delivery_dispatched", order)
    return fulfillment


def _short_paise(lines):
    return sum((line.quantity - line.fulfillment_line.packed_quantity) * line.price_paise for line in lines)


def _refund(order, stage, amount_paise, reason):
    if not amount_paise:
        return
    try:
        enqueue_refund(order, f"fulfillment:{order.pk}:{stage}", amount_paise, reason)
    except PaymentConflict as exc:
        raise FulfillmentConflict("Finance must reconcile the refund before this order can move on.") from exc


@transaction.atomic
def record_handoff(order_id, actor, outcome, proof="", pin=None, *, coordinator=False,
                   method=None, credential=None, request_key=None):
    if settings.VERIFIED_COLLECTION:
        return _verified_handoff(order_id, actor, outcome, proof, coordinator, method, credential, request_key)
    if coordinator:
        raise FulfillmentConflict("Verified collection is unavailable.")
    # Object-level access is checked before fetching or locking another driver's order.
    get_object_or_404(Fulfillment, order_id=order_id, driver=actor, state__in=DISPATCHED_STATES)
    order = _qualified_order(order_id)
    fulfillment = get_object_or_404(Fulfillment, order=order, driver=actor, state__in=DISPATCHED_STATES)
    if fulfillment.drop_off_at:
        raise FulfillmentConflict("This order is with the apartment coordinator.")
    if pin is not None and outcome == Fulfillment.State.DELIVERED:
        if not secrets.compare_digest(pin, order.pickup_pin):
            raise FulfillmentConflict("That pickup PIN does not match this order.")
        proof = f"{proof} · Pickup PIN verified"
    if fulfillment.state in HANDOFF_STATES:
        if (fulfillment.state, fulfillment.proof) != (outcome, proof):
            raise FulfillmentConflict("This stop already has a different recorded handoff.")
        return fulfillment

    return _finish_handoff(order, fulfillment, actor, outcome, proof)


@transaction.atomic
def confirm_drop_off(order_id, actor):
    get_object_or_404(Fulfillment, order_id=order_id, driver=actor, state__in=DISPATCHED_STATES)
    if not settings.VERIFIED_COLLECTION:
        raise FulfillmentConflict("Verified collection is unavailable.")
    order = _qualified_order(order_id)
    fulfillment = get_object_or_404(Fulfillment, order=order, driver=actor)
    if not _building_handover(order):
        raise FulfillmentConflict("This stop requires a doorstep handoff.")
    if fulfillment.drop_off_at is not None:
        return fulfillment
    if fulfillment.state != Fulfillment.State.DISPATCHED:
        raise FulfillmentConflict("This stop is no longer dispatched.")
    fulfillment.drop_off_at = timezone.now()
    fulfillment.save(update_fields=["drop_off_at"])
    _record(fulfillment, actor, "drop_off")
    publish_notice("collection_ready", order)
    return fulfillment


def _building_handover(order):
    return order.handover in (Order.Handover.LOBBY, Order.Handover.SECURITY)


def _verified_handoff(order_id, actor, outcome, proof, coordinator, method, credential, request_key):
    scope = Fulfillment.objects.filter(state__in=DISPATCHED_STATES)
    if coordinator:
        scope = scope.filter(order__apartment__pilot_approved=True, order__apartment__coordinatorassignment__user=actor,
                             order__apartment__coordinatorassignment__active=True)
    else:
        scope = scope.filter(driver=actor)
    get_object_or_404(scope, pk=order_id)
    order = _qualified_order(order_id)
    fulfillment = get_object_or_404(scope, order=order)
    if coordinator:
        get_object_or_404(
            CoordinatorAssignment.objects.select_for_update(),
            user=actor, apartment=order.apartment, active=True, apartment__pilot_approved=True,
        )
        if not _building_handover(order) or not fulfillment.drop_off_at or outcome != Fulfillment.State.DELIVERED:
            raise FulfillmentConflict("Only confirmed apartment drop-offs can be collected here.")
    elif fulfillment.drop_off_at:
        raise FulfillmentConflict("This order is with the apartment coordinator.")
    if outcome == Fulfillment.State.FAILED:
        if fulfillment.state in HANDOFF_STATES:
            if fulfillment.state == outcome and fulfillment.proof == proof:
                return fulfillment
            raise FulfillmentConflict("This stop already has a recorded handoff.")
        return _finish_handoff(order, fulfillment, actor, outcome, proof)
    result = credentials.verify(fulfillment, actor, method, credential, request_key)
    if result is not None:
        return result
    return _finish_handoff(order, fulfillment, actor, outcome, f"Pickup verified by {method.upper()}")


def _finish_handoff(order, fulfillment, actor, outcome, proof):
    failed = outcome == Fulfillment.State.FAILED
    refund_paise = fulfillment.refund_paise
    details = {}
    if failed:
        # Dispatched stock stays consumed. Anything carried back waits for a warehouse quality decision.
        details["stock"] = _await_returns(order)
        # Count every refund intent, pending or settled, so the customer is refunded exactly once in total.
        payment = order.payment
        _refund(order, "failed", payment.amount_paise - _refunded(payment), "Failed handoff")
        refund_paise = _refunded(payment)

    fulfillment.state = outcome
    fulfillment.handoff_at = timezone.now()
    fulfillment.proof = proof
    fulfillment.refund_paise = refund_paise
    fulfillment.save(update_fields=["state", "handoff_at", "proof", "refund_paise"])
    _record(fulfillment, actor, outcome, refund_paise=refund_paise, **details)
    from notifications.services import queue_order_update
    event = "handoff_failed" if failed else "delivered"
    queue_order_update(order, event)
    publish_notice(event, order)
    return fulfillment


def _refunded(payment):
    return Refund.objects.filter(payment=payment).aggregate(total=Sum("amount_paise", default=0))["total"]


def _await_returns(order):
    disposition = []
    for line in sorted(_lines(order), key=lambda line: line.pk):
        packed = line.fulfillment_line.packed_quantity
        if not packed:
            continue
        quantity = packed * line.inventory_quantity
        StockReturn.objects.create(order_line=line, lot_id=line.reservation.lot_id, dispatched_quantity=quantity)
        disposition.append({
            "order_line_id": line.pk, "lot_id": line.reservation.lot_id,
            "quantity": format(quantity, ".3f"), "disposition": "awaiting_return",
        })
    return disposition


@transaction.atomic
def decide_return(order_id, actor, order_line_id, returned_quantity, restock_quantity, reason):
    """Record the quality decision for packs carried back after a failed handoff."""
    pointer = StockReturn.objects.filter(
        order_line_id=order_line_id, order_line__order_id=order_id,
        order_line__order__fulfillment__state=Fulfillment.State.FAILED,
    ).select_related("order_line").only("lot_id", "order_line__inventory_quantity").first()
    if pointer is None:
        raise FulfillmentConflict("Only packs from a failed handoff can be returned.")
    line = pointer.order_line
    packed = FulfillmentLine.objects.get(order_line=line).packed_quantity
    if not 0 <= restock_quantity <= returned_quantity <= packed:
        raise ValidationError({"restock_quantity": "Restock at most what came back, and return at most what was dispatched."})
    returned = returned_quantity * line.inventory_quantity
    restocked = restock_quantity * line.inventory_quantity
    # Lock the lot before the return row, matching every other stock writer.
    lot = lock_lot(pointer.lot_id)
    record = StockReturn.objects.select_for_update().get(pk=pointer.pk)
    if record.state != StockReturn.State.AWAITING:
        if (record.returned_quantity, record.restocked_quantity, record.reason) != (returned, restocked, reason):
            raise FulfillmentConflict("This return already has a different quality decision.")
        return record
    if restocked:
        if lot.restricted_at:
            raise FulfillmentConflict("This lot is under recall. Record the return as rejected.")
        try:
            record_movement(lot, "return_restock", f"return:{record.pk}", on_hand=restocked, actor=actor, reason=reason)
        except InventoryConflict as exc:
            raise FulfillmentConflict(str(exc)) from exc
    record.state = StockReturn.State.RESTOCKED if restocked else StockReturn.State.REJECTED
    record.returned_quantity = returned
    record.restocked_quantity = restocked
    record.reason = reason
    record.decided_by = actor
    record.decided_at = timezone.now()
    record.save(update_fields=["state", "returned_quantity", "restocked_quantity", "reason", "decided_by", "decided_at"])
    _record(Fulfillment.objects.get(pk=order_id), actor, "return", order_line_id=line.pk, lot_id=lot.pk,
            returned=format(returned, ".3f"), restocked=format(restocked, ".3f"), reason=reason)
    return record
