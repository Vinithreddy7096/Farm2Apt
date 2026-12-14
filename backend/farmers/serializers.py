import math
from decimal import Decimal

from django.conf import settings
from rest_framework import serializers

from accounts.models import SupplierProfile

from .models import Farm, FarmerApplication, PayoutAccount, SupplierDocument, SupplierTicket


class ApplyInput(serializers.Serializer):
    supplier_type = serializers.ChoiceField(choices=FarmerApplication.SupplierType, default="individual")


class ApplicationFields(serializers.ModelSerializer):
    class Meta:
        model = FarmerApplication
        fields = (
            "supplier_type", "full_name", "mobile", "village", "district", "pin_code", "fpo_name",
            "language", "notify_new_orders", "notify_pickup", "notify_settlements", "notify_voice_calls",
        )

    def validate(self, attrs):
        for key in ("full_name", "village", "district", "fpo_name"):
            if key in attrs:
                attrs[key] = " ".join(attrs[key].split())
        return attrs


PREFERENCE_FIELDS = frozenset({"language", "notify_new_orders", "notify_pickup", "notify_settlements", "notify_voice_calls"})


class CropInput(serializers.Serializer):
    crop = serializers.CharField(max_length=60)
    acres = serializers.DecimalField(max_digits=7, decimal_places=2, min_value=Decimal("0.01"))


def hub_distance_km(latitude, longitude):
    hub = settings.PROCUREMENT_HUB_LOCATION
    if not hub or latitude is None or longitude is None:
        return None
    lat1, lng1, lat2, lng2 = map(math.radians, (float(latitude), float(longitude), *hub))
    a = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return round(6371 * 2 * math.asin(math.sqrt(a)), 1)


class FarmSerializer(serializers.ModelSerializer):
    area_acres = serializers.DecimalField(max_digits=7, decimal_places=2, min_value=Decimal("0.01"), max_value=Decimal("10000"))
    irrigation = serializers.ListField(child=serializers.ChoiceField(choices=Farm.IRRIGATION), max_length=4, required=False)
    crops = CropInput(many=True, required=False)
    latitude = serializers.DecimalField(max_digits=8, decimal_places=5, min_value=-90, max_value=90, required=False, allow_null=True)
    longitude = serializers.DecimalField(max_digits=8, decimal_places=5, min_value=-180, max_value=180, required=False, allow_null=True)
    hub_distance_km = serializers.SerializerMethodField()
    within_radius = serializers.SerializerMethodField()
    photos = serializers.SerializerMethodField()

    class Meta:
        model = Farm
        fields = (
            "id", "name", "area_acres", "farming_type", "irrigation", "soil_type", "village", "latitude", "longitude",
            "region", "crops", "season", "is_primary", "hub_distance_km", "within_radius", "photos",
        )
        read_only_fields = ("id", "is_primary")

    def get_hub_distance_km(self, farm):
        return hub_distance_km(farm.latitude, farm.longitude)

    def get_within_radius(self, farm):
        distance = hub_distance_km(farm.latitude, farm.longitude)
        return None if distance is None else distance <= settings.PROCUREMENT_RADIUS_KM

    def get_photos(self, farm):
        return [document.pk for document in farm.photos.all()]

    def validate(self, attrs):
        for key in ("name", "village", "region", "soil_type"):
            if key in attrs:
                attrs[key] = " ".join(attrs[key].split())
        if "irrigation" in attrs:
            attrs["irrigation"] = sorted(set(attrs["irrigation"]))
        latitude = attrs.get("latitude", getattr(self.instance, "latitude", None))
        longitude = attrs.get("longitude", getattr(self.instance, "longitude", None))
        if (latitude is None) != (longitude is None):
            raise serializers.ValidationError({"latitude": "Give both latitude and longitude, or neither."})
        if "crops" in attrs:
            names = [entry["crop"].strip() for entry in attrs["crops"]]
            if len(names) > 20 or len({name.casefold() for name in names}) != len(names) or not all(names):
                raise serializers.ValidationError({"crops": "List up to 20 different crops."})
            area = attrs.get("area_acres", getattr(self.instance, "area_acres", None))
            if area is not None and sum(entry["acres"] for entry in attrs["crops"]) > area:
                raise serializers.ValidationError({"crops": "Crop acreage cannot exceed the farm area."})
            attrs["crops"] = [{"crop": name, "acres": format(entry["acres"], ".2f")} for name, entry in zip(names, attrs["crops"])]
        return attrs


class DocumentSerializer(serializers.ModelSerializer):
    class Meta:
        model = SupplierDocument
        fields = ("id", "kind", "farm_id", "offer_id", "ticket_id", "name", "content_type", "size", "uploaded_at")


class DocumentInput(serializers.Serializer):
    kind = serializers.ChoiceField(choices=SupplierDocument.Kind)
    farm_id = serializers.IntegerField(min_value=1, required=False)
    offer_id = serializers.IntegerField(min_value=1, required=False)
    ticket_id = serializers.IntegerField(min_value=1, required=False)


