from .models import Apartment, ApartmentMembership, CoordinatorAssignment, SupplierProfile

STAFF_ROLES = frozenset({"procurement", "apartment_operator", "warehouse", "driver", "finance"})
WORKSPACE_ROLES = STAFF_ROLES | {"farmer", "resident", "coordinator"}


def has_active_identity(user):
    return user.is_authenticated and user.is_active


def staff_roles(user):
    if not has_active_identity(user) or not user.is_staff:
        return set()
    return set(user.groups.filter(name__in=STAFF_ROLES).values_list("name", flat=True))


def supplier_scope(user, roles):
    active = SupplierProfile.objects.filter(active=True)
    return active if "procurement" in roles else active.filter(user=user)


def apartment_scope(user, roles):
    if "apartment_operator" in roles:
        return Apartment.objects.all()
    memberships = ApartmentMembership.objects.filter(user=user, active=True).values("apartment_id")
    assignments = CoordinatorAssignment.objects.filter(user=user, active=True).values("apartment_id")
    return Apartment.objects.filter(pk__in=memberships) | Apartment.objects.filter(pk__in=assignments)


def can_access_supplier(user, supplier_id):
    return has_active_identity(user) and supplier_scope(user, staff_roles(user)).filter(pk=supplier_id).exists()


def can_access_apartment(user, apartment_id):
    return has_active_identity(user) and apartment_scope(user, staff_roles(user)).filter(pk=apartment_id).exists()


def workspace_roles(user):
    if not has_active_identity(user):
        return set()
    roles = staff_roles(user)
    if SupplierProfile.objects.filter(user=user, active=True).exists():
        roles.add("farmer")
    if ApartmentMembership.objects.filter(user=user, active=True).exists():
        roles.add("resident")
    if CoordinatorAssignment.objects.filter(user=user, active=True).exists():
        roles.add("coordinator")
    return roles


def identity(user):
    roles = workspace_roles(user)
    suppliers = list(supplier_scope(user, roles).order_by("pk").values_list("pk", flat=True))
    apartments = list(apartment_scope(user, roles).order_by("pk").values_list("pk", flat=True))
    return {
        "id": user.pk,
        "roles": sorted(roles),
        "scopes": {"apartment_ids": apartments, "supplier_ids": suppliers},
    }
