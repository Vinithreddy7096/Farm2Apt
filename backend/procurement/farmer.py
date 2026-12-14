"""The farmer's side of an issued purchase order, and the staff actions that answer it."""

from decimal import Decimal

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from accounts.models import SupplierProfile
from suppliers.access import IsProcurement, own_profile

from .models import AdjustmentRequest, OrderEvent, PurchaseOrder
from .services import Conflict, snapshot

Response_ = PurchaseOrder.SupplierResponse
# Order events a farmer sees on their timeline. Staff reasons stay internal.
FARMER_EVENTS = frozenset({
    "issued", "pickup_scheduled", "accepted", "declined", "adjust_requested", "adjust_approved", "adjust_rejected",
    "terms_changed", "marked_ready", "picked_up", "hub_drop_off",
})


class RespondInput(serializers.Serializer):
    decision = serializers.ChoiceField(choices=["accept", "decline"])
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")

    def validate(self, attrs):
        if attrs["decision"] == "decline" and not attrs["reason"].strip():
            raise serializers.ValidationError({"reason": "Tell procurement why you are declining."})
        return attrs


class AdjustmentInput(serializers.Serializer):
    request_key = serializers.UUIDField()
    quantity = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))
    price_paise = serializers.IntegerField(min_value=1, max_value=2_147_483_647)
    reason = serializers.ChoiceField(choices=AdjustmentRequest.Reason)
    note = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


class ReadyInput(serializers.Serializer):
    crates = serializers.IntegerField(min_value=1, max_value=999, required=False, allow_null=True)


class PickupInput(serializers.Serializer):
    pickup_at = serializers.DateTimeField()


class ResolveInput(serializers.Serializer):
    decision = serializers.ChoiceField(choices=["approve", "reject"])
    response = serializers.CharField(max_length=500)


def quality(order):
    """Accepted, rejected and still-held quantities, counting quarantine decisions made after receipt."""
    accepted = rejected = held = Decimal(0)
    receipts = []
    for receipt in order.receipts.all():
        released = quarantine_rejected = Decimal(0)
        lot = getattr(receipt, "lot", None)
        for movement in (lot.movements.all() if lot else ()):
            if movement.action == "quarantine_release":
                released -= movement.held_delta
            elif movement.action == "quarantine_reject":
                quarantine_rejected -= movement.held_delta
        accepted += receipt.accepted + released
        rejected += receipt.rejected + quarantine_rejected
        held += lot.held if lot else 0
        receipts.append({
            "id": receipt.pk, "created_at": receipt.created_at, "accepted": str(receipt.accepted),
            "rejected": str(receipt.rejected), "quarantined": str(receipt.quarantined),
            "rejected_reason": receipt.rejected_reason, "quarantine_reason": receipt.quarantine_reason,
            "released": str(released), "quarantine_rejected": str(quarantine_rejected),
        })
    return {"accepted": str(accepted), "rejected": str(rejected), "held": str(held), "receipts": receipts}


def stage(order, settlements):
    if order.supplier_response == Response_.DECLINED:
        return "declined"
    if order.supplier_response == Response_.PENDING:
        return "new"
    if settlements and all(row["status"] == "paid" for row in settlements) and order.remaining_quantity == 0:
        return "settled"
    if order.received_quantity > 0:
        return "received"
    # A missing reverse one-to-one raises an AttributeError subclass, so getattr's default applies.
    pickup = getattr(order, "farm_pickup", None)
    if pickup is not None and pickup.picked_up_at:
        return "collected"
    return "ready" if order.ready_at else "accepted"


def adjustment_data(entry):
    return {
        "id": entry.pk, "quantity": str(entry.quantity), "price_paise": entry.price_paise, "reason": entry.reason,
        "note": entry.note, "status": entry.status, "response": entry.response, "created_at": entry.created_at,
        "resolved_at": entry.resolved_at,
    }


