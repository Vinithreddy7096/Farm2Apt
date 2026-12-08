import json
from uuid import NAMESPACE_URL, uuid5

from django.conf import settings
from django.db import models

from suppliers.models import SupplyOffer


class Product(models.Model):
    class Category(models.TextChoices):
        VEGETABLES = "vegetables", "Vegetables"
        FRUITS = "fruits", "Fruits"
        LEAFY = "leafy", "Leafy Greens"
        ROOTS = "roots", "Root Vegetables"
        HERBS = "herbs", "Herbs & Greens"
        STAPLES = "staples", "Staples"

    class Grade(models.TextChoices):
        UNGRADED = "", "Not graded"
        A = "A", "Grade A"
        A_PLUS = "A+", "Grade A+"

    name = models.CharField(max_length=120)
    description = models.CharField(max_length=600, blank=True)
    unit = models.CharField(max_length=5, choices=SupplyOffer.Unit)
    # Shopfront details residents see on product cards and the product page.
    category = models.CharField(max_length=10, choices=Category, default=Category.VEGETABLES)
    organic = models.BooleanField(default=False)
    grade = models.CharField(max_length=2, choices=Grade, blank=True, default=Grade.UNGRADED)
    origin = models.CharField(max_length=80, blank=True, help_text="Farm cluster or district, such as Zaheerabad.")
    distance_km = models.PositiveSmallIntegerField(null=True, blank=True)
    storage_tip = models.CharField(max_length=300, blank=True)
    image_url = models.CharField(max_length=500, blank=True)

    class Meta:
        ordering = ("pk",)
        constraints = [
            models.CheckConstraint(
                condition=models.Q(distance_km__isnull=True) | models.Q(distance_km__lte=500),
                name="product_distance_reasonable",
            ),
        ]


class SellablePack(models.Model):
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="packs")
    name = models.CharField(max_length=120)
    inventory_quantity = models.DecimalField(max_digits=12, decimal_places=3)
    price_paise = models.PositiveIntegerField()
    # Printed retail price, shown struck through when it is above the pack price. Never charged.
    mrp_paise = models.PositiveIntegerField(null=True, blank=True)
    published = models.BooleanField(default=False)

    class Meta:
        ordering = ("pk",)
        constraints = [
            models.CheckConstraint(
                condition=models.Q(inventory_quantity__gt=0, price_paise__gt=0),
                name="sellable_pack_positive_terms",
            ),
            models.CheckConstraint(
                condition=models.Q(mrp_paise__isnull=True) | models.Q(mrp_paise__gte=models.F("price_paise")),
                name="sellable_pack_mrp_not_below_price",
            ),
        ]

    @property
    def price_version(self):
        terms = [
            self.pk, self.product_id, self.product.name, self.name, self.product.unit,
            format(self.inventory_quantity, ".3f"), self.price_paise, self.published,
        ]
        return uuid5(NAMESPACE_URL, "farm2apt:price:" + json.dumps(terms, ensure_ascii=False))


class LotProductMapping(models.Model):
    lot = models.OneToOneField("inventory.StockLot", on_delete=models.PROTECT, related_name="company_mapping")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="lot_mappings")
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    reviewed_at = models.DateTimeField(auto_now_add=True)
