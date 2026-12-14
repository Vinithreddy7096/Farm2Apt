from django.conf import settings
from django.db import models
from django.db.models import F, Q


class Fulfillment(models.Model):
    class State(models.TextChoices):
        PICKED = "picked", "Picked"
        PACKED = "packed", "Packed"
        DISPATCHED = "dispatched", "Dispatched"
        DELIVERED = "delivered", "Delivered"
        FAILED = "failed", "Failed"

    order = models.OneToOneField("orders.Order", primary_key=True, on_delete=models.PROTECT,
                                 related_name="fulfillment")
    state = models.CharField(max_length=10, choices=State, default=State.PICKED)
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT)
    dispatched_at = models.DateTimeField(null=True)
    drop_off_at = models.DateTimeField(null=True)
    verification_failures = models.PositiveSmallIntegerField(default=0)
    verification_locked_until = models.DateTimeField(null=True)
    handoff_at = models.DateTimeField(null=True)
    proof = models.CharField(max_length=500, blank=True)
    refund_paise = models.PositiveBigIntegerField(default=0)

    class Meta:
        indexes = [models.Index(fields=["driver", "state"], name="fulfillment_driver_state")]
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(state__in=["picked", "packed"], dispatched_at__isnull=True, handoff_at__isnull=True, proof="")
                    | Q(state="dispatched", driver__isnull=False, dispatched_at__isnull=False,
                        handoff_at__isnull=True, proof="")
                    | (Q(state__in=["delivered", "failed"], driver__isnull=False, dispatched_at__isnull=False,
                         handoff_at__isnull=False) & ~Q(proof=""))
                ),
                name="fulfillment_state_consistent",
            )
        ]


class CollectionCredential(models.Model):
    fulfillment = models.ForeignKey(Fulfillment, on_delete=models.CASCADE, related_name="credentials")
    version = models.UUIDField(unique=True)
    pin_digest = models.CharField(max_length=64)
    qr_digest = models.CharField(max_length=64)
    issued_at = models.DateTimeField()
    expires_at = models.DateTimeField()
    retired_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["fulfillment"], condition=Q(retired_at__isnull=True),
                name="one_active_collection_credential",
            ),
        ]
        indexes = [models.Index(fields=["fulfillment", "issued_at"], name="collection_issue_time")]


class CollectionReceipt(models.Model):
    fulfillment = models.OneToOneField(Fulfillment, on_delete=models.PROTECT, related_name="collection_receipt")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    request_key = models.UUIDField()
    fingerprint = models.CharField(max_length=64)


class CollectionAttemptBudget(models.Model):
    actor = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    starts_at = models.DateTimeField()
    attempts = models.PositiveSmallIntegerField(default=0)


class FulfillmentLine(models.Model):
    order_line = models.OneToOneField("orders.OrderLine", primary_key=True, on_delete=models.PROTECT,
                                      related_name="fulfillment_line")
    picked_quantity = models.PositiveIntegerField()
    packed_quantity = models.PositiveIntegerField(null=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(packed_quantity__isnull=True) | Q(packed_quantity__lte=F("picked_quantity")),
                name="fulfillment_packed_at_most_picked",
            )
        ]


class FulfillmentEvent(models.Model):
    fulfillment = models.ForeignKey(Fulfillment, on_delete=models.PROTECT, related_name="events")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    action = models.CharField(max_length=12)
    details = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["pk"]


class StockReturn(models.Model):
    """Stock carried back after a failed handoff. It stays out of sellable inventory until warehouse decides."""

    class State(models.TextChoices):
        AWAITING = "awaiting", "Awaiting quality decision"
        RESTOCKED = "restocked", "Restocked"
        REJECTED = "rejected", "Rejected"

    order_line = models.OneToOneField("orders.OrderLine", primary_key=True, on_delete=models.PROTECT,
                                      related_name="stock_return")
    lot = models.ForeignKey("inventory.StockLot", on_delete=models.PROTECT, related_name="returns")
    dispatched_quantity = models.DecimalField(max_digits=12, decimal_places=3)
    returned_quantity = models.DecimalField(max_digits=12, decimal_places=3, null=True)
    restocked_quantity = models.DecimalField(max_digits=12, decimal_places=3, null=True)
    state = models.CharField(max_length=9, choices=State, default=State.AWAITING)
    decided_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT)
    decided_at = models.DateTimeField(null=True)
    reason = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(state="awaiting", returned_quantity__isnull=True, restocked_quantity__isnull=True,
                      decided_by__isnull=True, decided_at__isnull=True, reason="")
                    | (Q(state__in=["restocked", "rejected"], decided_by__isnull=False, decided_at__isnull=False,
                         returned_quantity__lte=F("dispatched_quantity"),
                         restocked_quantity__lte=F("returned_quantity"), restocked_quantity__gte=0)
                       & ~Q(reason=""))
                ),
                name="stock_return_decision_valid",
            ),
            models.CheckConstraint(
                condition=Q(state="awaiting") | Q(state="restocked", restocked_quantity__gt=0)
                | Q(state="rejected", restocked_quantity=0),
                name="stock_return_state_matches_restock",
            ),
            models.CheckConstraint(condition=Q(dispatched_quantity__gt=0), name="stock_return_dispatched_positive"),
        ]
