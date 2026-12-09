from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models


class Favorite(models.Model):
    """A product the resident wants to find again quickly in the shop."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="favorite_products")
    product = models.ForeignKey("catalog.Product", on_delete=models.CASCADE, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        constraints = [models.UniqueConstraint(fields=["user", "product"], name="favorite_once_per_product")]


class SavedBasket(models.Model):
    """A weekly basket the resident can put back in the cart in one step.

    Baskets never place orders on their own: every order still goes through quote and checkout,
    so prices, stock and the delivery window are confirmed each time.
    """

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="saved_baskets")
    apartment = models.ForeignKey("accounts.Apartment", on_delete=models.PROTECT, related_name="+")
    name = models.CharField(max_length=80)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-active", "-updated_at", "-pk"]


class SavedBasketItem(models.Model):
    basket = models.ForeignKey(SavedBasket, on_delete=models.CASCADE, related_name="items")
    pack = models.ForeignKey("catalog.SellablePack", on_delete=models.PROTECT, related_name="+")
    quantity = models.PositiveSmallIntegerField(validators=[MinValueValidator(1), MaxValueValidator(20)])

    class Meta:
        ordering = ["pk"]
        constraints = [
            models.UniqueConstraint(fields=["basket", "pack"], name="saved_basket_pack_once"),
            models.CheckConstraint(condition=models.Q(quantity__gte=1, quantity__lte=20), name="saved_basket_quantity_range"),
        ]


class SupportTicket(models.Model):
    """A resident's request for help, optionally about one of their own orders."""

    class Category(models.TextChoices):
        MISSING_ITEM = "missing_item", "Missing item"
        DAMAGED_ITEM = "damaged_item", "Damaged or poor quality item"
        REFUND = "refund", "Refund or payment"
        DELIVERY = "delivery", "Delivery or handover"
        CANCELLATION = "cancellation", "Cancel an order"
        OTHER = "other", "Something else"

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        IN_REVIEW = "in_review", "In review"
        RESOLVED = "resolved", "Resolved"

    resident = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="support_tickets")
    order = models.ForeignKey("orders.Order", on_delete=models.PROTECT, null=True, blank=True, related_name="resident_tickets")
    request_key = models.UUIDField()
    category = models.CharField(max_length=20, choices=Category)
    subject = models.CharField(max_length=120)
    description = models.CharField(max_length=1000)
    status = models.CharField(max_length=10, choices=Status, default=Status.OPEN)
    response = models.CharField(max_length=1000, blank=True)
    responded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        constraints = [
            models.UniqueConstraint(fields=["resident", "request_key"], name="support_ticket_request_once"),
            models.CheckConstraint(
                condition=models.Q(status="resolved", resolved_at__isnull=False) | (
                    ~models.Q(status="resolved") & models.Q(resolved_at__isnull=True)
                ),
                name="support_ticket_resolved_at_matches_status",
            ),
        ]
