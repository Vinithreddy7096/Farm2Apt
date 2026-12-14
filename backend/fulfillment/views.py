from django.conf import settings
from django.db.models import Prefetch
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from accounts.access import staff_roles, workspace_roles
from communities.access import assigned_apartments
from orders.models import Order, OrderLine
from orders.serializers import preferences_data, timestamp

from .credentials import CollectionError
from .models import Fulfillment
from .serializers import AssignmentInput, CollectionHandoffInput, HandoffInput, PickPackInput, ReturnInput
from .services import (
    DISPATCHED_STATES, assign_driver, available_drivers, confirm_drop_off, decide_return, dispatch_order,
    eligible_for_warehouse, pack_order, pick_order, record_handoff,
)


class IsWarehouse(BasePermission):
    def has_permission(self, request, view):
        return "warehouse" in staff_roles(request.user)


class IsDriver(BasePermission):
    def has_permission(self, request, view):
        return "driver" in staff_roles(request.user)


class IsCoordinator(BasePermission):
    def has_permission(self, request, view):
        return "coordinator" in workspace_roles(request.user)


def _driver_data(user):
    return {"id": user.pk, "username": user.username} if user else None


def _warehouse_orders():
    lines = OrderLine.objects.select_related("reservation__lot", "fulfillment_line", "stock_return")
    return Order.objects.select_related("fulfillment__driver").prefetch_related(Prefetch("items", queryset=lines))


def _delivery_terms(order):
    """Where and how the resident wants the order handed over."""
    from communities.models import JoinRequest

    home = JoinRequest.objects.filter(
        user_id=order.resident_id, apartment_id=order.apartment_id, status=JoinRequest.Status.APPROVED,
    ).order_by("-handled_at", "-id").values_list("tower", "flat_number").first()
    return {**preferences_data(order), "flat": ", ".join(filter(None, home)) if home else ""}


def _warehouse_data(order):
    fulfillment = getattr(order, "fulfillment", None)
    items = []
    for line in order.items.all():
        record = getattr(line, "fulfillment_line", None)
        returned = getattr(line, "stock_return", None)
        items.append({
            "id": line.pk,
            "product_name": line.product_name,
            "name": line.name,
            "ordered_quantity": line.quantity,
            "picked_quantity": record.picked_quantity if record else None,
            "packed_quantity": record.packed_quantity if record else None,
            "lot_code": line.reservation.lot.code,
            "return": None if returned is None else {
                "state": returned.state,
                "returned_quantity": _packs(returned.returned_quantity, line),
                "restocked_quantity": _packs(returned.restocked_quantity, line),
                "reason": returned.reason,
                "decided_at": timestamp(returned.decided_at),
            },
        })
    return {
        "order_id": order.pk,
        "state": fulfillment.state if fulfillment else "ready",
        "apartment_name": order.apartment_name,
        "starts_at": timestamp(order.starts_at),
        "ends_at": timestamp(order.ends_at),
        "driver": _driver_data(fulfillment.driver) if fulfillment else None,
        "handoff_at": timestamp(fulfillment.handoff_at) if fulfillment else None,
        "proof": fulfillment.proof if fulfillment else "",
        "refund_paise": fulfillment.refund_paise if fulfillment else 0,
        "items": items,
        "delivery": _delivery_terms(order),
    }


def _packs(quantity, line):
    return None if quantity is None else int(quantity / line.inventory_quantity)


def _stop_data(fulfillment, lines=None):
    order = fulfillment.order
    if lines is None:
        lines = order.items.select_related("fulfillment_line")
    return {
        "order_id": order.pk,
        "apartment_name": order.apartment_name,
        "starts_at": timestamp(order.starts_at),
        "ends_at": timestamp(order.ends_at),
        "state": fulfillment.state,
        "handoff_at": timestamp(fulfillment.handoff_at),
        **({"verified_collection": True, "drop_off_at": timestamp(fulfillment.drop_off_at)}
           if settings.VERIFIED_COLLECTION else {}),
        "delivery": _delivery_terms(order),
        "items": [
            {"product_name": line.product_name, "name": line.name, "quantity": line.fulfillment_line.packed_quantity}
            for line in lines if line.fulfillment_line.packed_quantity > 0
        ],
    }


def _stops():
    return Fulfillment.objects.filter(state__in=DISPATCHED_STATES).select_related("order").prefetch_related(
        Prefetch("order__items", queryset=OrderLine.objects.select_related("fulfillment_line"))
    ).order_by("order__starts_at", "pk")


@never_cache
@api_view(["GET"])
@permission_classes([IsWarehouse])
def warehouse_queue(request):
    orders = eligible_for_warehouse(_warehouse_orders())
    return Response({
        "orders": [_warehouse_data(order) for order in orders],
        "drivers": [_driver_data(driver) for driver in available_drivers()],
    })


_ACTIONS = {
    "pick": (PickPackInput, pick_order),
    "pack": (PickPackInput, pack_order),
    "assign": (AssignmentInput, assign_driver),
    "dispatch": (None, dispatch_order),
    "returns": (ReturnInput, decide_return),
}


@never_cache
@api_view(["POST"])
@permission_classes([IsWarehouse])
def warehouse_action(request, order_id, action):
    serializer, apply = _ACTIONS[action]
    inputs = {}
    if serializer:
        payload = serializer(data=request.data)
        payload.is_valid(raise_exception=True)
        inputs = payload.validated_data
    apply(order_id, request.user, **inputs)
    return Response(_warehouse_data(_warehouse_orders().get(pk=order_id)))


@never_cache
@api_view(["GET"])
@permission_classes([IsDriver])
def driver_stops(request):
    return Response({
        "stops": [_stop_data(stop, stop.order.items.all()) for stop in _stops().filter(driver=request.user)],
    })


@never_cache
@api_view(["POST"])
@permission_classes([IsDriver])
def handoff(request, order_id):
    return _record_stop(request, order_id)


def _record_stop(request, order_id, *, coordinator=False):
    serializer = CollectionHandoffInput if settings.VERIFIED_COLLECTION else HandoffInput
    payload = serializer(data=request.data)
    payload.is_valid(raise_exception=True)
    result = record_handoff(order_id, request.user, coordinator=coordinator, **payload.validated_data)
    return result.response() if isinstance(result, CollectionError) else Response(_stop_data(result))


@never_cache
@api_view(["POST"])
@permission_classes([IsDriver])
def drop_off(request, order_id):
    return Response(_stop_data(confirm_drop_off(order_id, request.user)))


@never_cache
@api_view(["POST"])
@permission_classes([IsCoordinator])
def coordinator_handoff(request, order_id):
    return _record_stop(request, order_id, coordinator=True)


@never_cache
@api_view(["GET"])
@permission_classes([IsCoordinator])
def coordinator_handoffs(request):
    apartments = assigned_apartments(request.user)
    return Response({
        "stops": [_stop_data(stop, stop.order.items.all()) for stop in _stops().filter(order__apartment__in=apartments)],
    })
