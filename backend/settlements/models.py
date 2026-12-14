from django.conf import settings
from django.db import models
from django.db.models import Q


class Settlement(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        APPROVED = "approved", "Approved"
        PAID = "paid", "Paid"

    order = models.ForeignKey("procurement.PurchaseOrder", on_delete=models.PROTECT, related_name="settlements")
    status = models.CharField(max_length=8, choices=Status, default=Status.DRAFT)
    approved_total_paise = models.PositiveBigIntegerField(null=True)
    approved_at = models.DateTimeField(null=True)
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+")
    paid_at = models.DateTimeField(null=True)
    paid_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+")
    payout_reference = models.CharField(max_length=160, unique=True, null=True)
    payout_evidence = models.CharField(max_length=500, blank=True)
    # The farmer's verified primary account when the payout was recorded, masked, e.g. "SBI · •••• 4829".
    paid_to = models.CharField(max_length=160, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-id",)
        constraints = [models.UniqueConstraint(
            fields=("order",), condition=Q(status="draft"), name="settlement_one_draft_per_order",
        )]


class PayableLine(models.Model):
    settlement = models.ForeignKey(Settlement, on_delete=models.PROTECT, related_name="lines")
    source = models.OneToOneField("inventory.Movement", on_delete=models.PROTECT, related_name="payable_line")
    quantity = models.DecimalField(max_digits=12, decimal_places=3)
    rate_paise = models.PositiveIntegerField()
    amount_paise = models.PositiveBigIntegerField()

    class Meta:
        ordering = ("id",)
        constraints = [models.CheckConstraint(
            condition=Q(quantity__gt=0, rate_paise__gt=0), name="settlement_positive_payable_terms",
        )]


class Adjustment(models.Model):
    settlement = models.ForeignKey(Settlement, on_delete=models.PROTECT, related_name="adjustments")
    amount_paise = models.BigIntegerField()
    reason = models.CharField(max_length=500)
    authorized_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("id",)
