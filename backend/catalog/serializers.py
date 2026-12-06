from decimal import Decimal

from rest_framework import serializers

from .models import Product, SellablePack


class ProductSerializer(serializers.ModelSerializer):
    class Meta:
        model = Product
        fields = ("id", "name", "description", "unit")


class PackInput(serializers.ModelSerializer):
    product_id = serializers.PrimaryKeyRelatedField(queryset=Product.objects.all(), source="product")
    inventory_quantity = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))
    price_paise = serializers.IntegerField(min_value=1, max_value=2_147_483_647)

    class Meta:
        model = SellablePack
        fields = ("product_id", "name", "inventory_quantity", "price_paise", "published")


class PackUpdate(PackInput):
    class Meta(PackInput.Meta):
        fields = ("name", "inventory_quantity", "price_paise", "published")

    def update(self, instance, validated_data):
        for field, value in validated_data.items():
            setattr(instance, field, value)
        if validated_data:
            instance.save(update_fields=validated_data.keys())
        return instance


class LotMappingInput(serializers.Serializer):
    lot_id = serializers.IntegerField(min_value=1, max_value=9_223_372_036_854_775_807)
    product_id = serializers.PrimaryKeyRelatedField(queryset=Product.objects.all(), source="product")