def farmer_order_data(order):
    from settlements.services import total_paise

    settlements = [
        {"id": row.pk, "status": row.status,
         "total_paise": row.approved_total_paise if row.approved_total_paise is not None else total_paise(row),
         "approved_at": row.approved_at, "paid_at": row.paid_at, "payout_reference": row.payout_reference}
        for row in order.settlements.all()
    ]
    qc = quality(order)
    return {
        "id": order.pk, "offer_id": order.offer_id, "product": order.product, "unit": order.unit,
        "grade": order.offer.grade, "harvest_start": order.harvest_start, "harvest_end": order.harvest_end,
        "quantity": str(order.quantity), "price_paise": order.price_paise,
        "original_quantity": str(order.original_quantity), "original_price_paise": order.original_price_paise,
        "issued_at": order.issued_at, "pickup_at": order.pickup_at, "supplier_response": order.supplier_response,
        "responded_at": order.responded_at, "response_reason": order.response_reason, "ready_at": order.ready_at,
        "crates": order.crates, "received_quantity": str(order.received_quantity),
        "remaining_quantity": str(order.remaining_quantity), "stage": stage(order, settlements),
        "quality": qc, "settlements": settlements, "pickup": _pickup(order),
        "adjustments": [adjustment_data(entry) for entry in order.adjustments.all()],
        "events": [
            {"action": event.action, "created_at": event.created_at,
             **({"before": event.before, "after": event.after} if event.action in ("terms_changed", "pickup_scheduled") else {})}
            for event in order.history.all() if event.action in FARMER_EVENTS
        ],
    }


def _pickup(order):
    from logistics.views import pickup_summary

    return pickup_summary(order)


def farmer_orders(profile):
    return PurchaseOrder.objects.filter(supplier=profile, status=PurchaseOrder.Status.ISSUED).select_related(
        "offer", "farm_pickup__driver",
    ).prefetch_related(
        "receipts__lot__movements", "adjustments", "history", "settlements__lines", "settlements__adjustments",
    )


def _require_approved(profile):
    if profile.status != SupplierProfile.Status.APPROVED:
        raise PermissionDenied("Only approved suppliers can respond to purchase orders.")


def _lock(profile, pk):
    return get_object_or_404(
        PurchaseOrder.objects.select_for_update().filter(supplier=profile, status=PurchaseOrder.Status.ISSUED), pk=pk,
    )


def _close_open_adjustments(order):
    order.adjustments.filter(status=AdjustmentRequest.Status.OPEN).update(
        status=AdjustmentRequest.Status.WITHDRAWN, resolved_at=timezone.now(),
    )


@transaction.atomic
def respond(profile, user, pk, decision, reason):
    order = _lock(profile, pk)
    target = Response_.ACCEPTED if decision == "accept" else Response_.DECLINED
    if order.supplier_response == target:
        return order
    if order.supplier_response != Response_.PENDING:
        raise Conflict("You already answered this purchase order.")
    if target == Response_.ACCEPTED:
        _require_approved(profile)
    order.supplier_response = target
    order.responded_at = timezone.now()
    order.response_reason = reason.strip()
    order.save(update_fields=["supplier_response", "responded_at", "response_reason"])
    _close_open_adjustments(order)
    OrderEvent.objects.create(order=order, actor=user, action=target, reason=order.response_reason)
    return order


@transaction.atomic
def request_adjustment(profile, user, pk, request_key, quantity, price_paise, reason, note):
    order = _lock(profile, pk)
    existing = order.adjustments.filter(request_key=request_key).first()
    if existing is not None:
        if (existing.quantity, existing.price_paise, existing.reason, existing.note) != (quantity, price_paise, reason, note):
            raise Conflict("This request key already belongs to a different adjustment.")
        return existing, False
    _require_approved(profile)
    if order.supplier_response != Response_.PENDING or order.received_quantity > 0:
        raise Conflict("Adjustments can only be requested before you accept the order.")
    if order.adjustments.filter(status=AdjustmentRequest.Status.OPEN).exists():
        raise Conflict("Wait for procurement to answer your earlier adjustment request.")
    if (quantity, price_paise) == (order.quantity, order.price_paise):
        raise ValidationError({"quantity": "Change the quantity or the rate to request an adjustment."})
    entry = AdjustmentRequest.objects.create(
        order=order, request_key=request_key, requested_by=user, quantity=quantity, price_paise=price_paise,
        reason=reason, note=note.strip(),
    )
    OrderEvent.objects.create(order=order, actor=user, action="adjust_requested", reason=entry.note,
                              before=snapshot(order.quantity, order.price_paise), after=snapshot(quantity, price_paise))
    return entry, True


@transaction.atomic
def mark_ready(profile, user, pk, crates=None):
    order = _lock(profile, pk)
    if order.ready_at is not None:
        return order
    if order.supplier_response != Response_.ACCEPTED:
        raise Conflict("Accept the purchase order before marking it ready.")
    if order.remaining_quantity <= 0:
        raise Conflict("This order has already been fully received.")
    order.ready_at = timezone.now()
    order.crates = crates
    order.save(update_fields=["ready_at", "crates"])
    OrderEvent.objects.create(order=order, actor=user, action="marked_ready", after={"crates": crates})
    return order


