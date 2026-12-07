from django.conf import settings
from django.db import models


class StockLot(models.Model):
    receipt = models.OneToOneField("procurement.Receipt", on_delete=models.PROTECT, related_name="lot")
    code = models.CharField(max_length=32, unique=True)
    on_hand = models.DecimalField(max_digits=12, decimal_places=3, default=0)
    reserved = models.DecimalField(max_digits=12, decimal_places=3, default=0)
    held = models.DecimalField(max_digits=12, decimal_places=3, default=0)
    restricted_at = models.DateTimeField(null=True)

    @property
    def available(self):
        return 0 if self.restricted_at else self.on_hand - self.reserved

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(on_hand__gte=models.F("reserved"), reserved__gte=0, held__gte=0),
                name="stock_lot_valid_balances",
            )
        ]


class Movement(models.Model):
    lot = models.ForeignKey(StockLot, on_delete=models.PROTECT, related_name="movements")
    action = models.CharField(max_length=24)
    reference = models.CharField(max_length=64)
    on_hand_delta = models.DecimalField(max_digits=12, decimal_places=3, default=0)
    reserved_delta = models.DecimalField(max_digits=12, decimal_places=3, default=0)
    held_delta = models.DecimalField(max_digits=12, decimal_places=3, default=0)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    reason = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("id",)
        constraints = [
            models.UniqueConstraint(fields=["lot", "action", "reference"], name="unique_lot_operation")
        ]


class Reservation(models.Model):
    class State(models.TextChoices):
        ACTIVE = "active", "Active"
        RELEASED = "released", "Released"
        CONSUMED = "consumed", "Consumed"
        PARTIAL = "partial", "Partially consumed"

    lot = models.ForeignKey(StockLot, on_delete=models.PROTECT, related_name="reservations")
    request_key = models.UUIDField()
    quantity = models.DecimalField(max_digits=12, decimal_places=3)
    state = models.CharField(max_length=8, choices=State, default=State.ACTIVE)
    created_at = models.DateTimeField(auto_now_add=True)
    closed_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["lot", "request_key"], name="unique_lot_reservation_key"),
            models.CheckConstraint(condition=models.Q(quantity__gt=0), name="stock_reservation_positive"),
        ]
