from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission

from accounts.access import staff_roles
from accounts.models import SupplierProfile


class IsProcurement(BasePermission):
    def has_permission(self, request, view):
        return "procurement" in staff_roles(request.user)


def own_profile(user, *, lock=False):
    profiles = SupplierProfile.objects.filter(user=user, active=True)
    if lock:
        profiles = profiles.select_for_update()
    try:
        return profiles.get()
    except SupplierProfile.DoesNotExist as exc:
        raise PermissionDenied() from exc


def require_approved(profile):
    if profile.status != SupplierProfile.Status.APPROVED:
        raise PermissionDenied("Only approved suppliers can change offers.")
