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


class ApartmentRegistration(models.Model):
    """A society's request to join Farm2Apartment, submitted from the public site."""

    class City(models.TextChoices):
        BENGALURU = "Bengaluru"
        MUMBAI = "Mumbai"
        PUNE = "Pune"
        HYDERABAD = "Hyderabad"
        DELHI_NCR = "Delhi NCR"
        CHENNAI = "Chennai"
        OTHER = "Other"

    class Status(models.TextChoices):
        NEW = "new", "New"
        CONTACTED = "contacted", "Contacted"
        ONBOARDED = "onboarded", "Onboarded"
        DECLINED = "declined", "Declined"

    class Source(models.TextChoices):
        REGISTER = "register", "Register page"
        AVAILABILITY = "availability", "Availability checker"

    request_key = models.UUIDField(unique=True)
    request_fingerprint = models.CharField(max_length=64)
    society_name = models.CharField(max_length=160)
    city = models.CharField(max_length=16, choices=City)
    pin_code = models.CharField(max_length=6)
    total_flats = models.PositiveIntegerField()
    contact_name = models.CharField(max_length=120)
    mobile_number = models.CharField(max_length=10, blank=True)
    email = models.EmailField(max_length=254, blank=True)
    delivery_days = models.JSONField(default=list)
    source = models.CharField(max_length=12, choices=Source, default=Source.REGISTER)
    status = models.CharField(max_length=9, choices=Status, default=Status.NEW)
    note = models.CharField(max_length=500, blank=True)
    handled_by = models.ForeignKey("accounts.User", null=True, on_delete=models.PROTECT, related_name="+")
    handled_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [models.Index(fields=["status", "created_at"], name="registration_status_idx")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(total_flats__gte=10, pin_code__regex=r"^[1-9][0-9]{5}$")
                & (models.Q(mobile_number__regex=r"^[6-9][0-9]{9}$") | models.Q(mobile_number=""))
                & ~models.Q(mobile_number="", email=""),
                name="registration_details_valid",
            ),
        ]


class JoinRequest(models.Model):
    """A signed-in resident's request to join an apartment. Approval creates the membership."""

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        DECLINED = "declined", "Declined"

    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="join_requests")
    apartment = models.ForeignKey("accounts.Apartment", on_delete=models.CASCADE, related_name="join_requests")
    class Residency(models.TextChoices):
        UNSTATED = "", "Not stated"
        OWNER = "owner", "Owner"
        TENANT = "tenant", "Tenant"

    tower = models.CharField(max_length=60)
    floor = models.CharField(max_length=20, blank=True)
    flat_number = models.CharField(max_length=20)
    residency = models.CharField(max_length=6, choices=Residency, blank=True, default=Residency.UNSTATED)
    resident_name = models.CharField(max_length=120)
    mobile_number = models.CharField(max_length=10)
    status = models.CharField(max_length=8, choices=Status, default=Status.PENDING)
    note = models.CharField(max_length=500, blank=True)
    handled_by = models.ForeignKey("accounts.User", null=True, on_delete=models.PROTECT, related_name="+")
    handled_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [
            models.UniqueConstraint(fields=["user", "apartment"], condition=models.Q(status="pending"),
                                    name="join_request_one_pending"),
            models.CheckConstraint(condition=models.Q(mobile_number__regex=r"^[6-9][0-9]{9}$"),
                                   name="join_request_mobile_valid"),
        ]


class LaunchWaitlistEntry(models.Model):
    """A visitor who asked to hear when a launching-soon apartment goes live."""

    apartment = models.ForeignKey("accounts.Apartment", on_delete=models.CASCADE, related_name="launch_waitlist")
    contact = models.CharField(max_length=254)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [models.UniqueConstraint(fields=["apartment", "contact"], name="unique_waitlist_contact")]
