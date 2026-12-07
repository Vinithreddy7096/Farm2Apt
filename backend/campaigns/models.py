from django.conf import settings
from django.db import models
from django.db.models import F, Q


class Campaign(models.Model):
    class State(models.TextChoices):
        DRAFT = "draft", "Draft"
        OPEN = "open", "Open"
        QUALIFIED = "qualified", "Qualified"
        MISSED = "missed", "Minimum missed"
        CANCELLED = "cancelled", "Cancelled"

    apartment = models.ForeignKey("accounts.Apartment", on_delete=models.PROTECT)
    window = models.ForeignKey("communities.DeliveryWindow", on_delete=models.PROTECT)
    minimum_orders = models.PositiveIntegerField()
    capacity_orders = models.PositiveIntegerField()
    cutoff_at = models.DateTimeField()
    state = models.CharField(max_length=9, choices=State, default=State.DRAFT)
    closed_at = models.DateTimeField(null=True)
    closed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT)
    captured_at_close = models.PositiveIntegerField(null=True)
    decision_reason = models.CharField(max_length=500, blank=True)

    class Meta:
        ordering = ("-id",)
        constraints = [
            models.CheckConstraint(
                condition=Q(minimum_orders__gt=0, capacity_orders__gte=F("minimum_orders")),
                name="campaign_threshold_within_capacity",
            ),
            models.UniqueConstraint(fields=["window"], condition=Q(state="open"), name="campaign_one_open_window"),
        ]
        indexes = [models.Index(fields=["cutoff_at"], condition=Q(state="open"), name="campaign_open_cutoff_idx")]


class CampaignCancellation(models.Model):
    """Audit record for staff cancelling a decided campaign. The campaign keeps its original decision fields."""

    campaign = models.OneToOneField(Campaign, on_delete=models.PROTECT, related_name="cancellation")
    prior_state = models.CharField(max_length=9, choices=Campaign.State)
    prior_closed_at = models.DateTimeField(null=True)
    prior_closed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+")
    prior_captured_at_close = models.PositiveIntegerField(null=True)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    reason = models.CharField(max_length=500)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.CheckConstraint(condition=~Q(reason=""), name="campaign_cancellation_reason")]
