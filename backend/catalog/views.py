from django.db import transaction
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from communities.access import eligible_apartments
from inventory.models import StockLot
from suppliers.access import IsProcurement

from .models import LotProductMapping, Product, SellablePack
from .serializers import LotMappingInput, PackInput, PackUpdate, ProductSerializer, ProductUpdate
from .services import pack_projections


def staff_terms(pack, projection):
    return {**projection, "product_id": pack.product_id, "published": pack.published}


def staff_pack(pack):
    projection, = pack_projections([pack])
    return staff_terms(pack, projection)


@never_cache
@api_view(["GET"])
def resident_catalog(request):
    if not eligible_apartments(request.user).exists():
        raise PermissionDenied("An active membership in an approved apartment is required.")
    packs = SellablePack.objects.filter(published=True).select_related("product")
    return Response({"packs": pack_projections(packs)})


@never_cache
@api_view(["GET"])
@permission_classes([IsProcurement])
def staff_catalog(request):
    packs = list(SellablePack.objects.select_related("product"))
    unmapped_lots = StockLot.objects.filter(company_mapping__isnull=True).select_related("receipt__order").order_by("pk")
    return Response({
        "products": ProductSerializer(Product.objects.all(), many=True).data,
        "packs": [staff_terms(pack, data) for pack, data in zip(packs, pack_projections(packs), strict=True)],
        "unmapped_lots": [
            {"id": lot.pk, "code": lot.code, "received_as": lot.receipt.order.product, "unit": lot.receipt.order.unit}
            for lot in unmapped_lots
        ],
    })


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
def products(request):
    serializer = ProductSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return Response(serializer.data, status=201)


@never_cache
@api_view(["PATCH"])
@permission_classes([IsProcurement])
@transaction.atomic
def product_detail(request, pk):
    product = get_object_or_404(Product.objects.select_for_update(), pk=pk)
    serializer = ProductUpdate(product, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    return Response(ProductSerializer(serializer.save()).data)


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
def packs(request):
    serializer = PackInput(data=request.data)
    serializer.is_valid(raise_exception=True)
    return Response(staff_pack(serializer.save()), status=201)


@never_cache
@api_view(["PATCH"])
@permission_classes([IsProcurement])
@transaction.atomic
def pack_detail(request, pk):
    queryset = SellablePack.objects.select_related("product").select_for_update(of=("self",))
    pack = get_object_or_404(queryset, pk=pk)
    serializer = PackUpdate(pack, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    return Response(staff_pack(serializer.save()))


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
@transaction.atomic
def lot_mappings(request):
    serializer = LotMappingInput(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    product = data["product"]
    lots = StockLot.objects.select_related("receipt__order").select_for_update(of=("self",))
    lot = get_object_or_404(lots, pk=data["lot_id"])
    if lot.receipt.order.unit != product.unit:
        raise ValidationError({"lot_id": "The lot and company product must use the same inventory unit."})
    existing, created = LotProductMapping.objects.get_or_create(
        lot=lot, defaults={"product": product, "reviewed_by": request.user},
    )
    if existing.product_id != product.pk:
        return Response({"detail": "This lot already belongs to another company product."}, status=409)
    return Response({"lot_id": lot.pk, "product_id": product.pk}, status=201 if created else 200)
