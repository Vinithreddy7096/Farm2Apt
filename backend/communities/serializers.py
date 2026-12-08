import re
from datetime import UTC, datetime

from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import serializers

from accounts.models import Apartment

from .models import ApartmentRegistration, DeliveryWindow, JoinRequest


class ApartmentSummary(serializers.ModelSerializer):
    class Meta:
        model = Apartment
        fields = ("id", "name")


def indian_mobile(value):
    digits = "".join(value.split())
    if not re.fullmatch(r"[6-9][0-9]{9}", digits):
        raise serializers.ValidationError("Enter a 10-digit Indian mobile number.")
    return digits


class StaffApartment(ApartmentSummary):
    pin_code = serializers.RegexField(r"^([1-9][0-9]{5})?$", required=False, allow_blank=True,
                                      error_messages={"invalid": "Enter a valid 6-digit PIN code."})
    towers = serializers.ListField(child=serializers.CharField(max_length=60), required=False, max_length=50)

    class Meta(ApartmentSummary.Meta):
        fields = (*ApartmentSummary.Meta.fields, "pilot_approved", "launch_listed", "locality", "city", "pin_code", "towers",
                  "join_code")
        read_only_fields = ("pilot_approved", "join_code")

    def validate_towers(self, value):
        if len({tower.casefold() for tower in value}) != len(value):
            raise serializers.ValidationError("List each tower once.")
        return value


class ApartmentEdit(StaffApartment):
    class Meta(StaffApartment.Meta):
        # Codes are only ever issued by the server, through the regenerate action.
        read_only_fields = ("join_code",)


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
    launch_waitlist = serializers.SerializerMethodField()

    class Meta(StaffApartment.Meta):
        fields = (*StaffApartment.Meta.fields, "memberships", "coordinators", "windows", "launch_waitlist")

    def get_launch_waitlist(self, apartment):
        instant = serializers.DateTimeField()
        return [{"contact": entry.contact, "created_at": instant.to_representation(entry.created_at)}
                for entry in apartment.launch_waitlist.all()]


class CoordinatorApartment(ApartmentSummary):
    windows = HandoffWindow(source="handoff_windows", many=True)

    class Meta(ApartmentSummary.Meta):
        fields = (*ApartmentSummary.Meta.fields, "windows")


WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


class RegistrationInput(serializers.ModelSerializer):
    request_key = serializers.UUIDField()
    pin_code = serializers.RegexField(r"^[1-9][0-9]{5}$", error_messages={"invalid": "Enter a valid 6-digit PIN code."})
    total_flats = serializers.IntegerField(min_value=10, max_value=100000)
    mobile_number = serializers.CharField(max_length=20)
    delivery_days = serializers.ListField(child=serializers.ChoiceField(choices=WEEKDAYS), max_length=7)

    class Meta:
        model = ApartmentRegistration
        fields = ("request_key", "society_name", "city", "pin_code", "total_flats", "contact_name",
                  "mobile_number", "email", "delivery_days")

    def validate_mobile_number(self, value):
        return indian_mobile(value)

    def validate_delivery_days(self, value):
        if len(set(value)) != len(value) or len(value) < 2:
            raise serializers.ValidationError("Choose two or more different delivery days.")
        return sorted(value, key=WEEKDAYS.index)


class StaffRegistration(serializers.ModelSerializer):
    class Meta:
        model = ApartmentRegistration
        fields = ("id", "society_name", "city", "pin_code", "total_flats", "contact_name", "mobile_number",
                  "email", "delivery_days", "source", "status", "note", "handled_at", "created_at")


class RegistrationFollowUp(serializers.Serializer):
    status = serializers.ChoiceField(choices=ApartmentRegistration.Status.choices)
    note = serializers.CharField(max_length=500)


class DirectoryApartment(serializers.ModelSerializer):
    active_families = serializers.IntegerField()
    next_window = serializers.SerializerMethodField()

    class Meta:
        model = Apartment
        fields = ("id", "name", "locality", "city", "pin_code", "towers", "active_families", "next_window")

    def get_next_window(self, apartment):
        # Views prefetch the next bookable window as `upcoming_windows`.
        if not apartment.upcoming_windows:
            return None
        window = apartment.upcoming_windows[0]
        instant = serializers.DateTimeField()
        return {"starts_at": instant.to_representation(window.starts_at), "ends_at": instant.to_representation(window.ends_at)}


class JoinRequestInput(serializers.Serializer):
    apartment_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    tower = serializers.CharField(max_length=60)
    floor = serializers.CharField(max_length=20, required=False, allow_blank=True, default="")
    flat_number = serializers.CharField(max_length=20)
    residency = serializers.ChoiceField(choices=JoinRequest.Residency.choices, required=False, default="")
    resident_name = serializers.CharField(max_length=120)
    mobile_number = serializers.CharField(max_length=20)

    def validate_mobile_number(self, value):
        return indian_mobile(value)


class JoinRequestData(serializers.ModelSerializer):
    apartment_name = serializers.CharField(source="apartment.name", read_only=True)

    class Meta:
        model = JoinRequest
        fields = ("id", "apartment_id", "apartment_name", "tower", "floor", "flat_number", "residency", "resident_name",
                  "mobile_number", "status", "note", "created_at", "handled_at")


class StaffJoinRequest(JoinRequestData):
    username = serializers.CharField(source="user.username", read_only=True)

    class Meta(JoinRequestData.Meta):
        fields = (*JoinRequestData.Meta.fields, "username")


class JoinDecision(serializers.Serializer):
    decision = serializers.ChoiceField(choices=["approve", "decline"])
    note = serializers.CharField(max_length=500)


FLAT_BANDS = {"50-150": 50, "150-300": 150, "300-600": 300, "600+": 600}


def phone_or_email(value):
    """Return a normalized ("mobile_number" | "email", value) pair."""
    text = value.strip()
    if "@" in text:
        return "email", serializers.EmailField().run_validation(text.lower())
    digits = "".join(character for character in text if character.isdigit())
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    return "mobile_number", indian_mobile(digits)


class ServiceRequestInput(serializers.Serializer):
    """The short "request service for your apartment" form on the availability checker."""

    request_key = serializers.UUIDField()
    society_name = serializers.CharField(max_length=160)
    pin_code = serializers.RegexField(r"^[1-9][0-9]{5}$", error_messages={"invalid": "Enter a valid 6-digit PIN code."})
    city = serializers.ChoiceField(choices=ApartmentRegistration.City.choices)
    flats_band = serializers.ChoiceField(choices=list(FLAT_BANDS))
    contact_name = serializers.CharField(max_length=120)
    contact = serializers.CharField(max_length=254)

    def validate_contact(self, value):
        try:
            return phone_or_email(value)
        except serializers.ValidationError:
            raise serializers.ValidationError("Enter a 10-digit Indian mobile number or an email address.") from None


class WaitlistInput(serializers.Serializer):
    contact = serializers.CharField(max_length=254)

    def validate_contact(self, value):
        try:
            return phone_or_email(value)[1]
        except serializers.ValidationError:
            raise serializers.ValidationError("Enter a 10-digit Indian mobile number or an email address.") from None
