from datetime import UTC

from rest_framework import serializers


class CartLine(serializers.Serializer):
    pack_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    quantity = serializers.IntegerField(min_value=1, max_value=1000)


class Cart(serializers.Serializer):
    apartment_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    window_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    items = CartLine(many=True, allow_empty=False, max_length=20)

    def validate_items(self, items):
        if len({item["pack_id"] for item in items}) != len(items):
            raise serializers.ValidationError("Combine quantities for each pack in a single line.")
        return sorted(items, key=lambda item: item["pack_id"])


class Placement(Cart):
    request_key = serializers.UUIDField()
    quote_version = serializers.RegexField(r"\A[0-9a-f]{64}\Z")


class Cancellation(serializers.Serializer):
    reason = serializers.CharField(max_length=500)


def timestamp(value):
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z") if value else None


def order_data(order):
    return {
        "id": order.pk,
        "status": order.status,
        "apartment_id": order.apartment_id,
        "apartment_name": order.apartment_name,
        "window_id": order.window_id,
        "starts_at": timestamp(order.starts_at),
        "ends_at": timestamp(order.ends_at),
        "created_at": timestamp(order.created_at),
        "cancelled_at": timestamp(order.cancelled_at),
        "subtotal_paise": order.subtotal_paise,
        "delivery_fee_paise": order.delivery_fee_paise,
        "total_paise": order.total_paise,
        "quote_version": order.quote_version,
        "items": [{
            "pack_id": line.pack_id,
            "quantity": line.quantity,
            "product_name": line.product_name,
            "name": line.name,
            "unit": line.unit,
            "inventory_quantity": format(line.inventory_quantity, ".3f"),
            "price_paise": line.price_paise,
            "price_version": str(line.price_version),
            "line_total_paise": line.line_total_paise,
        } for line in order.items.all()],
    }
