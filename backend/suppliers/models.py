from django.conf import settings
from django.db import models

from accounts.models import SupplierProfile


class SupplierStatusChange(models.Model):
    supplier = models.ForeignKey(SupplierProfile, on_delete=models.CASCADE, related_name="status_changes")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    from_status = models.CharField(max_length=9, choices=SupplierProfile.Status)
    to_status = models.CharField(max_length=9, choices=SupplierProfile.Status)
    reason = models.CharField(max_length=500)
    created_at = models.DateTimeField(auto_now_add=True)


class SupplyOffer(models.Model):
    class Unit(models.TextChoices):
        KG = "kg", "Kilogram"
        GRAM = "g", "Gram"
        PIECE = "piece", "Piece"
        BUNCH = "bunch", "Bunch"

    class Grade(models.TextChoices):
        A = "A", "Grade A"
        B = "B", "Grade B"

    class State(models.TextChoices):
        SUBMITTED = "submitted", "Submitted"
        REVIEWED = "reviewed", "Reviewed"
        DECLINED = "declined", "Declined"
        # The farmer marked the lot unavailable before it became a purchase order.
        WITHDRAWN = "withdrawn", "Withdrawn"

    supplier = models.ForeignKey(SupplierProfile, on_delete=models.CASCADE, related_name="offers")
    submission_key = models.UUIDField()
    submission_digest = models.CharField(max_length=64)
    product = models.CharField(max_length=120)
    quantity = models.DecimalField(max_digits=12, decimal_places=3)
    unit = models.CharField(max_length=5, choices=Unit)
    grade = models.CharField(max_length=1, choices=Grade, blank=True, default="")
    expected_price_paise = models.PositiveIntegerField()
    harvest_start = models.DateField()
    harvest_end = models.DateField()
    state = models.CharField(max_length=9, choices=State, default=State.SUBMITTED)
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    reviewed_at = models.DateTimeField(null=True)
    review_reason = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at", "-pk")
        constraints = [
            models.UniqueConstraint(fields=["supplier", "submission_key"], name="unique_offer_submission"),
            models.CheckConstraint(condition=models.Q(quantity__gt=0), name="positive_offer_quantity"),
            models.CheckConstraint(condition=models.Q(expected_price_paise__gt=0), name="positive_offer_price"),
            models.CheckConstraint(
                condition=models.Q(harvest_end__gte=models.F("harvest_start")), name="ordered_harvest_dates"
            ),
        ]
