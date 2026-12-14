from django.conf import settings
from django.db import models

from suppliers.models import SupplyOffer


class PurchaseOrder(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        ISSUED = "issued", "Issued"

    class SupplierResponse(models.TextChoices):
        PENDING = "pending", "Awaiting farmer"
        ACCEPTED = "accepted", "Accepted"
        DECLINED = "declined", "Declined"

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
    # Farm-gate collection time agreed with the farmer.
    pickup_at = models.DateTimeField(null=True, blank=True)
    # The farmer's answer to an issued order.
    supplier_response = models.CharField(max_length=8, choices=SupplierResponse, default=SupplierResponse.PENDING)
    responded_at = models.DateTimeField(null=True, blank=True)
    response_reason = models.CharField(max_length=500, blank=True)
    # The farmer finished harvesting and packing and the lot is waiting at the farm gate.
    ready_at = models.DateTimeField(null=True, blank=True)
    crates = models.PositiveSmallIntegerField(null=True, blank=True)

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


class AdjustmentRequest(models.Model):
    """A farmer's proposal to change the quantity or rate of an issued order before anything is received."""

    class Reason(models.TextChoices):
        WEATHER = "weather", "Weather or rain"
        PARTIAL_HARVEST = "partial_harvest", "Partial harvest"
        MARKET_RATE = "market_rate", "Market rate"
        OTHER = "other", "Other"

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        WITHDRAWN = "withdrawn", "Withdrawn"

    order = models.ForeignKey(PurchaseOrder, on_delete=models.PROTECT, related_name="adjustments")
    request_key = models.UUIDField()
    requested_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    quantity = models.DecimalField(max_digits=12, decimal_places=3)
    price_paise = models.PositiveIntegerField()
    reason = models.CharField(max_length=16, choices=Reason)
    note = models.CharField(max_length=500, blank=True)
    status = models.CharField(max_length=9, choices=Status, default=Status.OPEN)
    response = models.CharField(max_length=500, blank=True)
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    resolved_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-id",)
        constraints = [
            models.UniqueConstraint(fields=["order", "request_key"], name="adjustment_request_once"),
            models.UniqueConstraint(fields=["order"], condition=models.Q(status="open"), name="adjustment_one_open_per_order"),
            models.CheckConstraint(condition=models.Q(quantity__gt=0, price_paise__gt=0), name="adjustment_positive_terms"),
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
