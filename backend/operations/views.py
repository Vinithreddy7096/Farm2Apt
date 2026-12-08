from django.db import transaction
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from accounts.access import staff_roles
from orders.models import Order
from payments.models import PaymentAttempt
from suppliers.access import IsProcurement

from .models import SupportEvent
from .services import broker_reachable, operations_snapshot


class IsReleaseStaff(BasePermission):
    def has_permission(self, request, view):
        return bool(staff_roles(request.user) & {"procurement", "finance"})


class SupportInput(serializers.Serializer):
    request_key = serializers.UUIDField()
    disposition = serializers.ChoiceField(choices=SupportEvent.Disposition.values)
    reason = serializers.CharField(max_length=500)


def event_data(event):
    return {
        "id": event.pk, "actor_id": event.actor_id, "disposition": event.disposition,
        "reason": event.reason, "created_at": event.created_at,
    }


@never_cache
@api_view(["GET"])
@permission_classes([IsReleaseStaff])
def health(request):
    snapshot = operations_snapshot(broker_ok=broker_reachable())
    return Response(snapshot, status=503 if snapshot["alerts"] else 200)


@never_cache
@api_view(["GET", "POST"])
@permission_classes([IsProcurement])
def support(request, pk):
    if request.method == "POST":
        data = SupportInput(data=request.data)
        data.is_valid(raise_exception=True)
        with transaction.atomic():
            order = get_object_or_404(Order, pk=pk)
            fields = data.validated_data
            event, created = order.support_events.get_or_create(
                request_key=fields["request_key"], defaults={
                    "actor": request.user, "disposition": fields["disposition"], "reason": fields["reason"],
                },
            )
            if (event.actor_id, event.disposition, event.reason) != (
                request.user.pk, fields["disposition"], fields["reason"],
            ):
                return Response({"detail": "This request key belongs to a different disposition."}, status=409)
        return Response(event_data(event), status=201 if created else 200)

    order = get_object_or_404(Order.objects.select_related("fulfillment"), pk=pk)
    fulfillment = getattr(order, "fulfillment", None)
    lines = order.items.select_related("reservation__lot", "stock_return", "fulfillment_line")
    payments = PaymentAttempt.objects.filter(order=order).prefetch_related("events", "refunds")
    return Response({
        "order_id": order.pk, "status": order.status, "cancellation_reason": order.cancellation_reason,
        "fulfillment": None if fulfillment is None else {
            "state": fulfillment.state, "handoff_at": fulfillment.handoff_at, "proof": fulfillment.proof,
            "audit": list(fulfillment.events.values("id", "action", "actor_id", "created_at")),
        },
        "lots": [{
            "order_line_id": line.pk, "lot_id": line.reservation.lot_id,
            "lot_code": line.reservation.lot.code, "ordered": line.quantity,
            "packed": getattr(getattr(line, "fulfillment_line", None), "packed_quantity", None),
            "return_state": getattr(getattr(line, "stock_return", None), "state", None),
        } for line in lines],
        "payments": [{
            "id": payment.pk, "status": payment.status, "amount_paise": payment.amount_paise,
            "events": [{"id": event.pk, "status": event.status, "resolved_at": event.resolved_at}
                       for event in payment.events.all()],
            "refunds": [{"id": refund.pk, "status": refund.status, "amount_paise": refund.amount_paise}
                        for refund in payment.refunds.all()],
        } for payment in payments],
        "support_events": [event_data(event) for event in order.support_events.all()],
    })
