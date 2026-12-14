from django.conf import settings
from django.core.validators import RegexValidator
from django.db import models
from django.db.models import Q

from accounts.models import SupplierProfile

MOBILE = RegexValidator(r"^[6-9]\d{9}$", "Enter a 10-digit Indian mobile number.")
PIN_CODE = RegexValidator(r"^[1-9]\d{5}$", "Enter a 6-digit PIN code.")
IFSC = RegexValidator(r"^[A-Z]{4}0[A-Z0-9]{6}$", "Enter an 11-character IFSC code, for example SBIN0020412.")
ACCOUNT_NUMBER = RegexValidator(r"^\d{9,18}$", "Enter an account number of 9 to 18 digits.")
UPI_ID = RegexValidator(r"^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9]{1,30}$", "Enter a UPI ID such as name@bank.")


class FarmerApplication(models.Model):
    """What a farmer or FPO tells us during onboarding, plus their app preferences."""

    class SupplierType(models.TextChoices):
        INDIVIDUAL = "individual", "Individual farmer"
        FPO = "fpo", "FPO / farmer collective"

    class Language(models.TextChoices):
        ENGLISH = "en", "English"
        HINDI = "hi", "Hindi"
        TELUGU = "te", "Telugu"

    supplier = models.OneToOneField(SupplierProfile, on_delete=models.CASCADE, related_name="application")
    supplier_type = models.CharField(max_length=10, choices=SupplierType, default=SupplierType.INDIVIDUAL)
    full_name = models.CharField(max_length=120, blank=True)
    mobile = models.CharField(max_length=10, blank=True, validators=[MOBILE])
    village = models.CharField(max_length=120, blank=True)
    district = models.CharField(max_length=80, blank=True)
    pin_code = models.CharField(max_length=6, blank=True, validators=[PIN_CODE])
    fpo_name = models.CharField(max_length=160, blank=True)
    language = models.CharField(max_length=2, choices=Language, default=Language.ENGLISH)
    notify_new_orders = models.BooleanField(default=True)
    notify_pickup = models.BooleanField(default=True)
    notify_settlements = models.BooleanField(default=True)
    notify_voice_calls = models.BooleanField(default=False)
    # Set when the farmer sends the application for review; cleared when procurement asks for changes.
    submitted_at = models.DateTimeField(null=True, blank=True)
    review_reason = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class Farm(models.Model):
    class FarmingType(models.TextChoices):
        CONVENTIONAL = "conventional", "Conventional"
        ORGANIC = "organic", "Organic / natural"
        POLYHOUSE = "polyhouse", "Polyhouse"

    class Season(models.TextChoices):
        KHARIF = "kharif", "Kharif (Jun – Oct)"
        RABI = "rabi", "Rabi (Nov – Mar)"
        YEAR_ROUND = "year_round", "Year-round"

    IRRIGATION = ("borewell", "drip", "canal", "rainfed")

    supplier = models.ForeignKey(SupplierProfile, on_delete=models.CASCADE, related_name="farms")
    name = models.CharField(max_length=120)
    area_acres = models.DecimalField(max_digits=7, decimal_places=2)
    farming_type = models.CharField(max_length=12, choices=FarmingType, default=FarmingType.CONVENTIONAL)
    irrigation = models.JSONField(default=list, blank=True)
    soil_type = models.CharField(max_length=40, blank=True)
    village = models.CharField(max_length=120, blank=True)
    latitude = models.DecimalField(max_digits=8, decimal_places=5, null=True, blank=True)
    longitude = models.DecimalField(max_digits=8, decimal_places=5, null=True, blank=True)
    region = models.CharField(max_length=160, blank=True)
    # [{"crop": "Tomatoes", "acres": "1.50"}, ...]
    crops = models.JSONField(default=list, blank=True)
    season = models.CharField(max_length=10, choices=Season, blank=True)
    is_primary = models.BooleanField(default=False)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-is_primary", "pk")
        constraints = [
            models.CheckConstraint(condition=Q(area_acres__gt=0), name="farm_positive_area"),
            models.UniqueConstraint(
                fields=["supplier"], condition=Q(is_primary=True, active=True), name="farm_one_primary_per_supplier",
            ),
            models.CheckConstraint(
                condition=(Q(latitude__isnull=True) & Q(longitude__isnull=True))
                | (Q(latitude__gte=-90, latitude__lte=90, longitude__gte=-180, longitude__lte=180)),
                name="farm_valid_coordinates",
            ),
        ]


