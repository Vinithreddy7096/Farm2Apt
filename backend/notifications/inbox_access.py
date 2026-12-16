from django.apps import apps
from django.db.models import Q

from accounts.access import workspace_roles
from accounts.models import ApartmentMembership
from communities.access import assigned_apartments

from .inbox_registry import TARGET_MODELS
from .models import InboxNotice


def eligible_targets(user, workspace, kind):
    targets = apps.get_model(TARGET_MODELS[kind]).objects.all()
    if (workspace, kind) == ("resident", "resident_order"):
        memberships = ApartmentMembership.objects.filter(user=user, active=True).values("apartment_id")
        return targets.filter(resident=user, apartment_id__in=memberships)
    if (workspace, kind) == ("coordinator", "resident_order"):
        return targets.filter(apartment__in=assigned_apartments(user), handover__in=("lobby", "security"),
                              fulfillment__drop_off_at__isnull=False,
                              fulfillment__state__in=("dispatched", "delivered"))
    if (workspace, kind) == ("driver", "resident_order"):
        return targets.filter(fulfillment__driver=user, fulfillment__state__in=("dispatched", "delivered", "failed"))
    if (workspace, kind) == ("driver", "farm_pickup"):
        return targets.filter(driver=user, order__status="issued")
    if (workspace, kind) == ("warehouse", "farm_pickup"):
        from procurement.views import receivable
        return targets.filter(order__in=receivable())
    if workspace == "farmer" and kind in ("purchase_order", "farm_pickup", "settlement"):
        relation = "supplier" if kind == "purchase_order" else "order__supplier"
        targets = targets.filter(**{f"{relation}__user": user, f"{relation}__active": True})
        if kind == "purchase_order":
            return targets.filter(status="issued")
        if kind == "farm_pickup":
            return targets.filter(order__status="issued")
        return targets.filter(status="paid")
    if (workspace, kind) == ("apartment_operator", "join_request"):
        return targets
    if (workspace, kind) == ("procurement", "delivery_incident"):
        return targets
    if (workspace, kind) == ("finance", "settlement"):
        return targets.filter(status__in=("approved", "paid"))
    return targets.none()


def visible_notices(user):
    roles = workspace_roles(user)
    visible = Q(pk__in=[])
    for workspace in roles:
        for kind in TARGET_MODELS:
            targets = eligible_targets(user, workspace, kind)
            visible |= Q(workspace=workspace, target_kind=kind, target_id__in=targets.order_by().values("pk"))
    return InboxNotice.objects.filter(visible, recipient=user, recipient__is_active=True) if roles else InboxNotice.objects.none()
