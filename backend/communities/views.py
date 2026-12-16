import hashlib
import json
import re
from datetime import timedelta
from notifications.inbox_service import publish_notice
from zoneinfo import ZoneInfo

from django.db import connection, transaction
from django.db.models import Count, Prefetch, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from accounts.models import JOIN_CODE_ALPHABET, Apartment, ApartmentMembership, CoordinatorAssignment, User, new_join_code

from .access import IsApartmentOperator, assigned_apartments, bookable_windows, eligible_apartments
from .models import ApartmentRegistration, DeliveryWindow, JoinRequest, LaunchWaitlistEntry
from .serializers import (
    ApartmentEdit,
    ApartmentSummary,
    CoordinatorApartment,
    DirectoryApartment,
    Enrollment,
    EnrollmentSummary,
    JoinDecision,
    JoinRequestData,
    JoinRequestInput,
    RegistrationFollowUp,
    FLAT_BANDS,
    RegistrationInput,
    ServiceRequestInput,
    WaitlistInput,
    ResidentWindow,
    StaffApartment,
    StaffApartmentDetail,
    StaffJoinRequest,
    StaffRegistration,
    StaffWindow,
)


@never_cache
@api_view(["GET"])
def resident_communities(request):
    return Response({"communities": ApartmentSummary(eligible_apartments(request.user), many=True).data})


@never_cache
@api_view(["GET"])
def resident_windows(request, apartment_id):
    apartment = get_object_or_404(eligible_apartments(request.user), pk=apartment_id)
    return Response({"windows": ResidentWindow(bookable_windows(apartment.pk), many=True).data})


@never_cache
@api_view(["GET"])
def coordinator_communities(request):
    upcoming = DeliveryWindow.objects.filter(active=True, ends_at__gt=timezone.now())
    communities = assigned_apartments(request.user).prefetch_related(
        Prefetch("delivery_windows", queryset=upcoming, to_attr="handoff_windows")
    )
    return Response({"communities": CoordinatorApartment(communities, many=True).data})


@never_cache
@api_view(["GET", "POST"])
@permission_classes([IsApartmentOperator])
def staff_communities(request):
    if request.method == "GET":
        communities = Apartment.objects.order_by("name", "id")
        return Response({"communities": StaffApartment(communities, many=True).data})
    serializer = StaffApartment(data=request.data)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return Response(serializer.data, status=201)


def staff_community_details():
    return Apartment.objects.prefetch_related(
        Prefetch("apartmentmembership_set", queryset=ApartmentMembership.objects.select_related("user").order_by("user__username")),
        Prefetch("coordinatorassignment_set", queryset=CoordinatorAssignment.objects.select_related("user").order_by("user__username")),
        "delivery_windows",
        "launch_waitlist",
    )


