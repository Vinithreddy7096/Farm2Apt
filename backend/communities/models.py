from django.db import models


class DeliveryWindow(models.Model):
    apartment = models.ForeignKey(
        "accounts.Apartment", on_delete=models.PROTECT, related_name="delivery_windows",
    )
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    delivery_fee_paise = models.PositiveIntegerField(default=0)
    active = models.BooleanField(default=True)

    class Meta:
        ordering = ("starts_at", "id")
        indexes = [
            models.Index(fields=["apartment", "starts_at"], name="delivery_apartment_start_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(ends_at__gt=models.F("starts_at")),
                name="delivery_window_ends_after_start",
            ),
        ]
