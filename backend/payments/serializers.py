from django.db.models import Q, Sum
from rest_framework import serializers

from orders.serializers import timestamp

from .models import PaymentAttempt, Refund, SimulatedIntent


class EventInput(serializers.Serializer):
    event_id = serializers.CharField(max_length=100)
    attempt_id = serializers.UUIDField()
    payment_id = serializers.CharField(max_length=100)
    order_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    amount_paise = serializers.IntegerField(min_value=0, max_value=2**63 - 1)
    currency = serializers.CharField(max_length=3, min_length=3)
    status = serializers.ChoiceField(choices=["captured", "failed"])


class SimulationInput(serializers.Serializer):
    scenario = serializers.ChoiceField(choices=["capture", "failure", "timeout"])


class ResolutionInput(serializers.Serializer):
    reason = serializers.CharField(max_length=500)


def payment_data(payment):
    if payment is None:
        return None
    return {
        "id": str(payment.public_id),
        "status": payment.status,
        "amount_paise": payment.amount_paise,
        "currency": payment.currency,
        "captured_at": timestamp(payment.captured_at),
        "created_at": timestamp(payment.created_at),
        "expires_at": timestamp(payment.expires_at),
        "eligible_for_qualification": payment.eligible_for_qualification,
        "provider_payment_id": payment.provider_payment_id,
        "provider": payment.provider,
    }


def refund_data(refund, *, finance=False):
    last_resolution = next(iter(refund.resolutions.all()), None) if finance else None
    reason = "Order adjustment"
    if refund.business_key == "order-cancelled":
        reason = "Order cancelled"
    elif refund.business_key.startswith("fulfillment:"):
        reason = "Delivery adjustment"
    data = {
        "id": refund.pk,
        "amount_paise": refund.amount_paise,
        "status": refund.status,
        "reason": refund.reason if finance else reason,
        "created_at": timestamp(refund.created_at),
        "succeeded_at": timestamp(refund.succeeded_at),
        "resolved_at": timestamp(last_resolution.created_at) if last_resolution else None,
        "resolution_reason": last_resolution.reason if last_resolution else "",
        "provider_refund_id": refund.provider_refund_id or "",
    }
    if finance:
        data["resolved_by_id"] = last_resolution.actor_id if last_resolution else None
        data["last_error"] = refund.last_error
    return data


def reconciliation_data(payment):
    refunds = list(payment.refunds.all())
    captured = payment.amount_paise if payment.status == PaymentAttempt.Status.CAPTURED else 0
    gateway_intent = getattr(payment, "simulated_intent", None)
    gateway_captured = (
        payment.amount_paise if gateway_intent and gateway_intent.status == SimulatedIntent.Status.CAPTURED else captured
    )
    receipts = [getattr(refund, "simulated_receipt", None) for refund in refunds]
    return {
        "order_id": payment.order_id,
        "apartment_name": payment.order.apartment_name,
        "expected_paise": payment.order.total_paise,
        "captured_paise": captured,
        "gateway_captured_paise": gateway_captured,
        "expected_refund_paise": sum(refund.amount_paise for refund in refunds),
        "refunded_paise": sum(refund.amount_paise for refund in refunds if refund.status == Refund.Status.SUCCEEDED),
        "gateway_refunded_paise": sum(receipt.amount_paise for receipt in receipts if receipt),
        "payment": payment_data(payment),
        "refunds": [refund_data(refund, finance=True) for refund in refunds],
    }


def reconciliation_totals(open_exceptions):
    """Totals across every payment, independent of the page being shown."""
    captured = PaymentAttempt.objects.filter(
        Q(status=PaymentAttempt.Status.CAPTURED) | Q(simulated_intent__status=SimulatedIntent.Status.CAPTURED),
    ).aggregate(total=Sum("amount_paise", default=0))["total"]
    refunds = Refund.objects.aggregate(
        expected=Sum("amount_paise", default=0),
        refunded=Sum("amount_paise", default=0, filter=Q(status=Refund.Status.SUCCEEDED)),
    )
    return {
        "gateway_captured_paise": captured,
        "refunded_paise": refunds["refunded"],
        "outstanding_refund_paise": refunds["expected"] - refunds["refunded"],
        "open_exceptions": open_exceptions,
    }


def exception_data(event):
    return {
        "id": event.pk,
        "event_id": event.event_id,
        "order_id": event.attempt.order_id if event.attempt else None,
        "reason": event.reason,
        "observed_at": timestamp(event.observed_at),
        "resolved_at": timestamp(event.resolved_at),
        "resolution_reason": event.resolution_reason,
        "resolved_by_id": event.resolved_by_id,
    }
