import logging
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .models import Notification, NotificationPreference


logger = logging.getLogger(__name__)
MAX_ATTEMPTS = 4
MESSAGES = {
    "payment_confirmed": "Simulated payment confirmed for order #{id}.",
    "campaign_qualified": "The group order minimum was met. Order #{id} is scheduled for collection.",
    "campaign_missed": "The group order missed its minimum. Check order #{id} for your refund status.",
    "campaign_cancelled": "The group order was cancelled. Check order #{id} for your status.",
    "payment_incomplete": "Payment was incomplete at the cutoff for order #{id}.",
    "delivered": "Order #{id} was handed off.",
    "handoff_failed": "The handoff failed for order #{id}. Check your order for an update.",
}


def queue_order_update(order, event):
    """Persist delivery work in the caller's transaction alongside its business event."""
    if not settings.NOTIFICATION_SIMULATION_ENABLED or not NotificationPreference.objects.filter(user=order.resident, enabled=True).exists():
        return None
    delivery, _ = Notification.objects.get_or_create(
        order=order, recipient=order.resident, event=event, channel="sandbox",
        defaults={"message": MESSAGES[event].format(id=order.pk)},
    )
    return delivery


def deliver_sandbox(delivery):
    logger.info("Recorded simulated notification %s", delivery.pk)


@transaction.atomic
def _process_notification(pk):
    now = timezone.now()
    delivery = Notification.objects.select_for_update(skip_locked=True).filter(
        pk=pk, status=Notification.Status.PENDING, next_attempt_at__lte=now,
    ).first()
    if delivery is None:
        return False
    if not NotificationPreference.objects.filter(user_id=delivery.recipient_id, enabled=True).exists():
        delivery.status = Notification.Status.SUPPRESSED
        delivery.save(update_fields=["status"])
        return True
    delivery.attempts += 1
    try:
        deliver_sandbox(delivery)
    except OSError:
        if delivery.attempts >= MAX_ATTEMPTS:
            delivery.status = Notification.Status.EXCEPTION
        else:
            delivery.next_attempt_at = now + timedelta(seconds=30 * 2 ** (delivery.attempts - 1))
    else:
        delivery.status = Notification.Status.SENT
        delivery.sent_at = now
    delivery.save(update_fields=["status", "sent_at", "attempts", "next_attempt_at"])
    return True


def sweep_notifications(batch=100):
    if not settings.NOTIFICATION_SIMULATION_ENABLED:
        return 0
    due = list(Notification.objects.filter(
        status=Notification.Status.PENDING, next_attempt_at__lte=timezone.now(),
    ).order_by("next_attempt_at", "pk").values_list("pk", flat=True)[:batch])
    processed = 0
    for pk in due:
        try:
            processed += _process_notification(pk)
        except Exception as exc:
            logger.error("Notification %s delivery step failed (%s)", pk, type(exc).__name__)
    return processed
