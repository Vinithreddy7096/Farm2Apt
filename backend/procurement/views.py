from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from accounts.access import staff_roles
from inventory.models import StockLot
from suppliers.access import IsProcurement

from .models import PurchaseOrder
from .receiving import decide_quarantine, post_receipt
from .serializers import (
    ConfirmedTerms, Conversion, LotSerializer, OrderDetail, OrderSerializer, QuarantineInput, ReceiptInput,
    ReceiptSerializer, Terms, WarehouseOrderDetail, WarehouseOrderSerializer,
)
from .services import convert_offer, edit_order, issue_order


def receivable():
    return PurchaseOrder.objects.filter(status=PurchaseOrder.Status.ISSUED).exclude(
        supplier_response=PurchaseOrder.SupplierResponse.DECLINED,
    ).select_related("farm_pickup__driver")


def scope(user):
    roles = staff_roles(user)
    orders = PurchaseOrder.objects.all()
    if "procurement" in roles:
        return orders.select_related("supplier__user", "farm_pickup__driver").prefetch_related("history", "adjustments"), OrderSerializer
    if "warehouse" in roles:
        return receivable(), WarehouseOrderSerializer
    raise PermissionDenied()


@never_cache
@api_view(["GET", "POST"])
def orders(request):
    if request.method == "GET":
        queryset, serializer = scope(request.user)
        return Response(serializer(queryset, many=True).data)
    if not IsProcurement().has_permission(request, None):
        raise PermissionDenied()
    conversion = Conversion(data=request.data)
    conversion.is_valid(raise_exception=True)
    order, created = convert_offer(request.user, **conversion.validated_data)
    return Response(OrderSerializer(order).data, status=201 if created else 200)


@never_cache
@api_view(["GET", "PATCH"])
def order_detail(request, pk):
    if request.method == "GET":
        queryset, serializer = scope(request.user)
        detail = OrderDetail if serializer is OrderSerializer else WarehouseOrderDetail
        return Response(detail(get_object_or_404(queryset.prefetch_related("receipts__lot"), pk=pk)).data)
    if not IsProcurement().has_permission(request, None):
        raise PermissionDenied()
    terms = Terms(data=request.data, partial=True)
    terms.is_valid(raise_exception=True)
    return Response(OrderSerializer(edit_order(request.user, pk, **terms.validated_data)).data)


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
def issue(request, pk):
    terms = ConfirmedTerms(data=request.data)
    terms.is_valid(raise_exception=True)
    return Response(OrderSerializer(issue_order(request.user, pk, **terms.validated_data)).data)


class IsWarehouse(BasePermission):
    def has_permission(self, request, view):
        return "warehouse" in staff_roles(request.user)


@never_cache
@api_view(["GET"])
@permission_classes([IsWarehouse])
def receiving_orders(request):
    return Response(WarehouseOrderSerializer(receivable(), many=True).data)


@never_cache
@api_view(["GET"])
@permission_classes([IsWarehouse])
def receiving_order(request, pk):
    queryset = receivable().prefetch_related("receipts__lot")
    return Response(WarehouseOrderDetail(get_object_or_404(queryset, pk=pk)).data)


@never_cache
@api_view(["POST"])
@permission_classes([IsWarehouse])
def receipts(request, pk):
    entry = ReceiptInput(data=request.data)
    entry.is_valid(raise_exception=True)
    receipt, created = post_receipt(request.user, pk, **entry.validated_data)
    return Response(ReceiptSerializer(receipt).data, status=201 if created else 200)


@never_cache
@api_view(["GET"])
@permission_classes([IsWarehouse])
def stock_lot(request, pk):
    return Response(LotSerializer(get_object_or_404(StockLot, pk=pk)).data)


@never_cache
@api_view(["POST"])
@permission_classes([IsWarehouse])
def quarantine(request, pk):
    entry = QuarantineInput(data=request.data)
    entry.is_valid(raise_exception=True)
    lot, created = decide_quarantine(request.user, pk, **entry.validated_data)
    return Response(LotSerializer(lot).data, status=201 if created else 200)