class PayoutAccount(models.Model):
    """A bank account the farmer wants settlements paid into. Finance verifies it before relying on it."""

    class Status(models.TextChoices):
        PENDING = "pending", "Pending verification"
        VERIFIED = "verified", "Verified"
        REJECTED = "rejected", "Rejected"

    supplier = models.ForeignKey(SupplierProfile, on_delete=models.CASCADE, related_name="payout_accounts")
    holder_name = models.CharField(max_length=120)
    bank_name = models.CharField(max_length=80)
    account_number = models.CharField(max_length=18, validators=[ACCOUNT_NUMBER])
    ifsc = models.CharField(max_length=11, validators=[IFSC])
    upi_id = models.CharField(max_length=96, blank=True, validators=[UPI_ID])
    status = models.CharField(max_length=8, choices=Status, default=Status.PENDING)
    review_reason = models.CharField(max_length=500, blank=True)
    is_primary = models.BooleanField(default=False)
    active = models.BooleanField(default=True)
    verified_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    verified_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def masked_number(self):
        return "•••• " + self.account_number[-4:]

    class Meta:
        ordering = ("-is_primary", "-pk")
        constraints = [
            models.UniqueConstraint(
                fields=["supplier"], condition=Q(is_primary=True, active=True), name="payout_one_primary_per_supplier",
            ),
            models.UniqueConstraint(
                fields=["supplier", "account_number", "ifsc"], condition=Q(active=True),
                name="payout_account_once_per_supplier",
            ),
        ]


class SupplierTicket(models.Model):
    """A farmer's support request or dispute, optionally about one of their purchase orders."""

    class Category(models.TextChoices):
        SUPPORT = "support", "General support"
        QC_DISPUTE = "qc_dispute", "QC or grade dispute"
        WEIGHT_DISPUTE = "weight_dispute", "Weight deduction"
        RATE_DISPUTE = "rate_dispute", "Wrong rate applied"
        MISSING_PAYMENT = "missing_payment", "Missing payment"

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        IN_REVIEW = "in_review", "In review"
        RESOLVED = "resolved", "Resolved"

    supplier = models.ForeignKey(SupplierProfile, on_delete=models.PROTECT, related_name="tickets")
    order = models.ForeignKey(
        "procurement.PurchaseOrder", on_delete=models.PROTECT, null=True, blank=True, related_name="supplier_tickets",
    )
    request_key = models.UUIDField()
    category = models.CharField(max_length=16, choices=Category)
    subject = models.CharField(max_length=120)
    reason = models.CharField(max_length=60, blank=True)
    status = models.CharField(max_length=10, choices=Status, default=Status.OPEN)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-updated_at", "-pk")
        constraints = [
            models.UniqueConstraint(fields=["supplier", "request_key"], name="supplier_ticket_request_once"),
            models.CheckConstraint(
                condition=Q(status="resolved", resolved_at__isnull=False)
                | (~Q(status="resolved") & Q(resolved_at__isnull=True)),
                name="supplier_ticket_resolved_at_matches_status",
            ),
        ]


class TicketMessage(models.Model):
    ticket = models.ForeignKey(SupplierTicket, on_delete=models.CASCADE, related_name="messages")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    from_staff = models.BooleanField(default=False)
    body = models.CharField(max_length=1000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("pk",)


class SupplierDocument(models.Model):
    """A photo or PDF a farmer uploaded. Stored in the database: the pilot has no object storage."""

    class Kind(models.TextChoices):
        IDENTITY_FRONT = "identity_front", "Identity proof (front)"
        IDENTITY_BACK = "identity_back", "Identity proof (back)"
        PAN = "pan", "PAN card"
        LAND_RECORD = "land_record", "Land record or lease"
        BANK_PROOF = "bank_proof", "Cancelled cheque or passbook"
        CERTIFICATE = "certificate", "Organic or FPO certificate"
        FARM_PHOTO = "farm_photo", "Farm photo"
        PRODUCE_PHOTO = "produce_photo", "Produce photo"
        EVIDENCE = "evidence", "Dispute evidence"

    # Kinds that belong to the application itself; each holds one current file.
    SINGLE = frozenset({"identity_front", "identity_back", "pan", "land_record", "bank_proof"})
    APPLICATION = SINGLE | {"certificate", "farm_photo"}

    supplier = models.ForeignKey(SupplierProfile, on_delete=models.CASCADE, related_name="documents")
    kind = models.CharField(max_length=16, choices=Kind)
    farm = models.ForeignKey(Farm, null=True, blank=True, on_delete=models.CASCADE, related_name="photos")
    offer = models.ForeignKey(
        "suppliers.SupplyOffer", null=True, blank=True, on_delete=models.CASCADE, related_name="photos",
    )
    ticket = models.ForeignKey(SupplierTicket, null=True, blank=True, on_delete=models.CASCADE, related_name="attachments")
    name = models.CharField(max_length=120)
    content_type = models.CharField(max_length=40)
    size = models.PositiveIntegerField()
    sha256 = models.CharField(max_length=64)
    data = models.BinaryField(editable=False)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("pk",)
        indexes = [models.Index(fields=["supplier", "kind"], name="supplier_document_kind_idx")]
