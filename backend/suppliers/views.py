from django.db import transaction
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from accounts.models import SupplierProfile

from .access import IsProcurement, own_profile
from .models import SupplierStatusChange
from .serializers import (
    ProfileFilters,
    ReasonSerializer,
    StaffSupplierProfileSerializer,
    SupplierProfileSerializer,
)

Status = SupplierProfile.Status
TRANSITIONS = {
    "approve": ({Status.PENDING, Status.SUSPENDED}, Status.APPROVED),
    "suspend": ({Status.APPROVED}, Status.SUSPENDED),
}


@never_cache
@api_view(["GET"])
def profile(request):
    return Response(SupplierProfileSerializer(own_profile(request.user)).data)


@never_cache
@api_view(["GET"])
@permission_classes([IsProcurement])
def staff_profiles(request):
    filters = ProfileFilters(data=request.query_params)
    filters.is_valid(raise_exception=True)
    profiles = SupplierProfile.objects.filter(active=True, **filters.validated_data)
    profiles = profiles.select_related("user").order_by("user__username", "pk")
    return Response(StaffSupplierProfileSerializer(profiles, many=True).data)


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
@transaction.atomic
def change_status(request, pk, action):
    change = ReasonSerializer(data=request.data)
    change.is_valid(raise_exception=True)
    supplier = get_object_or_404(
        SupplierProfile.objects.select_for_update().filter(active=True), pk=pk
    )
    valid_sources, target = TRANSITIONS[action]
    if supplier.status not in valid_sources:
        return Response({"detail": "This supplier status cannot be changed by that action."}, status=409)
    SupplierStatusChange.objects.create(
        supplier=supplier, actor=request.user, from_status=supplier.status,
        to_status=target, reason=change.validated_data["reason"],
    )
    supplier.status = target
    supplier.save(update_fields=["status"])
    return Response(SupplierProfileSerializer(supplier).data)
