from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from suppliers.access import IsProcurement

from .models import Order
from .serializers import Cancellation, Cart, Placement, ResidentCancellation, order_data
from .services import CheckoutConflict, cancel_order, cancel_own_order, place_order, quote_checkout


@never_cache
@api_view(["POST"])
def quote(request):
    input_data = Cart(data=request.data)
    input_data.is_valid(raise_exception=True)
    try:
        return Response(quote_checkout(request.user, **input_data.validated_data))
    except CheckoutConflict as exc:
        return Response(exc.data, status=409)


@never_cache
@api_view(["POST"])
def checkout(request):
    input_data = Placement(data=request.data)
    input_data.is_valid(raise_exception=True)
    try:
        order, created = place_order(request.user, **input_data.validated_data)
    except CheckoutConflict as exc:
        return Response(exc.data, status=409)
    return Response(order_data(order, resident=True), status=201 if created else 200)


@never_cache
@api_view(["GET"])
def orders(request):
    owned = Order.objects.filter(resident=request.user).select_related("campaign", "fulfillment")         .prefetch_related("items", "fulfillment__events")
    return Response({"orders": [order_data(order, resident=True) for order in owned]})


@never_cache
@api_view(["GET"])
def order_detail(request, pk):
    owned = Order.objects.filter(resident=request.user).select_related("campaign", "fulfillment")         .prefetch_related("items", "fulfillment__events")
    return Response(order_data(get_object_or_404(owned, pk=pk), resident=True))


@never_cache
@api_view(["POST"])
def collection_credential(request, pk):
    from fulfillment.credentials import CollectionError, issue_collection_credential

    result = issue_collection_credential(pk, request.user)
    return result.response() if isinstance(result, CollectionError) else Response(result, status=201)


@never_cache
@api_view(["GET"])
@permission_classes([IsProcurement])
def staff_orders(request):
    queryset = Order.objects.select_related("campaign").prefetch_related("items")
    return Response({"orders": [order_data(order) for order in queryset]})


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
def cancel(request, pk):
    input_data = Cancellation(data=request.data)
    input_data.is_valid(raise_exception=True)
    try:
        order = cancel_order(pk, request.user, **input_data.validated_data)
    except CheckoutConflict as exc:
        return Response(exc.data, status=409)
    return Response(order_data(order))


@never_cache
@api_view(["POST"])
def resident_cancel(request, pk):
    input_data = ResidentCancellation(data=request.data)
    input_data.is_valid(raise_exception=True)
    try:
        order = cancel_own_order(pk, request.user, **input_data.validated_data)
    except CheckoutConflict as exc:
        return Response(exc.data, status=409)
    return Response(order_data(order, resident=True))
