from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone

from accounts.access import STAFF_ROLES, workspace_roles

from .inbox_access import eligible_targets, visible_notices
from .inbox_registry import EVENTS, TARGET_MODELS
from .models import InboxNotice, InboxPreference

FIELDS = ("id", "workspace", "event", "category", "title", "message", "created_at", "read_at", "target_kind", "target_id")


def _recipients(workspace, target):
    users = get_user_model().objects.filter(is_active=True)
    if workspace in STAFF_ROLES and workspace != "driver":
        return users.filter(is_staff=True, groups__name=workspace)
    if workspace == "coordinator":
        from accounts.models import CoordinatorAssignment
        return users.filter(pk__in=CoordinatorAssignment.objects.filter(
            apartment_id=target.apartment_id, active=True,
        ).values("user_id"))
    if workspace == "resident":
        return users.filter(pk=target.resident_id)
    if workspace == "driver":
        driver = target.driver_id if target._meta.label == "logistics.FarmPickup" else target.fulfillment.driver_id
        return users.filter(pk=driver)
    order = target if target._meta.label == "procurement.PurchaseOrder" else target.order
    return users.filter(pk=order.supplier.user_id)


def publish_notice(event, target, *, occurrence=None, simulated=False):
    if not settings.IN_APP_NOTIFICATIONS:
        return
    kind, workspaces, title, template = EVENTS[event]
    if target._meta.label != TARGET_MODELS[kind]:
        raise ValueError("Inbox event received an unexpected target.")
    reference = target.order_id if kind == "farm_pickup" else target.pk
    message = template.format(id=reference)
    if simulated:
        if event not in ("payment_confirmed", "refund_confirmed"):
            raise ValueError("Only payment and refund notices may be simulated.")
        title, message = "Simulated " + title.lower(), "Simulated " + message[0].lower() + message[1:]
    routine = event == "order_dispatched"
    for workspace in workspaces:
        for user in _recipients(workspace, target):
            if workspace not in workspace_roles(user) or not eligible_targets(user, workspace, kind).filter(pk=target.pk).exists():
                continue
            if routine and InboxPreference.objects.filter(user=user, routine_enabled=False).exists():
                continue
            InboxNotice.objects.get_or_create(
                recipient=user, workspace=workspace, event=event,
                occurrence_key=occurrence or f"{kind}:{target.pk}",
                defaults={"target_kind": kind, "target_id": target.pk, "title": title, "message": message,
                          "category": "routine" if routine else "operational"},
            )


def unread_count(user):
    return visible_notices(user).filter(read_at__isnull=True).count()


def list_inbox(user, *, filter="all", before_id=None, limit=25):
    visible = visible_notices(user)
    unread = visible.filter(read_at__isnull=True)
    rows = unread if filter == "unread" else visible
    if before_id is not None:
        rows = rows.filter(pk__lt=before_id)
    items = list(rows.order_by("-pk").values(*FIELDS)[:limit + 1])
    return {
        "items": items[:limit],
        "next_before_id": items[limit - 1]["id"] if len(items) > limit else None,
        "snapshot_id": items[0]["id"] if items and before_id is None else None,
        "unread_count": unread.count(),
    }


@transaction.atomic
def mark_read(user, pk):
    visible = visible_notices(user)
    visible.filter(pk=pk, read_at__isnull=True).update(read_at=timezone.now())
    return get_object_or_404(visible, pk=pk)


@transaction.atomic
def mark_all_read(user, through_id):
    visible = visible_notices(user)
    get_object_or_404(visible, pk=through_id)
    unread = visible.filter(read_at__isnull=True)
    updated = unread.filter(pk__lte=through_id).update(read_at=timezone.now())
    return {"updated": updated, "unread_count": unread.count()}
