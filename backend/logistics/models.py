from django.conf import settings
from django.db import models
from django.db.models import Q


class DriverProfile(models.Model):
    """The vehicle a driver is using, shown on tasks and hub gate checks."""

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="driver_profile")
    vehicle_number = models.CharField(max_length=20, blank=True)
    vehicle_type = models.CharField(max_length=40, blank=True)
    updated_at = models.DateTimeField(auto_now=True)


class FarmPickup(models.Model):
    """A driver's collection of an issued purchase order from the farm gate and delivery to the hub."""

    order = models.OneToOneField("procurement.PurchaseOrder", on_delete=models.PROTECT, related_name="farm_pickup")
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="farm_pickups")
    assigned_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    assigned_at = models.DateTimeField()
    arrived_at = models.DateTimeField(null=True, blank=True)
    picked_up_at = models.DateTimeField(null=True, blank=True)
    lot_code = models.CharField(max_length=24, unique=True, null=True, blank=True)
    crates = models.PositiveSmallIntegerField(null=True, blank=True)
    net_weight_kg = models.DecimalField(max_digits=9, decimal_places=2, null=True, blank=True)
    temperature_c = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    notes = models.CharField(max_length=500, blank=True)
    hub_drop_off_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-assigned_at", "-pk")
        constraints = [
            models.CheckConstraint(
                condition=Q(picked_up_at__isnull=True, crates__isnull=True, net_weight_kg__isnull=True, lot_code__isnull=True)
                | Q(picked_up_at__isnull=False, crates__gt=0, net_weight_kg__gt=0, lot_code__isnull=False),
                name="farm_pickup_proof_complete",
            ),
            models.CheckConstraint(
                condition=Q(hub_drop_off_at__isnull=True) | Q(picked_up_at__isnull=False),
                name="farm_pickup_hub_after_pickup",
            ),
        ]


class LoadCheck(models.Model):
    """The driver confirmed a dispatched resident order is on the van before leaving the hub."""

    fulfillment = models.OneToOneField("fulfillment.Fulfillment", on_delete=models.CASCADE, related_name="load_check")
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    loaded_at = models.DateTimeField(auto_now_add=True)


class CommunityHandover(models.Model):
    """The driver hands one apartment's bags to its coordinator, who confirms with a one-time code."""

    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="community_handovers")
    apartment = models.ForeignKey("accounts.Apartment", on_delete=models.PROTECT, related_name="driver_handovers")
    service_date = models.DateField()
    arrived_at = models.DateTimeField()
    # The orders on the van for this apartment when the driver arrived.
    order_ids = models.JSONField(default=list)
    code_digest = models.CharField(max_length=64, blank=True)
    code_issued_at = models.DateTimeField(null=True, blank=True)
    code_expires_at = models.DateTimeField(null=True, blank=True)
    code_issued_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    failures = models.PositiveSmallIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)
    confirmed_at = models.DateTimeField(null=True, blank=True)
    received_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    received_by_name = models.CharField(max_length=120, blank=True)
    proof_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-arrived_at", "-pk")
        constraints = [
            models.UniqueConstraint(fields=["driver", "apartment", "service_date"], name="one_handover_per_driver_stop_day"),
            models.CheckConstraint(
                condition=Q(confirmed_at__isnull=True, received_by__isnull=True)
                | Q(confirmed_at__isnull=False, received_by__isnull=False),
                name="handover_confirmed_by_coordinator",
            ),
            models.CheckConstraint(condition=Q(proof_at__isnull=True) | Q(confirmed_at__isnull=False), name="handover_proof_after_confirm"),
        ]


class DeliveryIncident(models.Model):
    class Kind(models.TextChoices):
        GATE_ACCESS = "gate_access", "Gate access denied"
        TRAFFIC = "traffic", "Traffic or route delay"
        COLD_CHAIN = "cold_chain", "Cold-chain temperature alert"
        DAMAGED = "damaged", "Damaged crate"
        COORDINATOR = "coordinator", "Coordinator unavailable"
        VEHICLE = "vehicle", "Vehicle problem"
        OTHER = "other", "Something else"

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        ACKNOWLEDGED = "acknowledged", "Acknowledged"

    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="delivery_incidents")
    request_key = models.UUIDField()
    kind = models.CharField(max_length=12, choices=Kind)
    delay_minutes = models.PositiveSmallIntegerField(null=True, blank=True)
    apartment = models.ForeignKey("accounts.Apartment", null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    pickup = models.ForeignKey(FarmPickup, null=True, blank=True, on_delete=models.PROTECT, related_name="incidents")
    description = models.CharField(max_length=1000)
    status = models.CharField(max_length=12, choices=Status, default=Status.OPEN)
    acknowledged_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    acknowledged_at = models.DateTimeField(null=True, blank=True)
    response = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "-pk")
        constraints = [models.UniqueConstraint(fields=["driver", "request_key"], name="delivery_incident_once")]


class DriverPhoto(models.Model):
    """Pickup, delivery and incident evidence, plus delivery signatures. Stored in the database like farmer uploads."""

    class Kind(models.TextChoices):
        PICKUP = "pickup", "Pickup photo"
        DELIVERY = "delivery", "Delivery photo"
        SIGNATURE = "signature", "Recipient signature"
        INCIDENT = "incident", "Incident photo"

    kind = models.CharField(max_length=9, choices=Kind)
    pickup = models.ForeignKey(FarmPickup, null=True, blank=True, on_delete=models.CASCADE, related_name="photos")
    handover = models.ForeignKey(CommunityHandover, null=True, blank=True, on_delete=models.CASCADE, related_name="photos")
    incident = models.ForeignKey(DeliveryIncident, null=True, blank=True, on_delete=models.CASCADE, related_name="photos")
    content_type = models.CharField(max_length=40)
    size = models.PositiveIntegerField()
    sha256 = models.CharField(max_length=64)
    data = models.BinaryField(editable=False)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("pk",)
        constraints = [
            models.CheckConstraint(
                condition=Q(pickup__isnull=False, handover__isnull=True, incident__isnull=True)
                | Q(pickup__isnull=True, handover__isnull=False, incident__isnull=True)
                | Q(pickup__isnull=True, handover__isnull=True, incident__isnull=False),
                name="driver_photo_has_one_subject",
            ),
        ]