@transaction.atomic
def schedule_pickup(actor, pk, pickup_at):
    order = get_object_or_404(PurchaseOrder.objects.select_for_update(), pk=pk)
    if order.received_quantity > 0 or order.supplier_response == Response_.DECLINED:
        raise Conflict("Pickup can only be scheduled before the produce is received.")
    if order.pickup_at == pickup_at:
        return order
    before = {"pickup_at": order.pickup_at.isoformat() if order.pickup_at else None}
    order.pickup_at = pickup_at
    order.save(update_fields=["pickup_at"])
    OrderEvent.objects.create(order=order, actor=actor, action="pickup_scheduled", before=before,
                              after={"pickup_at": pickup_at.isoformat()})
    return order


@transaction.atomic
def resolve_adjustment(actor, pk, decision, response):
    source = get_object_or_404(AdjustmentRequest.objects.only("order_id"), pk=pk)
    order = PurchaseOrder.objects.select_for_update().get(pk=source.order_id)
    entry = AdjustmentRequest.objects.select_for_update().get(pk=pk)
    target = AdjustmentRequest.Status.APPROVED if decision == "approve" else AdjustmentRequest.Status.REJECTED
    if entry.status == target and entry.response == response:
        return entry
    if entry.status != AdjustmentRequest.Status.OPEN:
        raise Conflict("This adjustment request was already answered.")
    if target == AdjustmentRequest.Status.APPROVED:
        if order.status != PurchaseOrder.Status.ISSUED or order.received_quantity > 0 \
                or order.supplier_response != Response_.PENDING:
            raise Conflict("The order changed. It can no longer take these terms.")
        before, after = snapshot(order.quantity, order.price_paise), snapshot(entry.quantity, entry.price_paise)
        order.quantity, order.price_paise = entry.quantity, entry.price_paise
        # The farmer proposed these exact terms, so approving them is also the farmer's acceptance.
        order.supplier_response = Response_.ACCEPTED
        order.responded_at = timezone.now()
        order.save(update_fields=["quantity", "price_paise", "supplier_response", "responded_at"])
        OrderEvent.objects.create(order=order, actor=actor, action="terms_changed",
                                  reason=f"Farmer adjustment approved: {response}", before=before, after=after)
    entry.status = target
    entry.response = response
    entry.resolved_by = actor
    entry.resolved_at = timezone.now()
    entry.save(update_fields=["status", "response", "resolved_by", "resolved_at"])
    OrderEvent.objects.create(order=order, actor=actor, action=f"adjust_{target}", reason=response)
    return entry


# Farmer views

@never_cache
@api_view(["GET"])
def orders(request):
    return Response([farmer_order_data(order) for order in farmer_orders(own_profile(request.user))])


@never_cache
@api_view(["GET"])
def order(request, pk):
    return Response(farmer_order_data(get_object_or_404(farmer_orders(own_profile(request.user)), pk=pk)))


def _fresh(profile, pk):
    return farmer_order_data(farmer_orders(profile).get(pk=pk))


@never_cache
@api_view(["POST"])
def respond_view(request, pk):
    profile = own_profile(request.user)
    data = RespondInput(data=request.data)
    data.is_valid(raise_exception=True)
    respond(profile, request.user, pk, **data.validated_data)
    return Response(_fresh(profile, pk))


@never_cache
@api_view(["POST"])
def adjustment_view(request, pk):
    profile = own_profile(request.user)
    data = AdjustmentInput(data=request.data)
    data.is_valid(raise_exception=True)
    _, created = request_adjustment(profile, request.user, pk, **data.validated_data)
    return Response(_fresh(profile, pk), status=201 if created else 200)


@never_cache
@api_view(["POST"])
def ready_view(request, pk):
    profile = own_profile(request.user)
    data = ReadyInput(data=request.data)
    data.is_valid(raise_exception=True)
    mark_ready(profile, request.user, pk, data.validated_data.get("crates"))
    return Response(_fresh(profile, pk))


# Staff views

@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
def pickup_view(request, pk):
    from .serializers import OrderSerializer

    data = PickupInput(data=request.data)
    data.is_valid(raise_exception=True)
    return Response(OrderSerializer(schedule_pickup(request.user, pk, data.validated_data["pickup_at"])).data)


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
def resolve_view(request, pk):
    from .serializers import OrderSerializer

    data = ResolveInput(data=request.data)
    data.is_valid(raise_exception=True)
    entry = resolve_adjustment(request.user, pk, **data.validated_data)
    order = PurchaseOrder.objects.select_related("supplier__user").prefetch_related("history", "adjustments").get(pk=entry.order_id)
    return Response(OrderSerializer(order).data)
