from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError

from inventory.models import StockLot
from inventory.services import InventoryConflict, lock_lot, record_movement

from .models import PurchaseOrder, Receipt
from .services import Conflict


@transaction.atomic
def post_receipt(actor, order_id, request_key, unit, **dispositions):
    order = get_object_or_404(
        PurchaseOrder.objects.select_for_update(), pk=order_id, status=PurchaseOrder.Status.ISSUED
    )
    if unit != order.unit:
        raise ValidationError({"unit": "Use the purchase order unit."})
    if order.supplier_response == PurchaseOrder.SupplierResponse.DECLINED:
        raise Conflict("The farmer declined this order.")
    existing = order.receipts.filter(request_key=request_key).first()
    if existing:
        if any(getattr(existing, field) != value for field, value in dispositions.items()):
            raise Conflict("This key already belongs to a different receipt.")
        return existing, False
    received = dispositions["accepted"] + dispositions["rejected"] + dispositions["quarantined"]
    if received > order.remaining_quantity:
        raise Conflict("The receipt exceeds the remaining order quantity.")
    receipt = Receipt.objects.create(order=order, request_key=request_key, actor=actor, **dispositions)
    lot = StockLot.objects.create(receipt=receipt, code=f"LOT-{receipt.pk:08d}")
    record_movement(lot, "receipt", receipt.pk, on_hand=receipt.accepted, held=receipt.quarantined, actor=actor)
    order.received_quantity += received
    order.save(update_fields=["received_quantity"])
    return receipt, True


@transaction.atomic
def decide_quarantine(actor, lot_id, request_key, action, quantity, reason):
    lot = lock_lot(lot_id)
    reference = str(request_key)
    movement_action = f"quarantine_{action}"
    previous = lot.movements.filter(action__startswith="quarantine_", reference=reference).first()
    if previous:
        if (previous.action, previous.held_delta, previous.reason) != (movement_action, -quantity, reason):
            raise Conflict("This key already belongs to a different quarantine decision.")
        return lot, False
    try:
        record_movement(
            lot, movement_action, reference, held=-quantity,
            on_hand=quantity if action == "release" else 0, actor=actor, reason=reason,
        )
    except InventoryConflict as exc:
        raise Conflict(str(exc)) from exc
    return lot, True
