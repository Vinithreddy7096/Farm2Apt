from django.conf import settings
from django.db import models
from django.utils import timezone

from accounts.access import WORKSPACE_ROLES

from .inbox_registry import EVENTS, TARGET_MODELS


class NotificationPreference(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    enabled = models.BooleanField(default=False)


class Notification(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        SENT = "sent", "Sent"
        EXCEPTION = "exception", "Exception"
        SUPPRESSED = "suppressed", "Suppressed"

    order = models.ForeignKey("orders.Order", on_delete=models.PROTECT)
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    event = models.CharField(max_length=32)
    channel = models.CharField(max_length=16, default="sandbox")
    message = models.CharField(max_length=250)
    status = models.CharField(max_length=10, choices=Status, default=Status.PENDING)
    attempts = models.PositiveSmallIntegerField(default=0)
    next_attempt_at = models.DateTimeField(default=timezone.now)
    sent_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["order", "recipient", "event", "channel"], name="notification_unique_event"),
        ]
        indexes = [models.Index(fields=["next_attempt_at"], condition=models.Q(status="pending"), name="notification_pending_idx")]

class InboxPreference(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    routine_enabled = models.BooleanField(default=True)


class InboxNotice(models.Model):
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    workspace = models.CharField(max_length=24, choices=[(role, role) for role in sorted(WORKSPACE_ROLES)])
    event = models.CharField(max_length=40, choices=[(event, event) for event in EVENTS])
    occurrence_key = models.CharField(max_length=160)
    target_kind = models.CharField(max_length=24, choices=[(kind, kind) for kind in TARGET_MODELS])
    target_id = models.PositiveBigIntegerField()
    title = models.CharField(max_length=100)
    message = models.CharField(max_length=250)
    category = models.CharField(max_length=12, choices=[("operational", "Operational"), ("routine", "Routine")])
    created_at = models.DateTimeField(default=timezone.now, editable=False)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(
            fields=["recipient", "workspace", "event", "occurrence_key"], name="inbox_notice_occurrence_uniq",
        )]
        indexes = [
            models.Index(fields=["recipient", "-id"], name="inbox_recipient_latest"),
            models.Index(fields=["recipient", "-id"], condition=models.Q(read_at__isnull=True),
                         name="inbox_recipient_unread"),
        ]
