from decimal import Decimal

from rest_framework import serializers

from .models import Product, SellablePack


class ProductSerializer(serializers.ModelSerializer):
    distance_km = serializers.IntegerField(min_value=0, max_value=500, required=False, allow_null=True)

    class Meta:
        model = Product
        fields = ("id", "name", "description", "unit", "category", "organic", "grade", "origin",
                  "distance_km", "storage_tip", "image_url")

    def validate_image_url(self, value):
        value = value.strip()
        # Site images ("/landing/...") or HTTPS links only, so a product photo can never run script.
        if value and not (value.startswith("https://") or (value.startswith("/") and not value.startswith("//"))):
            raise serializers.ValidationError("Use an https:// link or a site path starting with /.")
        return value


class ProductUpdate(ProductSerializer):
    class Meta(ProductSerializer.Meta):
        # The base unit ties a product to its stock lots and pack sizes, so it stays fixed.
        read_only_fields = ("unit",)


class PackInput(serializers.ModelSerializer):
    product_id = serializers.PrimaryKeyRelatedField(queryset=Product.objects.all(), source="product")
    inventory_quantity = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))
    price_paise = serializers.IntegerField(min_value=1, max_value=2_147_483_647)
    mrp_paise = serializers.IntegerField(min_value=1, max_value=2_147_483_647, required=False, allow_null=True)

    class Meta:
        model = SellablePack
        fields = ("product_id", "name", "inventory_quantity", "price_paise", "mrp_paise", "published")

    def validate(self, attrs):
        price = attrs.get("price_paise", getattr(self.instance, "price_paise", None))
        mrp = attrs.get("mrp_paise", getattr(self.instance, "mrp_paise", None))
        if mrp is not None and price is not None and mrp < price:
            raise serializers.ValidationError({"mrp_paise": "MRP cannot be below the pack price."})
        return attrs


class PackUpdate(PackInput):
    class Meta(PackInput.Meta):
        fields = ("name", "inventory_quantity", "price_paise", "mrp_paise", "published")

    def update(self, instance, validated_data):
        for field, value in validated_data.items():
            setattr(instance, field, value)
        if validated_data:
            instance.save(update_fields=validated_data.keys())
        return instance


class LotMappingInput(serializers.Serializer):
    lot_id = serializers.IntegerField(min_value=1, max_value=9_223_372_036_854_775_807)
    product_id = serializers.PrimaryKeyRelatedField(queryset=Product.objects.all(), source="product")
