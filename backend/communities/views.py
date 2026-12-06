from django.db import transaction
from django.db.models import Prefetch
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from accounts.models import Apartment, ApartmentMembership, CoordinatorAssignment, User

from .access import IsApartmentOperator, assigned_apartments, bookable_windows, eligible_apartments
from .models import DeliveryWindow
from .serializers import (
    ApartmentEdit,
    ApartmentSummary,
    CoordinatorApartment,
    Enrollment,
    EnrollmentSummary,
    ResidentWindow,
    StaffApartment,
    StaffApartmentDetail,
    StaffWindow,
)


@never_cache
@api_view(["GET"])
def resident_communities(request):
    return Response({"communities": ApartmentSummary(eligible_apartments(request.user), many=True).data})


@never_cache
@api_view(["GET"])
def resident_windows(request, apartment_id):
    apartment = get_object_or_404(eligible_apartments(request.user), pk=apartment_id)
    return Response({"windows": ResidentWindow(bookable_windows(apartment.pk), many=True).data})


@never_cache
@api_view(["GET"])
def coordinator_communities(request):
    upcoming = DeliveryWindow.objects.filter(active=True, ends_at__gt=timezone.now())
    communities = assigned_apartments(request.user).prefetch_related(
        Prefetch("delivery_windows", queryset=upcoming, to_attr="handoff_windows")
    )
    return Response({"communities": CoordinatorApartment(communities, many=True).data})


@never_cache
@api_view(["GET", "POST"])
@permission_classes([IsApartmentOperator])
def staff_communities(request):
    if request.method == "GET":
        communities = Apartment.objects.order_by("name", "id")
        return Response({"communities": StaffApartment(communities, many=True).data})
    serializer = StaffApartment(data=request.data)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return Response(serializer.data, status=201)


def staff_community_details():
    return Apartment.objects.prefetch_related(
        Prefetch("apartmentmembership_set", queryset=ApartmentMembership.objects.select_related("user").order_by("user__username")),
        Prefetch("coordinatorassignment_set", queryset=CoordinatorAssignment.objects.select_related("user").order_by("user__username")),
        "delivery_windows",
    )


@never_cache
@api_view(["GET", "PATCH"])
@permission_classes([IsApartmentOperator])
def staff_community(request, apartment_id):
    if request.method == "GET":
        apartment = get_object_or_404(staff_community_details(), pk=apartment_id)
        return Response(StaffApartmentDetail(apartment).data)
    with transaction.atomic():
        apartment = get_object_or_404(Apartment.objects.select_for_update(), pk=apartment_id)
        serializer = ApartmentEdit(apartment, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


@never_cache
@api_view(["POST"])
@permission_classes([IsApartmentOperator])
@transaction.atomic
def staff_membership(request, apartment_id, relationship):
    apartment = get_object_or_404(Apartment.objects.select_for_update(), pk=apartment_id)
    serializer = Enrollment(data=request.data)
    serializer.is_valid(raise_exception=True)
    username = serializer.validated_data["username"]
    active = serializer.validated_data["active"]
    users = User.objects.filter(is_active=True) if active else User.objects.all()
    user = users.filter(username=username).first()
    if user is None:
        raise ValidationError({"username": "Choose an existing account that can be enrolled."})
    record, _ = relationship.objects.update_or_create(apartment=apartment, user=user, defaults={"active": active})
    return Response(EnrollmentSummary(record).data)


@never_cache
@api_view(["POST"])
@permission_classes([IsApartmentOperator])
@transaction.atomic
def staff_window_create(request, apartment_id):
    apartment = get_object_or_404(Apartment.objects.select_for_update(), pk=apartment_id)
    serializer = StaffWindow(data=request.data)
    serializer.is_valid(raise_exception=True)
    serializer.save(apartment=apartment)
    return Response(serializer.data, status=201)


@never_cache
@api_view(["PATCH"])
@permission_classes([IsApartmentOperator])
@transaction.atomic
def staff_window_edit(request, apartment_id, window_id):
    apartment = get_object_or_404(Apartment.objects.select_for_update(), pk=apartment_id)
    window = get_object_or_404(DeliveryWindow.objects.select_for_update(), apartment=apartment, pk=window_id)
    serializer = StaffWindow(window, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return Response(serializer.data)
