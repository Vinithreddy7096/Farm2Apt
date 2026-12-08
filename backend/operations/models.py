from django.conf import settings
from django.db import models


class WorkerHeartbeat(models.Model):
    task = models.CharField(max_length=32, primary_key=True)
    last_completed_at = models.DateTimeField()


class SupportEvent(models.Model):
    class Disposition(models.TextChoices):
        INVESTIGATING = "investigating", "Investigating"
        FINANCE = "finance", "Escalated to Finance"
        WAREHOUSE = "warehouse", "Escalated to warehouse"
        RESOLVED = "resolved", "Resolved"

    order = models.ForeignKey("orders.Order", on_delete=models.PROTECT, related_name="support_events")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    request_key = models.UUIDField()
    disposition = models.CharField(max_length=16, choices=Disposition)
    reason = models.CharField(max_length=500)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("id",)
        constraints = [models.UniqueConstraint(
            fields=("order", "request_key"), name="support_event_once_per_request",
        )]
