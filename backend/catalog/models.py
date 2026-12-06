import json
from uuid import NAMESPACE_URL, uuid5

from django.conf import settings
from django.db import models

from suppliers.models import SupplyOffer


class Product(models.Model):
    name = models.CharField(max_length=120)
    description = models.CharField(max_length=600, blank=True)
    unit = models.CharField(max_length=5, choices=SupplyOffer.Unit)

    class Meta:
        ordering = ("pk",)


class SellablePack(models.Model):
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="packs")
    name = models.CharField(max_length=120)
    inventory_quantity = models.DecimalField(max_digits=12, decimal_places=3)
    price_paise = models.PositiveIntegerField()
    published = models.BooleanField(default=False)

    class Meta:
        ordering = ("pk",)
        constraints = [
            models.CheckConstraint(
                condition=models.Q(inventory_quantity__gt=0, price_paise__gt=0),
                name="sellable_pack_positive_terms",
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