@never_cache
@api_view(["GET", "PATCH"])
@permission_classes([IsApartmentOperator])
def staff_community(request, apartment_id):
    if request.method == "GET":
        apartment = get_object_or_404(staff_community_details(), pk=apartment_id)
        return Response(StaffApartmentDetail(apartment).data)
    with transaction.atomic():
        apartment = get_object_or_404(Apartment.objects.select_for_update(), pk=apartment_id)
        serializer = ApartmentEdit(apartment, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


@never_cache
@api_view(["POST"])
@permission_classes([IsApartmentOperator])
@transaction.atomic
def staff_membership(request, apartment_id, relationship):
    apartment = get_object_or_404(Apartment.objects.select_for_update(), pk=apartment_id)
    serializer = Enrollment(data=request.data)
    serializer.is_valid(raise_exception=True)
    username = serializer.validated_data["username"]
    active = serializer.validated_data["active"]
    users = User.objects.filter(is_active=True) if active else User.objects.all()
    user = users.filter(username=username).first()
    if user is None:
        raise ValidationError({"username": "Choose an existing account that can be enrolled."})
    record, _ = relationship.objects.update_or_create(apartment=apartment, user=user, defaults={"active": active})
    return Response(EnrollmentSummary(record).data)


@never_cache
@api_view(["POST"])
@permission_classes([IsApartmentOperator])
@transaction.atomic
def staff_window_create(request, apartment_id):
    apartment = get_object_or_404(Apartment.objects.select_for_update(), pk=apartment_id)
    serializer = StaffWindow(data=request.data)
    serializer.is_valid(raise_exception=True)
    serializer.save(apartment=apartment)
    return Response(serializer.data, status=201)


@never_cache
@api_view(["PATCH"])
@permission_classes([IsApartmentOperator])
@transaction.atomic
def staff_window_edit(request, apartment_id, window_id):
    apartment = get_object_or_404(Apartment.objects.select_for_update(), pk=apartment_id)
    window = get_object_or_404(DeliveryWindow.objects.select_for_update(), apartment=apartment, pk=window_id)
    serializer = StaffWindow(window, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return Response(serializer.data)


class RegistrationThrottle(SimpleRateThrottle):
    """Limits public registrations per client address."""

    scope = "apartment_registration"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


@never_cache
@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([RegistrationThrottle])
def apartment_registration(request):
    """Public sign-up for a society. Retries with the same request key return the first result."""
    data = RegistrationInput(data=request.data)
    data.is_valid(raise_exception=True)
    terms = {key: str(value) if key == "request_key" else value for key, value in data.validated_data.items()}
    fingerprint = hashlib.sha256(json.dumps(terms, sort_keys=True).encode()).hexdigest()
    with transaction.atomic():
        registration, created = ApartmentRegistration.objects.select_for_update().get_or_create(
            request_key=data.validated_data["request_key"],
            defaults={**data.validated_data, "request_fingerprint": fingerprint},
        )
    if not created and registration.request_fingerprint != fingerprint:
        return Response({"detail": "That request key belongs to a different registration."}, status=409)
    body = {"id": registration.pk, "society_name": registration.society_name, "status": registration.status}
    return Response(body, status=201 if created else 200)


@never_cache
@api_view(["GET"])
@permission_classes([IsApartmentOperator])
def staff_registrations(request):
    return Response({"registrations": StaffRegistration(ApartmentRegistration.objects.all()[:200], many=True).data})


@never_cache
@api_view(["PATCH"])
@permission_classes([IsApartmentOperator])
def staff_registration(request, registration_id):
    data = RegistrationFollowUp(data=request.data)
    data.is_valid(raise_exception=True)
    with transaction.atomic():
        registration = get_object_or_404(ApartmentRegistration.objects.select_for_update(), pk=registration_id)
        registration.status = data.validated_data["status"]
        registration.note = data.validated_data["note"]
        registration.handled_by = request.user
        registration.handled_at = timezone.now()
        registration.save(update_fields=["status", "note", "handled_by", "handled_at"])
    return Response(StaffRegistration(registration).data)


@never_cache
@api_view(["POST"])
@permission_classes([IsApartmentOperator])
@transaction.atomic
def approve_registration(request, registration_id):
    registration = get_object_or_404(ApartmentRegistration.objects.select_for_update(), pk=registration_id)
    if registration.status == ApartmentRegistration.Status.ONBOARDED:
        return Response(StaffRegistration(registration).data)
    if registration.status == ApartmentRegistration.Status.DECLINED:
        return Response({"detail": "Reopen this request before approving it."}, status=409)

    # Duplicate submissions lock different registration rows. Serialize hub lookup and creation by name.
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(upper(%s), 47982))", [registration.society_name],
        )
    matching_hubs = Apartment.objects.select_for_update().filter(
        Q(city__iexact=registration.city) | Q(city=""),
        Q(pin_code=registration.pin_code) | Q(pin_code=""),
        name__iexact=registration.society_name,
    ).order_by("pk")
    matches = list(matching_hubs[:2])
    if len(matches) > 1:
        return Response({"detail": "Multiple communities match this registration. Review them in Communities first."},
                        status=409)
    hub = matches[0] if matches else Apartment(name=registration.society_name)
    hub.city = hub.city or registration.city
    hub.pin_code = hub.pin_code or registration.pin_code
    hub.pilot_approved = True
    hub.save()

    registration.status = ApartmentRegistration.Status.ONBOARDED
    registration.note = registration.note or "Approved for the pilot."
    registration.handled_by = request.user
    registration.handled_at = timezone.now()
    registration.save(update_fields=["status", "note", "handled_by", "handled_at"])
    return Response(StaffRegistration(registration).data)


@never_cache
@api_view(["GET"])
@permission_classes([AllowAny])
def community_directory(request):
    """Public search of pilot-approved apartments for the Join Your Community page."""
    term = request.query_params.get("q", "").strip()[:80]
    apartments = Apartment.objects.filter(pilot_approved=True)
    if term:
        apartments = apartments.filter(
            Q(name__icontains=term) | Q(locality__icontains=term) | Q(city__icontains=term) | Q(pin_code__startswith=term)
        )
    upcoming = DeliveryWindow.objects.filter(active=True, starts_at__gt=timezone.now()).order_by("starts_at", "id")
    apartments = apartments.annotate(active_families=Count(
        "apartmentmembership", filter=Q(apartmentmembership__active=True, apartmentmembership__user__is_active=True),
    )).prefetch_related(Prefetch("delivery_windows", queryset=upcoming, to_attr="upcoming_windows")).order_by("name", "id")[:20]
    return Response({"apartments": DirectoryApartment(apartments, many=True).data})


class JoinCodeThrottle(RegistrationThrottle):
    """Codes are guessable only by brute force; this keeps that impractical."""

    scope = "join_code"


