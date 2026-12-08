from django.db import models


class PilotCycle(models.Model):
    class Kind(models.TextChoices):
        SYNTHETIC = "synthetic", "Synthetic"
        REAL = "real", "Real"

    campaign = models.OneToOneField("campaigns.Campaign", on_delete=models.PROTECT)
    label = models.CharField(max_length=120)
    kind = models.CharField(max_length=9, choices=Kind)
    packing_paise = models.PositiveBigIntegerField(null=True)
    payment_paise = models.PositiveBigIntegerField(null=True)
    delivery_paise = models.PositiveBigIntegerField(null=True)
    complaints = models.PositiveIntegerField(null=True)

    class Meta:
        ordering = ("-id",)
        constraints = [models.CheckConstraint(
            condition=models.Q(kind__in=("synthetic", "real")), name="pilot_cycle_valid_kind",
        )]


class CycleReceipt(models.Model):
    cycle = models.ForeignKey(PilotCycle, on_delete=models.PROTECT, related_name="receipts")
    receipt = models.OneToOneField("procurement.Receipt", on_delete=models.PROTECT)
