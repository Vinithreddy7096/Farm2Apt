import secrets

from django.conf import settings
from django.db import models
from django.db.models import F, Q


def new_pickup_pin():
    """A 4-digit code the resident shows at handover. It confirms the right person received the crate."""
    return f"{secrets.randbelow(10000):04d}"


class Order(models.Model):
    class Status(models.TextChoices):
        STAGED = "staged", "Staged"
        CANCELLED = "cancelled", "Cancelled"

    class Handover(models.TextChoices):
        DOORSTEP = "doorstep", "Doorstep drop"
        LOBBY = "lobby", "Tower lobby crate"
        SECURITY = "security", "Leave with security"

    class IfUnavailable(models.TextChoices):
        REFUND = "refund", "Refund unavailable items"
        CALL = "call", "Call me first"

    resident = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="resident_orders")
    apartment = models.ForeignKey("accounts.Apartment", on_delete=models.PROTECT)
    window = models.ForeignKey("communities.DeliveryWindow", on_delete=models.PROTECT)
    campaign = models.ForeignKey("campaigns.Campaign", on_delete=models.PROTECT, null=True, related_name="orders")
    qualified_at = models.DateTimeField(null=True)
    apartment_name = models.CharField(max_length=160)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    request_key = models.UUIDField()
    request_fingerprint = models.CharField(max_length=64)
    quote_version = models.CharField(max_length=64)
    subtotal_paise = models.PositiveBigIntegerField()
    delivery_fee_paise = models.PositiveBigIntegerField()
    total_paise = models.PositiveBigIntegerField()
    status = models.CharField(max_length=9, choices=Status, default=Status.STAGED)
    created_at = models.DateTimeField(auto_now_add=True)
    cancelled_at = models.DateTimeField(null=True)
    cancelled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="cancelled_resident_orders", null=True,
    )
    cancellation_reason = models.CharField(max_length=500, blank=True)
    # Resident delivery preferences, shown to the warehouse and the driver.
    handover = models.CharField(max_length=8, choices=Handover, default=Handover.DOORSTEP)
    handover_note = models.CharField(max_length=200, blank=True)
    if_unavailable = models.CharField(max_length=6, choices=IfUnavailable, default=IfUnavailable.REFUND)
    pickup_pin = models.CharField(max_length=4, default=new_pickup_pin)

    class Meta:
        ordering = ("-id",)
        constraints = [
            models.UniqueConstraint(fields=["resident", "request_key"], name="unique_resident_checkout_key"),
            models.CheckConstraint(
                condition=Q(total_paise=F("subtotal_paise") + F("delivery_fee_paise"), starts_at__lt=F("ends_at")),
                name="resident_order_snapshot_valid",
            ),
            models.CheckConstraint(
                condition=(
                    Q(status="staged", cancelled_at__isnull=True, cancelled_by__isnull=True, cancellation_reason="")
                    | (Q(status="cancelled", cancelled_at__isnull=False)
                       & (Q(cancelled_by__isnull=False) | Q(campaign__isnull=False)) & ~Q(cancellation_reason=""))
                ),
                name="resident_order_cancellation_valid",
            ),
        ]


class OrderLine(models.Model):
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="items")
    pack = models.ForeignKey("catalog.SellablePack", on_delete=models.PROTECT)
    reservation = models.OneToOneField("inventory.Reservation", on_delete=models.PROTECT, related_name="order_line")
    product_name = models.CharField(max_length=160)
    name = models.CharField(max_length=160)
    unit = models.CharField(max_length=40)
    inventory_quantity = models.DecimalField(max_digits=12, decimal_places=3)
    quantity = models.PositiveIntegerField()
    price_paise = models.PositiveBigIntegerField()
    price_version = models.UUIDField()
    line_total_paise = models.PositiveBigIntegerField()

    class Meta:
        ordering = ("pack_id",)
        constraints = [
            models.UniqueConstraint(fields=["order", "pack"], name="unique_order_pack_line"),
            models.CheckConstraint(
                condition=Q(
                    quantity__gt=0, inventory_quantity__gt=0, price_paise__gt=0,
                    line_total_paise=F("price_paise") * F("quantity"),
                ),
                name="resident_order_line_snapshot_valid",
            ),
        ]
