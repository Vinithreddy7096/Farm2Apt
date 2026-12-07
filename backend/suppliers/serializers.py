from decimal import Decimal

from rest_framework import serializers

from accounts.models import SupplierProfile

from .models import SupplyOffer


class SupplierProfileSerializer(serializers.ModelSerializer):
    class Meta:
        model = SupplierProfile
        fields = ("id", "status")


class StaffSupplierProfileSerializer(SupplierProfileSerializer):
    username = serializers.CharField(source="user.username")

    class Meta(SupplierProfileSerializer.Meta):
        fields = ("id", "status", "username")


class ReasonSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=500)


class ProfileFilters(serializers.Serializer):
    status = serializers.ChoiceField(choices=SupplierProfile.Status, required=False)


class OfferFields(serializers.ModelSerializer):
    quantity = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))
    expected_price_paise = serializers.IntegerField(min_value=1, max_value=2_147_483_647)

    class Meta:
        model = SupplyOffer
        fields = ("product", "unit", "quantity", "expected_price_paise", "harvest_start", "harvest_end")

    def validate(self, attrs):
        start = attrs.get("harvest_start", getattr(self.instance, "harvest_start", None))
        end = attrs.get("harvest_end", getattr(self.instance, "harvest_end", None))
        if start and end and end < start:
            raise serializers.ValidationError({"harvest_end": "Harvest end must be on or after harvest start."})
        return attrs


class OfferSubmission(OfferFields):
    submission_key = serializers.UUIDField(write_only=True)

    class Meta(OfferFields.Meta):
        fields = (*OfferFields.Meta.fields, "submission_key")


class OfferSerializer(OfferFields):
    class Meta(OfferFields.Meta):
        fields = (
            "id", *OfferFields.Meta.fields, "state", "created_at", "updated_at", "reviewed_at", "review_reason"
        )


class StaffOfferSerializer(OfferSerializer):
    supplier_id = serializers.IntegerField()
    supplier_username = serializers.CharField(source="supplier.user.username")
    reviewed_by_id = serializers.IntegerField(allow_null=True)

    class Meta(OfferSerializer.Meta):
        fields = (*OfferSerializer.Meta.fields, "supplier_id", "supplier_username", "reviewed_by_id")


class OfferFilters(serializers.Serializer):
    state = serializers.ChoiceField(choices=SupplyOffer.State, required=False)
    supplier_id = serializers.IntegerField(min_value=1, required=False)


class OfferReview(ReasonSerializer):
    state = serializers.ChoiceField(choices=[SupplyOffer.State.REVIEWED, SupplyOffer.State.DECLINED])
