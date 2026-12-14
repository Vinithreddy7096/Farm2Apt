from uuid import uuid4

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils import timezone


class PaymentAttempt(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        CAPTURED = "captured", "Captured"
        FAILED = "failed", "Failed"
        TIMED_OUT = "timed_out", "Timed out"

    class Provider(models.TextChoices):
        SIMULATED = "simulated", "Simulated"
        RAZORPAY = "razorpay", "Razorpay"

    order = models.OneToOneField("orders.Order", on_delete=models.PROTECT, related_name="payment")
    public_id = models.UUIDField(default=uuid4, unique=True, editable=False)
    provider = models.CharField(max_length=9, choices=Provider, default=Provider.SIMULATED)
    # The provider's reference for this attempt: a simulated id, or the Razorpay order id (order_...).
    provider_payment_id = models.CharField(max_length=100, unique=True)
    # Razorpay's id for the payment that was captured (pay_...); refunds are issued against it.
    gateway_payment_id = models.CharField(max_length=100, blank=True)
    amount_paise = models.PositiveBigIntegerField()
    currency = models.CharField(max_length=3, default="INR")
    status = models.CharField(max_length=9, choices=Status, default=Status.PENDING)
    eligible_for_qualification = models.BooleanField(default=False)
    captured_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()

    class Meta:
        indexes = [models.Index(fields=["status", "expires_at"], name="payment_state_expiry")]
        constraints = [
            models.CheckConstraint(
                condition=Q(amount_paise__gt=0, currency="INR"), name="payment_positive_inr",
            ),
            models.CheckConstraint(
                condition=(
                    Q(status="captured", captured_at__isnull=False)
                    | Q(status__in=["pending", "failed", "timed_out"], captured_at__isnull=True,
                        eligible_for_qualification=False)
                ),
                name="payment_capture_state_valid",
            ),
        ]


class ProviderEvent(models.Model):
    class Status(models.TextChoices):
        APPLIED = "applied", "Applied"
        IGNORED = "ignored", "Ignored"
        EXCEPTION = "exception", "Exception"

    event_id = models.CharField(max_length=100, unique=True)
    attempt = models.ForeignKey(PaymentAttempt, null=True, on_delete=models.PROTECT, related_name="events")
    payload = models.JSONField()
    status = models.CharField(max_length=9, choices=Status)
    reason = models.CharField(max_length=240, blank=True)
    observed_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True)
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT)
    resolution_reason = models.CharField(max_length=500, blank=True)

    class Meta:
        ordering = ("-id",)


class Refund(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        SUCCEEDED = "succeeded", "Succeeded"
        EXCEPTION = "exception", "Exception"

    payment = models.ForeignKey(PaymentAttempt, on_delete=models.PROTECT, related_name="refunds")
    public_id = models.UUIDField(default=uuid4, unique=True, editable=False)
    business_key = models.CharField(max_length=120)
    amount_paise = models.PositiveBigIntegerField()
    reason = models.CharField(max_length=500)
    status = models.CharField(max_length=9, choices=Status, default=Status.PENDING)
    provider_refund_id = models.CharField(max_length=100, null=True, unique=True)
    attempt_count = models.PositiveSmallIntegerField(default=0)
    next_retry_at = models.DateTimeField(default=timezone.now)
    last_error = models.CharField(max_length=240, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    succeeded_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ("id",)
        indexes = [models.Index(fields=["status", "next_retry_at"], name="refund_state_retry")]
        constraints = [
            models.UniqueConstraint(fields=["payment", "business_key"], name="refund_once_per_business_key"),
            models.CheckConstraint(condition=Q(amount_paise__gt=0), name="refund_positive_amount"),
            models.CheckConstraint(
                condition=(
                    Q(status="succeeded", succeeded_at__isnull=False, provider_refund_id__isnull=False)
                    | Q(status__in=["pending", "exception"], succeeded_at__isnull=True, provider_refund_id__isnull=True)
                ),
                name="refund_success_state_valid",
            ),
        ]


class RefundResolution(models.Model):
    refund = models.ForeignKey(Refund, on_delete=models.PROTECT, related_name="resolutions")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    reason = models.CharField(max_length=500)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-id",)


class SimulatedIntent(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        CAPTURED = "captured", "Captured"
        FAILED = "failed", "Failed"

    payment = models.OneToOneField(PaymentAttempt, on_delete=models.PROTECT, related_name="simulated_intent")
    status = models.CharField(max_length=8, choices=Status, default=Status.PENDING)
    updated_at = models.DateTimeField(auto_now=True)


class SimulatedRefundReceipt(models.Model):
    refund = models.OneToOneField(Refund, on_delete=models.PROTECT, related_name="simulated_receipt")
    provider_refund_id = models.CharField(max_length=100, unique=True)
    amount_paise = models.PositiveBigIntegerField()
    currency = models.CharField(max_length=3, default="INR")
    created_at = models.DateTimeField(auto_now_add=True)