def _directory_apartments():
    upcoming = DeliveryWindow.objects.filter(active=True, starts_at__gt=timezone.now()).order_by("starts_at", "id")
    return Apartment.objects.filter(pilot_approved=True).annotate(active_families=Count(
        "apartmentmembership", filter=Q(apartmentmembership__active=True, apartmentmembership__user__is_active=True),
    )).prefetch_related(Prefetch("delivery_windows", queryset=upcoming, to_attr="upcoming_windows"))


@never_cache
@api_view(["GET"])
@permission_classes([AllowAny])
@throttle_classes([JoinCodeThrottle])
def join_code(request):
    """Public lookup behind the lobby QR poster and the invitation-code box."""
    code = "".join(character for character in request.query_params.get("code", "").upper() if character.isalnum())
    if len(code) != 8 or any(character not in JOIN_CODE_ALPHABET for character in code):
        raise ValidationError({"code": "Enter the 8-character code from your RWA or lobby poster."})
    apartment = _directory_apartments().filter(join_code=code).first()
    if apartment is None:
        return Response({"detail": "That code doesn't match a participating apartment."}, status=404)
    return Response({"apartment": DirectoryApartment(apartment).data})


@never_cache
@api_view(["POST"])
@permission_classes([IsApartmentOperator])
@transaction.atomic
def staff_join_code(request, apartment_id):
    """Issues a new code. The old code and any printed posters stop working."""
    apartment = get_object_or_404(Apartment.objects.select_for_update(), pk=apartment_id)
    code = new_join_code()
    while Apartment.objects.filter(join_code=code).exists():
        code = new_join_code()
    apartment.join_code = code
    apartment.save(update_fields=["join_code"])
    return Response({"join_code": code})


@never_cache
@api_view(["GET", "POST"])
def join_requests(request):
    if request.method == "GET":
        own = JoinRequest.objects.filter(user=request.user).select_related("apartment")
        return Response({"requests": JoinRequestData(own, many=True).data})
    data = JoinRequestInput(data=request.data)
    data.is_valid(raise_exception=True)
    details = data.validated_data
    apartment = get_object_or_404(Apartment.objects.filter(pilot_approved=True), pk=details.pop("apartment_id"))
    if apartment.towers and details["tower"] not in apartment.towers:
        raise ValidationError({"tower": "Choose a tower listed for this apartment."})
    if ApartmentMembership.objects.filter(user=request.user, apartment=apartment, active=True).exists():
        return Response({"detail": "You already belong to this apartment community."}, status=409)
    with transaction.atomic():
        # The account row serializes a resident's retries before their first request exists.
        User.objects.select_for_update().get(pk=request.user.pk)
        pending = JoinRequest.objects.select_for_update().filter(
            user=request.user, apartment=apartment, status=JoinRequest.Status.PENDING,
        ).first()
        if pending:
            for field, value in details.items():
                setattr(pending, field, value)
            pending.save(update_fields=[*details, "updated_at"])
            return Response(JoinRequestData(pending).data)
        created = JoinRequest.objects.create(user=request.user, apartment=apartment, **details)
        publish_notice("join_request_received", created)
    return Response(JoinRequestData(created).data, status=201)


@never_cache
@api_view(["GET"])
@permission_classes([IsApartmentOperator])
def staff_join_requests(request):
    status = request.query_params.get("status", JoinRequest.Status.PENDING)
    queryset = JoinRequest.objects.select_related("apartment", "user")
    if status != "all":
        queryset = queryset.filter(status=status)
    return Response({"requests": StaffJoinRequest(queryset[:200], many=True).data})


@never_cache
@api_view(["POST"])
@permission_classes([IsApartmentOperator])
@transaction.atomic
def staff_join_decision(request, request_id):
    data = JoinDecision(data=request.data)
    data.is_valid(raise_exception=True)
    pointer = get_object_or_404(JoinRequest.objects.only("apartment_id"), pk=request_id)
    # Lock the apartment first, matching other membership writers.
    Apartment.objects.select_for_update().get(pk=pointer.apartment_id)
    join = JoinRequest.objects.select_for_update().select_related("apartment", "user").get(pk=request_id)
    outcome = JoinRequest.Status.APPROVED if data.validated_data["decision"] == "approve" else JoinRequest.Status.DECLINED
    if join.status != JoinRequest.Status.PENDING:
        if join.status == outcome:
            return Response(StaffJoinRequest(join).data)
        return Response({"detail": "This request already has a different decision."}, status=409)
    if outcome == JoinRequest.Status.APPROVED:
        ApartmentMembership.objects.update_or_create(user=join.user, apartment=join.apartment, defaults={"active": True})
    join.status = outcome
    join.note = data.validated_data["note"]
    join.handled_by = request.user
    join.handled_at = timezone.now()
    join.save(update_fields=["status", "note", "handled_by", "handled_at", "updated_at"])
    return Response(StaffJoinRequest(join).data)


