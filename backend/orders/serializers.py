from datetime import UTC

from django.utils import timezone
from django.conf import settings
from rest_framework import serializers

from .models import Order


class CartLine(serializers.Serializer):
    pack_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    quantity = serializers.IntegerField(min_value=1, max_value=1000)


class Cart(serializers.Serializer):
    apartment_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    window_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    campaign_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1, required=False)
    items = CartLine(many=True, allow_empty=False, max_length=20)

    def validate_items(self, items):
        if len({item["pack_id"] for item in items}) != len(items):
            raise serializers.ValidationError("Combine quantities for each pack in a single line.")
        return sorted(items, key=lambda item: item["pack_id"])


class Placement(Cart):
    request_key = serializers.UUIDField()
    quote_version = serializers.RegexField(r"\A[0-9a-f]{64}\Z")
    handover = serializers.ChoiceField(choices=Order.Handover.choices, default=Order.Handover.DOORSTEP)
    handover_note = serializers.CharField(max_length=200, required=False, default="", allow_blank=True, trim_whitespace=True)
    if_unavailable = serializers.ChoiceField(choices=Order.IfUnavailable.choices, default=Order.IfUnavailable.REFUND)


class Cancellation(serializers.Serializer):
    reason = serializers.CharField(max_length=500)


class ResidentCancellation(serializers.Serializer):
    reason = serializers.CharField(max_length=500, required=False)


def _cancelled_by(order):
    if order.status != "cancelled":
        return None
    campaign = order.campaign if order.campaign_id else None
    # Campaign-wide outcomes cancel each order with the campaign's decision reason, whoever triggered them.
    if order.cancelled_by_id is None or (
        campaign and campaign.state in ("cancelled", "missed") and order.cancellation_reason == campaign.decision_reason
    ):
        return "campaign"
    return "resident" if order.cancelled_by_id == order.resident_id else "support"


def cancellation_data(order):
    campaign = order.campaign if order.campaign_id else None
    return {
        "self_service_until": timestamp(campaign.cutoff_at) if campaign else None,
        "self_service_available": bool(
            campaign and order.status == "staged" and campaign.state == "open" and timezone.now() < campaign.cutoff_at
        ),
        "cancelled_by": _cancelled_by(order),
    }


def preferences_data(order):
    return {"handover": order.handover, "handover_note": order.handover_note, "if_unavailable": order.if_unavailable}


def timestamp(value):
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z") if value else None


TRACKED_STEPS = ("pick", "pack", "dispatch")


def tracking_data(order):
    """Delivery progress from the warehouse ledger: confirmed, picked, packed, out for delivery, handed over."""
    fulfillment = getattr(order, "fulfillment", None)
    reached = {}
    if fulfillment:
        for event in fulfillment.events.all():
            reached.setdefault(event.action, timestamp(event.created_at))
    steps = [{"key": "confirmed", "at": timestamp(order.created_at)}]
    steps += [{"key": action, "at": reached.get(action)} for action in TRACKED_STEPS]
    final = fulfillment.state if fulfillment and fulfillment.state in ("delivered", "failed") else "delivered"
    steps.append({"key": final, "at": timestamp(fulfillment.handoff_at) if fulfillment else None})
    return {
        "state": fulfillment.state if fulfillment else "ready",
        "steps": steps,
        "refund_paise": fulfillment.refund_paise if fulfillment else 0,
    }


def order_data(order, resident=False):
    data = {
        "id": order.pk,
        "status": order.status,
        "apartment_id": order.apartment_id,
        "apartment_name": order.apartment_name,
        "window_id": order.window_id,
        "starts_at": timestamp(order.starts_at),
        "ends_at": timestamp(order.ends_at),
        "created_at": timestamp(order.created_at),
        "cancelled_at": timestamp(order.cancelled_at),
        "subtotal_paise": order.subtotal_paise,
        "delivery_fee_paise": order.delivery_fee_paise,
        "total_paise": order.total_paise,
        "quote_version": order.quote_version,
        "items": [{
            "pack_id": line.pack_id,
            "quantity": line.quantity,
            "product_name": line.product_name,
            "name": line.name,
            "unit": line.unit,
            "inventory_quantity": format(line.inventory_quantity, ".3f"),
            "price_paise": line.price_paise,
            "price_version": str(line.price_version),
            "line_total_paise": line.line_total_paise,
        } for line in order.items.all()],
        "cancellation": cancellation_data(order),
        "preferences": preferences_data(order),
        "tracking": tracking_data(order),
    }
    # Only the resident sees the handover PIN, and only while the crate is still on its way.
    if resident and settings.VERIFIED_COLLECTION and data["tracking"]["state"] == "dispatched":
        data["collection_available"] = True
    if resident and not settings.VERIFIED_COLLECTION and order.status == "staged" and data["tracking"]["state"] not in ("delivered", "failed"):
        data["pickup_pin"] = order.pickup_pin
    if order.campaign_id:
        data.update(campaign_id=order.campaign_id, campaign_state=order.campaign.state,
                    qualified_at=timestamp(order.qualified_at))
    return data
