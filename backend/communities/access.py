from django.utils import timezone
from rest_framework.permissions import BasePermission

from accounts.access import staff_roles
from accounts.models import Apartment, ApartmentMembership, CoordinatorAssignment

from .models import DeliveryWindow


class IsApartmentOperator(BasePermission):
    def has_permission(self, request, view):
        return "apartment_operator" in staff_roles(request.user)


def eligible_apartments(user):
    memberships = ApartmentMembership.objects.filter(user=user, active=True).values("apartment_id")
    return Apartment.objects.filter(pilot_approved=True, pk__in=memberships).order_by("name", "id")


def assigned_apartments(user):
    assignments = CoordinatorAssignment.objects.filter(user=user, active=True).values("apartment_id")
    return Apartment.objects.filter(pilot_approved=True, pk__in=assignments).order_by("name", "id")


def bookable_windows(apartment_id):
    return DeliveryWindow.objects.filter(apartment_id=apartment_id, active=True, starts_at__gt=timezone.now())
