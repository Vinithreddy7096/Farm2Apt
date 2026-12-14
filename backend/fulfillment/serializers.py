from rest_framework import serializers

from .models import Fulfillment


class PackedLine(serializers.Serializer):
    order_line_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    quantity = serializers.IntegerField(min_value=0, max_value=1000)


class PickPackInput(serializers.Serializer):
    items = PackedLine(many=True, allow_empty=False, max_length=20)

    def validate_items(self, items):
        if len(items) != len({line["order_line_id"] for line in items}):
            raise serializers.ValidationError("Enter each order line once.")
        return items


class AssignmentInput(serializers.Serializer):
    driver_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)


class HandoffInput(serializers.Serializer):
    outcome = serializers.ChoiceField(choices=[Fulfillment.State.DELIVERED, Fulfillment.State.FAILED])
    proof = serializers.CharField(max_length=500)
    # Optional during the pilot: the resident's pickup PIN, checked when given.
    pin = serializers.RegexField(r"^[0-9]{4}$", required=False, error_messages={"invalid": "Enter the 4-digit pickup PIN."})


class CollectionHandoffInput(serializers.Serializer):
    outcome = serializers.ChoiceField(choices=[Fulfillment.State.DELIVERED, Fulfillment.State.FAILED])
    proof = serializers.CharField(max_length=500, required=False)
    method = serializers.ChoiceField(choices=["pin", "qr"], required=False)
    credential = serializers.CharField(max_length=64, required=False, write_only=True)
    request_key = serializers.UUIDField(required=False)

    def validate(self, attrs):
        if attrs["outcome"] == Fulfillment.State.FAILED:
            if not attrs.get("proof"):
                raise serializers.ValidationError({"proof": "Enter the failure reason."})
            if "credential" in attrs or "method" in attrs:
                raise serializers.ValidationError("Failure reports do not accept collection codes.")
        return attrs


class ReturnInput(serializers.Serializer):
    order_line_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    returned_quantity = serializers.IntegerField(min_value=0, max_value=1000)
    restock_quantity = serializers.IntegerField(min_value=0, max_value=1000)
    reason = serializers.CharField(max_length=500)