class PayoutAccountSerializer(serializers.ModelSerializer):
    account_number = serializers.CharField(source="masked_number", read_only=True)

    class Meta:
        model = PayoutAccount
        fields = ("id", "holder_name", "bank_name", "account_number", "ifsc", "upi_id", "status", "review_reason",
                  "is_primary", "verified_at", "created_at")


class StaffPayoutAccountSerializer(PayoutAccountSerializer):
    account_number = serializers.CharField(read_only=True)
    supplier_id = serializers.IntegerField(read_only=True)
    supplier_username = serializers.CharField(source="supplier.user.username", read_only=True)

    class Meta(PayoutAccountSerializer.Meta):
        fields = (*PayoutAccountSerializer.Meta.fields, "supplier_id", "supplier_username")


class PayoutAccountInput(serializers.ModelSerializer):
    confirm_account_number = serializers.CharField(write_only=True)

    class Meta:
        model = PayoutAccount
        fields = ("holder_name", "bank_name", "account_number", "confirm_account_number", "ifsc", "upi_id")

    def validate(self, attrs):
        attrs["ifsc"] = attrs["ifsc"].upper()
        if attrs.pop("confirm_account_number") != attrs["account_number"]:
            raise serializers.ValidationError({"confirm_account_number": "Account numbers do not match."})
        attrs["holder_name"] = " ".join(attrs["holder_name"].split())
        attrs["bank_name"] = " ".join(attrs["bank_name"].split())
        return attrs

    def to_internal_value(self, data):
        if hasattr(data, "copy"):
            data = data.copy()
            if isinstance(data.get("ifsc"), str):
                data["ifsc"] = data["ifsc"].strip().upper()
            for key in ("account_number", "confirm_account_number"):
                if isinstance(data.get(key), str):
                    data[key] = data[key].replace(" ", "")
        return super().to_internal_value(data)


class PayoutAccountUpdate(serializers.Serializer):
    upi_id = serializers.CharField(max_length=96, allow_blank=True, required=False)
    is_primary = serializers.BooleanField(required=False)

    def validate_upi_id(self, value):
        value = value.strip()
        if value:
            PayoutAccount._meta.get_field("upi_id").run_validators(value)
        return value


class PayoutReview(serializers.Serializer):
    status = serializers.ChoiceField(choices=[PayoutAccount.Status.VERIFIED, PayoutAccount.Status.REJECTED])
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")

    def validate(self, attrs):
        if attrs["status"] == PayoutAccount.Status.REJECTED and not attrs["reason"].strip():
            raise serializers.ValidationError({"reason": "Explain why the account was rejected."})
        return attrs


class TicketInput(serializers.Serializer):
    request_key = serializers.UUIDField()
    category = serializers.ChoiceField(choices=SupplierTicket.Category)
    subject = serializers.CharField(max_length=120)
    reason = serializers.CharField(max_length=60, required=False, allow_blank=True, default="")
    body = serializers.CharField(max_length=1000)
    order_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)

    def validate(self, attrs):
        if attrs["category"] != SupplierTicket.Category.SUPPORT and not attrs.get("order_id"):
            raise serializers.ValidationError({"order_id": "Choose the purchase order this dispute is about."})
        return attrs


class MessageInput(serializers.Serializer):
    body = serializers.CharField(max_length=1000)


class StaffMessageInput(MessageInput):
    status = serializers.ChoiceField(choices=SupplierTicket.Status, required=False)


def ticket_data(ticket, *, staff=False):
    data = {
        "id": ticket.pk, "category": ticket.category, "subject": ticket.subject, "reason": ticket.reason,
        "status": ticket.status, "order_id": ticket.order_id, "created_at": ticket.created_at,
        "updated_at": ticket.updated_at, "resolved_at": ticket.resolved_at,
        "messages": [
            {"id": message.pk, "from_staff": message.from_staff, "body": message.body, "created_at": message.created_at}
            for message in ticket.messages.all()
        ],
        "attachments": [document.pk for document in ticket.attachments.all()],
    }
    if staff:
        data.update(supplier_id=ticket.supplier_id, supplier_username=ticket.supplier.user.username)
    return data


def application_data(profile, application):
    from .services import editable, missing_items

    return {
        "supplier_id": profile.pk,
        "status": profile.status,
        "editable": editable(profile, application),
        "submitted_at": application.submitted_at,
        "review_reason": application.review_reason,
        "missing": missing_items(profile, application),
        "hub": {
            "name": settings.PROCUREMENT_HUB_NAME,
            "configured": settings.PROCUREMENT_HUB_LOCATION is not None,
            "radius_km": settings.PROCUREMENT_RADIUS_KM,
        },
        **ApplicationFields(application).data,
    }


class StaffProfileFilters(serializers.Serializer):
    status = serializers.ChoiceField(choices=SupplierProfile.Status, required=False)