WAITLIST_TARGET = 25
INDIA = ZoneInfo("Asia/Kolkata")
WEEKDAY_CODES = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def area_filter(term):
    """A PIN matches its postal district (first three digits); other text matches names and places."""
    pin = re.search(r"(?<![0-9])([1-9][0-9]{5})(?![0-9])", term)
    if pin:
        return Q(pin_code__startswith=pin.group(1)[:3]), pin.group(1)
    text = term.strip(" ,")
    if not text:
        return Q(), ""
    return Q(name__icontains=text) | Q(locality__icontains=text) | Q(city__icontains=text) | Q(pin_code__startswith=text), ""


def nearest_first(apartments, pin):
    return sorted(apartments, key=lambda apartment: (apartment.pin_code != pin, apartment.name.casefold(), apartment.pk))


@never_cache
@api_view(["GET"])
@permission_classes([AllowAny])
def community_availability(request):
    """Public availability checker: live apartments plus those launching soon near a PIN or place."""
    match, pin = area_filter(request.query_params.get("q", "")[:80])
    now = timezone.now()
    upcoming = DeliveryWindow.objects.filter(active=True, starts_at__gt=now, starts_at__lte=now + timedelta(days=14))
    live = Apartment.objects.filter(match, pilot_approved=True).annotate(active_families=Count(
        "apartmentmembership", filter=Q(apartmentmembership__active=True, apartmentmembership__user__is_active=True),
    )).prefetch_related(Prefetch("delivery_windows", queryset=upcoming.order_by("starts_at", "id"), to_attr="upcoming_windows"))
    launching = Apartment.objects.filter(match, pilot_approved=False, launch_listed=True).annotate(
        waitlist_count=Count("launch_waitlist"),
    )
    active = []
    for apartment in nearest_first(live.order_by("name", "id")[:40], pin)[:20]:
        days = {window.starts_at.astimezone(INDIA).weekday() for window in apartment.upcoming_windows}
        active.append({**DirectoryApartment(apartment).data, "delivery_days": [WEEKDAY_CODES[day] for day in sorted(days)]})
    soon = [{
        "id": apartment.pk, "name": apartment.name, "locality": apartment.locality, "city": apartment.city,
        "pin_code": apartment.pin_code, "waitlist_count": apartment.waitlist_count, "waitlist_target": WAITLIST_TARGET,
    } for apartment in nearest_first(launching.order_by("name", "id")[:40], pin)[:20]]
    return Response({"active": active, "upcoming": soon})


class PublicFormThrottle(RegistrationThrottle):
    scope = "launch_waitlist"


@never_cache
@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([PublicFormThrottle])
def launch_waitlist(request, apartment_id):
    """Adds a phone number or email to a launching-soon apartment's waitlist. Repeats are harmless."""
    data = WaitlistInput(data=request.data)
    data.is_valid(raise_exception=True)
    apartment = get_object_or_404(Apartment.objects.filter(pilot_approved=False, launch_listed=True), pk=apartment_id)
    _, created = LaunchWaitlistEntry.objects.get_or_create(apartment=apartment, contact=data.validated_data["contact"])
    count = LaunchWaitlistEntry.objects.filter(apartment=apartment).count()
    return Response({"waitlist_count": count, "waitlist_target": WAITLIST_TARGET}, status=201 if created else 200)


@never_cache
@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([RegistrationThrottle])
def service_request(request):
    """The availability checker's short onboarding request, filed with the full registrations."""
    data = ServiceRequestInput(data=request.data)
    data.is_valid(raise_exception=True)
    details = dict(data.validated_data)
    kind, contact = details.pop("contact")
    terms = {**details, "request_key": str(details["request_key"]), "contact": contact}
    fingerprint = hashlib.sha256(json.dumps(terms, sort_keys=True).encode()).hexdigest()
    with transaction.atomic():
        registration, created = ApartmentRegistration.objects.select_for_update().get_or_create(
            request_key=details["request_key"],
            defaults={
                "request_fingerprint": fingerprint, "society_name": details["society_name"].strip(),
                "city": details["city"], "pin_code": details["pin_code"], "total_flats": FLAT_BANDS[details["flats_band"]],
                "contact_name": details["contact_name"].strip(), kind: contact,
                "source": ApartmentRegistration.Source.AVAILABILITY,
            },
        )
    if not created and registration.request_fingerprint != fingerprint:
        return Response({"detail": "That request key belongs to a different request."}, status=409)
    body = {"id": registration.pk, "society_name": registration.society_name, "status": registration.status}
    return Response(body, status=201 if created else 200)
