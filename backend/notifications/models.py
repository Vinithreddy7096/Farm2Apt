from django.conf import settings
from django.db import models
from django.utils import timezone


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
