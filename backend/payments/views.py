import json

from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from accounts.access import staff_roles
from orders.models import Order

from .models import PaymentAttempt, ProviderEvent, SimulatedIntent
from .serializers import (
    EventInput,
    ResolutionInput,
    SimulationInput,
    exception_data,
    payment_data,
    reconciliation_data,
    reconciliation_totals,
    refund_data,
)
from .services import (
    PaymentConflict,
    apply_provider_event,
    resolve_event_exception,
    retry_refund_exception,
    simulate_outcome,
    simulation_enabled,
    start_payment,
    valid_webhook_signature,
)


RECONCILIATION_PAGE_SIZE = 100


class IsFinance(BasePermission):
    def has_permission(self, request, view):
        return "finance" in staff_roles(request.user)


def payment_projection(order_id):
    payment = (
        PaymentAttempt.objects.filter(order_id=order_id)
        .select_related("simulated_intent").prefetch_related("refunds").first()
    )
    intent = getattr(payment, "simulated_intent", None) if payment else None
    return {
        "payment": payment_data(payment),
        # The provider has an outcome that has not reached this payment yet.
        "confirmation_pending": bool(
            payment and intent
            and payment.status == PaymentAttempt.Status.PENDING
            and intent.status != SimulatedIntent.Status.PENDING
        ),
        "refunds": [refund_data(refund) for refund in payment.refunds.all()] if payment else [],
        "simulation_enabled": simulation_enabled(),
    }


def require_simulation():
    if not simulation_enabled():
        raise PermissionDenied("Simulated payments are unavailable.")


@never_cache
@api_view(["GET", "POST"])
def order_payment(request, order_id):
    get_object_or_404(Order.objects.only("pk"), pk=order_id, resident=request.user)
    status = 200
    if request.method == "POST":
        require_simulation()
        if request.data:
            raise ValidationError({"detail": "The payment amount comes from the saved order."})
        try:
            _, created = start_payment(order_id)
        except PaymentConflict as error:
            return Response({"detail": str(error)}, status=409)
        status = 201 if created else 200
    return Response(payment_projection(order_id), status=status)


@never_cache
@api_view(["POST"])
def simulate_payment(request, order_id):
    require_simulation()
    get_object_or_404(Order.objects.only("pk"), pk=order_id, resident=request.user)
    form = SimulationInput(data=request.data)
    form.is_valid(raise_exception=True)
    try:
        simulate_outcome(order_id, form.validated_data["scenario"])
    except PaymentConflict as error:
        return Response({"detail": str(error)}, status=409)
    return Response(payment_projection(order_id))


@csrf_exempt
@never_cache
@require_POST
def sandbox_webhook(request):
    if not simulation_enabled():
        return JsonResponse({"detail": "Simulated payments are unavailable."}, status=403)
    raw = request.body
    if not valid_webhook_signature(raw, request.headers.get("X-Payment-Signature", "")):
        return JsonResponse({"detail": "Invalid simulated payment signature."}, status=401)
    if len(raw) > 4096 or request.content_type != "application/json":
        return JsonResponse({"detail": "Expected a JSON provider event."}, status=400)
    try:
        data = json.loads(raw)
    except (UnicodeDecodeError, ValueError):
        return JsonResponse({"detail": "Invalid JSON provider event."}, status=400)
    serializer = EventInput(data=data)
    if not serializer.is_valid():
        return JsonResponse({"detail": "Invalid provider event.", "fields": serializer.errors}, status=400)
    event = dict(serializer.validated_data)
    event["attempt_id"] = str(event["attempt_id"])
    try:
        record = apply_provider_event(event)
    except PaymentConflict as error:
        return JsonResponse({"detail": str(error)}, status=409)
    return JsonResponse(
        {"status": record.status}, status=202 if record.status == ProviderEvent.Status.EXCEPTION else 200,
    )


@never_cache
@api_view(["GET"])
@permission_classes([IsFinance])
def finance_reconciliation(request):
    payments = PaymentAttempt.objects.select_related("order", "simulated_intent").prefetch_related(
        "refunds__resolutions", "refunds__simulated_receipt",
    ).order_by("-id")
    before = request.query_params.get("before")
    if before is not None:
        if not before.isdigit():
            raise ValidationError({"before": "Use the cursor from the previous page."})
        payments = payments.filter(pk__lt=int(before))
    page = list(payments[:RECONCILIATION_PAGE_SIZE + 1])
    has_more = len(page) > RECONCILIATION_PAGE_SIZE
    page = page[:RECONCILIATION_PAGE_SIZE]
    # Unresolved exceptions always appear; resolved history is capped.
    exceptions = ProviderEvent.objects.filter(status=ProviderEvent.Status.EXCEPTION).select_related("attempt")
    open_exceptions = list(exceptions.filter(resolved_at__isnull=True))
    resolved = list(exceptions.filter(resolved_at__isnull=False)[:RECONCILIATION_PAGE_SIZE])
    return Response({
        "totals": reconciliation_totals(len(open_exceptions)),
        "payments": [reconciliation_data(payment) for payment in page],
        "next_before": page[-1].pk if has_more else None,
        "exceptions": [exception_data(event) for event in open_exceptions + resolved],
    })


@never_cache
@api_view(["POST"])
@permission_classes([IsFinance])
def resolve_refund_exception(request, refund_id):
    require_simulation()
    form = ResolutionInput(data=request.data)
    form.is_valid(raise_exception=True)
    try:
        refund = retry_refund_exception(refund_id, request.user, form.validated_data["reason"])
    except PaymentConflict as error:
        return Response({"detail": str(error)}, status=409)
    return Response({"refund": refund_data(refund, finance=True)})


@never_cache
@api_view(["POST"])
@permission_classes([IsFinance])
def resolve_provider_exception(request, event_id):
    form = ResolutionInput(data=request.data)
    form.is_valid(raise_exception=True)
    try:
        event = resolve_event_exception(event_id, request.user, form.validated_data["reason"])
    except PaymentConflict as error:
        return Response({"detail": str(error)}, status=409)
    return Response({"event": exception_data(event)})
