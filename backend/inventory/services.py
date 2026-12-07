from decimal import Decimal, InvalidOperation
from uuid import UUID

from django.db import transaction
from django.db.models import Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone

from .models import Movement, Reservation, StockLot

MAX_QUANTITY = Decimal("999999999.999")
STEP = Decimal("0.001")


class InventoryConflict(Exception):
    pass


def normalized_quantity(quantity):
    try:
        value = Decimal(str(quantity))
        if value.is_finite() and abs(value) <= MAX_QUANTITY and value == value.quantize(STEP):
            return value
    except (InvalidOperation, ValueError):
        pass
    raise ValueError("Quantity must fit the three-decimal lot unit.")


def positive_quantity(quantity):
    value = normalized_quantity(quantity)
    if value <= 0:
        raise ValueError("Quantity must be positive.")
    return value


def lock_lot(lot_id):
    return get_object_or_404(StockLot.objects.select_for_update(), pk=lot_id)


def record_movement(lot, action, reference, *, on_hand=0, reserved=0, held=0, actor=None, reason=""):
    """Call within a transaction holding the lot row lock, or on a newly created lot."""
    new_on_hand = lot.on_hand + on_hand
    new_reserved = lot.reserved + reserved
    new_held = lot.held + held
    if not (0 <= new_reserved <= new_on_hand <= MAX_QUANTITY and 0 <= new_held <= MAX_QUANTITY):
        raise InventoryConflict("The requested change exceeds available stock or the lot balance.")
    movement = Movement.objects.create(
        lot=lot, action=action, reference=str(reference), actor=actor, reason=reason,
        on_hand_delta=on_hand, reserved_delta=reserved, held_delta=held,
    )
    lot.on_hand, lot.reserved, lot.held = new_on_hand, new_reserved, new_held
    lot.save(update_fields=["on_hand", "reserved", "held"])
    return movement


def available_stock(lot_id):
    return StockLot.objects.only("on_hand", "reserved", "restricted_at").get(pk=lot_id).available


@transaction.atomic
def reserve_stock(lot_id, quantity, request_key, *, actor=None):
    quantity = positive_quantity(quantity)
    key = UUID(str(request_key))
    lot = lock_lot(lot_id)
    existing = lot.reservations.filter(request_key=key).first()
    if existing:
        if existing.quantity != quantity:
            raise InventoryConflict("This key belongs to a different reservation quantity.")
        return existing
    if quantity > lot.available:
        raise InventoryConflict("Insufficient available stock.")
    reservation = Reservation.objects.create(lot=lot, request_key=key, quantity=quantity)
    record_movement(lot, "reserve", reservation.pk, reserved=quantity, actor=actor)
    return reservation


@transaction.atomic
def finish_reservation(reservation_id, target, *, actor=None, consume_quantity=None):
    if target not in {Reservation.State.CONSUMED, Reservation.State.RELEASED}:
        raise ValueError("Choose consumption or release for a reservation.")
    # Every writer locks the lot before locking or updating a reservation.
    current = get_object_or_404(Reservation.objects.only("lot_id"), pk=reservation_id)
    lot = lock_lot(current.lot_id)
    reservation = Reservation.objects.select_for_update().get(pk=reservation_id)
    quantity = 0
    if target == Reservation.State.CONSUMED:
        quantity = reservation.quantity if consume_quantity is None else consume_quantity
        if not 0 < quantity <= reservation.quantity:
            raise InventoryConflict("The dispatch quantity exceeds the reservation.")
        if quantity < reservation.quantity:
            target = Reservation.State.PARTIAL
    if reservation.state == target:
        if target == Reservation.State.PARTIAL and not lot.movements.filter(
            action="consume", reference=str(reservation.pk), on_hand_delta=-quantity,
        ).exists():
            raise InventoryConflict("This reservation already fulfilled a different quantity.")
        return reservation
    if reservation.state != Reservation.State.ACTIVE:
        raise InventoryConflict("This reservation already has a different terminal state.")
    if quantity and lot.restricted_at:
        raise InventoryConflict("This lot is restricted and cannot be fulfilled.")
    if quantity:
        record_movement(lot, "consume", reservation.pk, on_hand=-quantity, reserved=-quantity, actor=actor)
    unused = reservation.quantity - quantity
    if unused:
        record_movement(lot, "release", reservation.pk, reserved=-unused, actor=actor)
    reservation.state = target
    reservation.closed_at = timezone.now()
    reservation.save(update_fields=["state", "closed_at"])
    return reservation


