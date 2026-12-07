from datetime import UTC, datetime

from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import serializers

from accounts.models import Apartment

from .models import DeliveryWindow


class ApartmentSummary(serializers.ModelSerializer):
    class Meta:
        model = Apartment
        fields = ("id", "name")


class StaffApartment(ApartmentSummary):
    class Meta(ApartmentSummary.Meta):
        fields = (*ApartmentSummary.Meta.fields, "pilot_approved")
        read_only_fields = ("pilot_approved",)


class ApartmentEdit(StaffApartment):
    class Meta(StaffApartment.Meta):
        read_only_fields = ()


class WindowInstant(serializers.DateTimeField):
    def to_internal_value(self, value):
        try:
            instant = parse_datetime(value) if isinstance(value, str) else value
        except ValueError:
            instant = None
        if not isinstance(instant, datetime) or timezone.is_naive(instant):
            raise serializers.ValidationError("Include a valid date, time and UTC offset.")
        return super().to_internal_value(value)


class HandoffWindow(serializers.ModelSerializer):
    starts_at = WindowInstant(default_timezone=UTC)
    ends_at = WindowInstant(default_timezone=UTC)

    class Meta:
        model = DeliveryWindow
        fields = ("id", "starts_at", "ends_at")


class ResidentWindow(HandoffWindow):
    class Meta(HandoffWindow.Meta):
        fields = (*HandoffWindow.Meta.fields, "delivery_fee_paise")


class StaffWindow(ResidentWindow):
    class Meta(ResidentWindow.Meta):
        fields = (*ResidentWindow.Meta.fields, "active")

    def validate(self, attrs):
        starts_at = attrs.get("starts_at", getattr(self.instance, "starts_at", None))
        ends_at = attrs.get("ends_at", getattr(self.instance, "ends_at", None))
        if starts_at >= ends_at:
            raise serializers.ValidationError({"ends_at": "The end must be after the start."})
        if starts_at <= timezone.now() and (attrs.get("active") or "starts_at" in attrs or "ends_at" in attrs):
            raise serializers.ValidationError({"starts_at": "The start must be in the future."})
        return attrs

    def update(self, instance, validated_data):
        for field, value in validated_data.items():
            setattr(instance, field, value)
        if validated_data:
            instance.save(update_fields=validated_data.keys())
        return instance


class Enrollment(serializers.Serializer):
    username = serializers.CharField(max_length=150)
    active = serializers.BooleanField(default=True)


class EnrollmentSummary(serializers.Serializer):
    username = serializers.CharField(source="user.username")
    active = serializers.BooleanField()


class StaffApartmentDetail(StaffApartment):
    memberships = EnrollmentSummary(source="apartmentmembership_set", many=True)
    coordinators = EnrollmentSummary(source="coordinatorassignment_set", many=True)
    windows = StaffWindow(source="delivery_windows", many=True)

    class Meta(StaffApartment.Meta):
        fields = (*StaffApartment.Meta.fields, "memberships", "coordinators", "windows")


class CoordinatorApartment(ApartmentSummary):
    windows = HandoffWindow(source="handoff_windows", many=True)

    class Meta(ApartmentSummary.Meta):
        fields = (*ApartmentSummary.Meta.fields, "windows")
