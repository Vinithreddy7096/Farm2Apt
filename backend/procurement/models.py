from django.conf import settings
from django.db import models

from suppliers.models import SupplyOffer


class PurchaseOrder(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        ISSUED = "issued", "Issued"

    offer = models.OneToOneField(SupplyOffer, on_delete=models.PROTECT, related_name="purchase_order")
    supplier = models.ForeignKey("accounts.SupplierProfile", on_delete=models.PROTECT)
    product = models.CharField(max_length=120)
    unit = models.CharField(max_length=5, choices=SupplyOffer.Unit)
    harvest_start = models.DateField()
    harvest_end = models.DateField()
    original_quantity = models.DecimalField(max_digits=12, decimal_places=3)
    original_price_paise = models.PositiveIntegerField()
    quantity = models.DecimalField(max_digits=12, decimal_places=3)
    price_paise = models.PositiveIntegerField()
    received_quantity = models.DecimalField(max_digits=12, decimal_places=3, default=0)
    status = models.CharField(max_length=6, choices=Status, default=Status.DRAFT)
    created_at = models.DateTimeField(auto_now_add=True)
    issued_at = models.DateTimeField(null=True)

    @property
    def remaining_quantity(self):
        return self.quantity - self.received_quantity

    class Meta:
        ordering = ("-id",)
        constraints = [
            models.CheckConstraint(
                condition=models.Q(quantity__gt=0, price_paise__gt=0),
                name="purchase_order_positive_terms",
            ),
            models.CheckConstraint(
                condition=models.Q(received_quantity__gte=0, received_quantity__lte=models.F("quantity")),
                name="purchase_order_valid_received_balance",
            ),
        ]


class OrderEvent(models.Model):
    order = models.ForeignKey(PurchaseOrder, on_delete=models.PROTECT, related_name="history")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    action = models.CharField(max_length=16)
    reason = models.CharField(max_length=500, blank=True)
    before = models.JSONField(default=dict)
    after = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("id",)
        constraints = [
            models.UniqueConstraint(
                fields=["order", "action"], condition=models.Q(action="created"),
                name="purchase_order_one_creation_event",
            )
        ]


class Receipt(models.Model):
    order = models.ForeignKey(PurchaseOrder, on_delete=models.PROTECT, related_name="receipts")
    request_key = models.UUIDField()
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    accepted = models.DecimalField(max_digits=12, decimal_places=3)
    rejected = models.DecimalField(max_digits=12, decimal_places=3)
    quarantined = models.DecimalField(max_digits=12, decimal_places=3)
    rejected_reason = models.CharField(max_length=500, blank=True)
    quarantine_reason = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("id",)
        constraints = [
            models.UniqueConstraint(fields=["order", "request_key"], name="unique_order_receipt_key"),
            models.CheckConstraint(
                condition=models.Q(accepted__gte=0, rejected__gte=0, quarantined__gte=0)
                & (models.Q(accepted__gt=0) | models.Q(rejected__gt=0) | models.Q(quarantined__gt=0)),
                name="receipt_positive_total",
            ),
        ]