def release_reservation(reservation_id, *, actor=None):
    return finish_reservation(reservation_id, Reservation.State.RELEASED, actor=actor)


def consume_reservation(reservation_id, *, actor=None):
    return finish_reservation(reservation_id, Reservation.State.CONSUMED, actor=actor)


def settle_reservation(reservation_id, consumed_quantity, *, actor=None):
    """Close a hold, consuming the dispatched portion and releasing the rest."""
    quantity = normalized_quantity(consumed_quantity)
    if quantity == 0:
        return release_reservation(reservation_id, actor=actor)
    return finish_reservation(reservation_id, Reservation.State.CONSUMED, actor=actor, consume_quantity=quantity)


@transaction.atomic
def change_stock(lot_id, delta, request_key, actor, reason, action):
    delta = normalized_quantity(delta)
    reason = reason.strip()
    if not delta or not reason or len(reason) > 500:
        raise ValueError("A nonzero change and a reason of at most 500 characters are required.")
    key = str(UUID(str(request_key)))
    lot = lock_lot(lot_id)
    previous = lot.movements.filter(action=action, reference=key).first()
    if previous:
        if (previous.on_hand_delta, previous.reason) != (delta, reason):
            raise InventoryConflict("This key belongs to a different stock change.")
        return previous
    return record_movement(lot, action, key, on_hand=delta, actor=actor, reason=reason)


def adjust_stock(lot_id, delta, request_key, actor, reason):
    return change_stock(lot_id, delta, request_key, actor, reason, "adjust")


def waste_stock(lot_id, quantity, request_key, actor, reason):
    return change_stock(lot_id, -positive_quantity(quantity), request_key, actor, reason, "waste")


@transaction.atomic
def reconcile_lot(lot_id):
    lot = lock_lot(lot_id)
    balances = lot.movements.aggregate(
        on_hand=Sum("on_hand_delta", default=0),
        reserved=Sum("reserved_delta", default=0),
        held=Sum("held_delta", default=0),
    )
    if balances != {"on_hand": lot.on_hand, "reserved": lot.reserved, "held": lot.held}:
        raise InventoryConflict("Lot balances do not match the movement ledger.")
    active = lot.reservations.filter(state=Reservation.State.ACTIVE).aggregate(total=Sum("quantity", default=0))
    if active["total"] != lot.reserved:
        raise InventoryConflict("The reserved balance does not match active reservations.")
    return balances


@transaction.atomic
def restrict_lot(lot_id, actor, reason):
    reason = reason.strip()
    if not reason or len(reason) > 500:
        raise ValueError("A recall restriction reason is required.")
    lot = lock_lot(lot_id)
    if not lot.restricted_at:
        record_movement(lot, "recall_restrict", lot.pk, actor=actor, reason=reason)
        lot.restricted_at = timezone.now()
        lot.save(update_fields=["restricted_at"])
    return lot


@transaction.atomic
def trace_lot(code):
    lot = StockLot.objects.select_related("receipt__order").select_for_update(of=("self",)).get(code=code)
    reservations = list(lot.reservations.order_by("pk").values_list(
        "pk", "order_line__order_id", "order_line__order__fulfillment__state",
    ))
    return {
        "lot_code": lot.code,
        "receipt_id": lot.receipt_id,
        "purchase_order_id": lot.receipt.order_id,
        "supplier_id": lot.receipt.order.supplier_id,
        "unit": lot.receipt.order.unit,
        "on_hand": lot.on_hand,
        "held": lot.held,
        "reserved": lot.reserved,
        "available": lot.available,
        "restricted_at": lot.restricted_at,
        "reservation_ids": [reservation_id for reservation_id, _, _ in reservations],
        "resident_orders": [
            {"reservation_id": reservation_id, "order_id": order_id, "fulfillment_state": state}
            for reservation_id, order_id, state in reservations if order_id is not None
        ],
    }
