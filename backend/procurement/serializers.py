from decimal import Decimal

from rest_framework import serializers

from inventory.models import StockLot
from suppliers.models import SupplyOffer

from .models import AdjustmentRequest, OrderEvent, PurchaseOrder, Receipt


class ConfirmedTerms(serializers.Serializer):
    quantity = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))
    price_paise = serializers.IntegerField(min_value=1, max_value=2_147_483_647)


class Terms(ConfirmedTerms):
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True)


class Conversion(Terms):
    offer_id = serializers.IntegerField(min_value=1)


class EventSerializer(serializers.ModelSerializer):
    class Meta:
        model = OrderEvent
        fields = ("action", "actor_id", "reason", "before", "after", "created_at")


class LotSerializer(serializers.ModelSerializer):
    available = serializers.DecimalField(max_digits=12, decimal_places=3, read_only=True)

    class Meta:
        model = StockLot
        fields = ("id", "code", "on_hand", "held", "reserved", "available", "restricted_at")


class ReceiptSerializer(serializers.ModelSerializer):
    lot = LotSerializer(read_only=True)

    class Meta:
        model = Receipt
        fields = ("id", "accepted", "rejected", "quarantined", "rejected_reason",
                  "quarantine_reason", "actor_id", "created_at", "lot")


class DispositionQuantity(serializers.DecimalField):
    def __init__(self):
        super().__init__(max_digits=12, decimal_places=3, min_value=Decimal(0))


class ReceiptInput(serializers.Serializer):
    request_key = serializers.UUIDField()
    unit = serializers.ChoiceField(choices=SupplyOffer.Unit)
    accepted = DispositionQuantity()
    rejected = DispositionQuantity()
    quarantined = DispositionQuantity()
    rejected_reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    quarantine_reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")

    def validate(self, attrs):
        if not any(attrs[field] for field in ("accepted", "rejected", "quarantined")):
            raise serializers.ValidationError("Enter a positive total received quantity.")
        errors = {}
        if bool(attrs["rejected"]) != bool(attrs["rejected_reason"]):
            errors["rejected_reason"] = "Provide a reason only when rejected quantity is positive."
        if bool(attrs["quarantined"]) != bool(attrs["quarantine_reason"]):
            errors["quarantine_reason"] = "Provide a reason only when quarantined quantity is positive."
        if errors:
            raise serializers.ValidationError(errors)
        return attrs


class QuarantineInput(serializers.Serializer):
    request_key = serializers.UUIDField()
    action = serializers.ChoiceField(choices=["release", "reject"])
    quantity = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))
    reason = serializers.CharField(max_length=500)


class WarehouseOrderSerializer(serializers.ModelSerializer):
    remaining_quantity = serializers.DecimalField(max_digits=12, decimal_places=3, read_only=True)
    pickup = serializers.SerializerMethodField()

    class Meta:
        model = PurchaseOrder
        fields = ("id", "product", "unit", "harvest_start", "harvest_end", "status",
                  "quantity", "received_quantity", "remaining_quantity", "issued_at",
                  "pickup_at", "supplier_response", "ready_at", "crates", "pickup")

    def get_pickup(self, order):
        from logistics.views import pickup_summary

        return pickup_summary(order)


class AdjustmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = AdjustmentRequest
        fields = ("id", "quantity", "price_paise", "reason", "note", "status", "response", "created_at", "resolved_at")


class OrderSerializer(WarehouseOrderSerializer):
    supplier_username = serializers.CharField(source="supplier.user.username")
    history = EventSerializer(many=True, read_only=True)
    adjustments = AdjustmentSerializer(many=True, read_only=True)

    class Meta(WarehouseOrderSerializer.Meta):
        fields = (*WarehouseOrderSerializer.Meta.fields, "offer_id", "supplier_id", "supplier_username",
                  "original_quantity", "original_price_paise", "price_paise", "history",
                  "responded_at", "response_reason", "adjustments")


class WarehouseOrderDetail(WarehouseOrderSerializer):
    receipts = ReceiptSerializer(many=True, read_only=True)

    class Meta(WarehouseOrderSerializer.Meta):
        fields = (*WarehouseOrderSerializer.Meta.fields, "receipts")


class OrderDetail(OrderSerializer):
    receipts = ReceiptSerializer(many=True, read_only=True)

    class Meta(OrderSerializer.Meta):
        fields = (*OrderSerializer.Meta.fields, "receipts")
