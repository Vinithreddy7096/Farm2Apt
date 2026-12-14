from datetime import datetime, time, timedelta
from decimal import Decimal

from django.conf import settings
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from accounts.access import staff_roles
from farmers.models import Farm, FarmerApplication
from fulfillment.models import Fulfillment
from fulfillment.services import available_drivers
from fulfillment.views import IsCoordinator, IsDriver
from orders.serializers import timestamp
from suppliers.access import IsProcurement

from . import services
from .models import CommunityHandover, DeliveryIncident, DriverPhoto, DriverProfile, FarmPickup


class LogisticsStaff(BasePermission):
    def has_permission(self, request, view):
        return bool(staff_roles(request.user) & {"procurement", "warehouse"})


class ProfileInput(serializers.ModelSerializer):
    class Meta:
        model = DriverProfile
        fields = ("vehicle_number", "vehicle_type")

    def validate_vehicle_number(self, value):
        return " ".join(value.upper().split())


class ProofInput(serializers.Serializer):
    crates = serializers.IntegerField(min_value=1, max_value=999)
    net_weight_kg = serializers.DecimalField(max_digits=9, decimal_places=2, min_value=Decimal("0.01"))
    temperature_c = serializers.DecimalField(max_digits=4, decimal_places=1, min_value=-20, max_value=60,
                                             required=False, allow_null=True)
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


class LoadInput(serializers.Serializer):
    order_ids = serializers.ListField(child=serializers.IntegerField(min_value=1), min_length=1, max_length=200)


class CodeInput(serializers.Serializer):
    code = serializers.RegexField(r"^\d{4}$")


class DeliveryProofInput(serializers.Serializer):
    received_by_name = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")


class IncidentInput(serializers.Serializer):
    request_key = serializers.UUIDField()
    kind = serializers.ChoiceField(choices=DeliveryIncident.Kind)
    description = serializers.CharField(max_length=1000)
    delay_minutes = serializers.IntegerField(min_value=0, max_value=1440, required=False, allow_null=True)
    apartment_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    order_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)


class AssignInput(serializers.Serializer):
    driver_id = serializers.IntegerField(min_value=1)


class AcknowledgeInput(serializers.Serializer):
    response = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


def _farmer(supplier):
    application = FarmerApplication.objects.filter(supplier=supplier).first()
    farm = Farm.objects.filter(supplier=supplier, active=True).order_by("-is_primary", "pk").first()
    return {
        "name": (application and application.full_name) or supplier.user.get_full_name() or supplier.user.username,
        "mobile": application.mobile if application else "",
        "village": application.village if application else "",
        "farm": farm and {
            "name": farm.name, "village": farm.village or farm.region,
            "latitude": farm.latitude and str(farm.latitude), "longitude": farm.longitude and str(farm.longitude),
        },
    }


def pickup_data(pickup, *, farmer=True):
    order = pickup.order
    status = "at_hub" if pickup.hub_drop_off_at else "picked_up" if pickup.picked_up_at else "arrived" if pickup.arrived_at else "assigned"
    data = {
        "order_id": order.pk, "product": order.product, "unit": order.unit, "quantity": str(order.quantity),
        "grade": order.offer.grade, "expected_crates": order.crates, "pickup_at": timestamp(order.pickup_at),
        "ready_at": timestamp(order.ready_at), "supplier_response": order.supplier_response, "status": status,
        "arrived_at": timestamp(pickup.arrived_at), "picked_up_at": timestamp(pickup.picked_up_at),
        "hub_drop_off_at": timestamp(pickup.hub_drop_off_at), "lot_code": pickup.lot_code, "crates": pickup.crates,
        "net_weight_kg": pickup.net_weight_kg and str(pickup.net_weight_kg),
        "temperature_c": pickup.temperature_c and str(pickup.temperature_c), "notes": pickup.notes,
        "photos": [photo.pk for photo in pickup.photos.all()], "received_quantity": str(order.received_quantity),
    }
    if farmer:
        data["farmer"] = _farmer(order.supplier)
    return data


def handover_data(handover):
    if handover is None:
        return None
    now = timezone.now()
    return {
        "id": handover.pk, "arrived_at": timestamp(handover.arrived_at), "order_ids": handover.order_ids,
        "code_active": bool(handover.code_digest) and handover.code_expires_at > now,
        "locked_until": timestamp(handover.locked_until) if handover.locked_until and handover.locked_until > now else None,
        "confirmed_at": timestamp(handover.confirmed_at), "received_by_name": handover.received_by_name,
        "proof_at": timestamp(handover.proof_at), "photos": [photo.pk for photo in handover.photos.all() if photo.kind == "delivery"],
        "signature": next((photo.pk for photo in handover.photos.all() if photo.kind == "signature"), None),
    }


def communities_for(driver):
    fulfillments = services.dispatched_for(driver).select_related("order__apartment", "load_check").prefetch_related("order__items")
    handovers = {
        handover.apartment_id: handover
        for handover in CommunityHandover.objects.filter(driver=driver, service_date=services.today()).prefetch_related("photos")
    }
    groups = {}
    for fulfillment in fulfillments:
        order = fulfillment.order
        group = groups.setdefault(order.apartment_id, {
            "apartment_id": order.apartment_id, "name": order.apartment_name, "locality": order.apartment.locality,
            "city": order.apartment.city, "starts_at": timestamp(order.starts_at), "ends_at": timestamp(order.ends_at),
            "orders": [],
        })
        group["orders"].append({
            "order_id": order.pk, "handover": order.handover, "items": sum(line.quantity for line in order.items.all()),
            "loaded": hasattr(fulfillment, "load_check"), "drop_off_at": timestamp(fulfillment.drop_off_at),
        })
    # Stops already handed over today stay listed so the driver can finish proof of delivery.
    for apartment_id, handover in handovers.items():
        groups.setdefault(apartment_id, {
            "apartment_id": apartment_id, "name": handover.apartment.name, "locality": handover.apartment.locality,
            "city": handover.apartment.city, "starts_at": None, "ends_at": None, "orders": [],
        })
    result = []
    for apartment_id, group in groups.items():
        orders = group["orders"]
        group.update(bags=len(orders), loaded=sum(entry["loaded"] for entry in orders), handover=handover_data(handovers.get(apartment_id)))
        result.append(group)
    return sorted(result, key=lambda group: (group["handover"] is not None and group["handover"]["proof_at"] is not None,
                                             group["starts_at"] or "", group["name"]))


def _pickups(driver):
    return FarmPickup.objects.filter(driver=driver).select_related("order__offer", "order__supplier__user").prefetch_related("photos")


@never_cache
@api_view(["GET"])
@permission_classes([IsDriver])
def tasks(request):
    profile = DriverProfile.objects.filter(user=request.user).first()
    active = _pickups(request.user).filter(hub_drop_off_at__isnull=True).exclude(
        order__supplier_response="declined",
    ).order_by("order__pickup_at", "pk")
    return Response({
        "driver": {
            "name": request.user.get_full_name() or request.user.username,
            "vehicle_number": profile.vehicle_number if profile else "", "vehicle_type": profile.vehicle_type if profile else "",
        },
        "hub": settings.PROCUREMENT_HUB_NAME,
        "date": services.today(),
        "verified_collection": settings.VERIFIED_COLLECTION,
        "pickups": [pickup_data(pickup) for pickup in active],
        "communities": communities_for(request.user),
        "done_today": {
            "pickups": _pickups(request.user).filter(hub_drop_off_at__date=services.today()).count(),
            "handovers": CommunityHandover.objects.filter(driver=request.user, service_date=services.today(), proof_at__isnull=False).count(),
        },
    })


@never_cache
@api_view(["GET", "PATCH"])
@permission_classes([IsDriver])
def profile(request):
    current, _ = DriverProfile.objects.get_or_create(user=request.user)
    if request.method == "PATCH":
        data = ProfileInput(current, data=request.data, partial=True)
        data.is_valid(raise_exception=True)
        data.save()
    return Response(ProfileInput(current).data)


def _pickup_response(request, order_id):
    return Response(pickup_data(_pickups(request.user).get(order_id=order_id)))


@never_cache
@api_view(["POST"])
@permission_classes([IsDriver])
def arrive(request, order_id):
    services.arrive_at_farm(request.user, order_id)
    return _pickup_response(request, order_id)


@never_cache
@api_view(["POST"])
@permission_classes([IsDriver])
def pickup_proof(request, order_id):
    data = ProofInput(data=request.data)
    data.is_valid(raise_exception=True)
    services.record_pickup(request.user, order_id, **data.validated_data)
    return _pickup_response(request, order_id)


@never_cache
@api_view(["POST"])
@permission_classes([IsDriver])
def pickup_photo(request, order_id):
    pickup = get_object_or_404(FarmPickup, order_id=order_id, driver=request.user)
    services.attach_photo(request.user, "pickup", request.FILES.get("file"), pickup=pickup)
    return _pickup_response(request, order_id)


@never_cache
@api_view(["POST"])
@permission_classes([IsDriver])
def hub_drop(request, order_id):
    services.drop_at_hub(request.user, order_id)
    return _pickup_response(request, order_id)


@never_cache
@api_view(["POST"])
@permission_classes([IsDriver])
def load(request):
    data = LoadInput(data=request.data)
    data.is_valid(raise_exception=True)
    services.load_orders(request.user, data.validated_data["order_ids"])
    return Response({"communities": communities_for(request.user)})


def _community(request, apartment_id):
    match = next((group for group in communities_for(request.user) if group["apartment_id"] == apartment_id), None)
    return Response(match)


@never_cache
@api_view(["POST"])
@permission_classes([IsDriver])
def community_arrive(request, apartment_id):
    services.arrive_at_community(request.user, apartment_id)
    return _community(request, apartment_id)


@never_cache
@api_view(["POST"])
@permission_classes([IsDriver])
def community_handover(request, apartment_id):
    data = CodeInput(data=request.data)
    data.is_valid(raise_exception=True)
    _, problem = services.confirm_handover(request.user, apartment_id, data.validated_data["code"])
    if problem:
        return Response({"detail": problem}, status=409)
    return _community(request, apartment_id)


@never_cache
@api_view(["POST"])
@permission_classes([IsDriver])
def community_proof(request, apartment_id):
    data = DeliveryProofInput(data=request.data)
    data.is_valid(raise_exception=True)
    services.submit_proof(request.user, apartment_id, data.validated_data["received_by_name"],
                          request.FILES.get("photo"), request.FILES.get("signature"))
    return _community(request, apartment_id)


def incident_data(incident, *, staff=False):
    data = {
        "id": incident.pk, "kind": incident.kind, "delay_minutes": incident.delay_minutes,
        "apartment": incident.apartment and incident.apartment.name, "order_id": incident.pickup and incident.pickup.order_id,
        "description": incident.description, "status": incident.status, "response": incident.response,
        "created_at": timestamp(incident.created_at), "photos": [photo.pk for photo in incident.photos.all()],
    }
    if staff:
        data["driver"] = incident.driver.get_full_name() or incident.driver.username
    return data


@never_cache
@api_view(["GET", "POST"])
@permission_classes([IsDriver])
def incidents(request):
    if request.method == "POST":
        data = IncidentInput(data=request.data)
        data.is_valid(raise_exception=True)
        incident, created = services.report_incident(request.user, photos=request.FILES.getlist("photo"), **data.validated_data)
        return Response(incident_data(incident), status=201 if created else 200)
    rows = DeliveryIncident.objects.filter(driver=request.user).select_related("apartment", "pickup").prefetch_related("photos")[:50]
    return Response([incident_data(incident) for incident in rows])


@never_cache
@api_view(["GET"])
@permission_classes([IsDriver])
def history(request):
    driver = request.user
    week_start = services.today() - timedelta(days=services.today().weekday())
    entries = []
    for pickup in _pickups(driver).filter(picked_up_at__isnull=False):
        name = _farmer(pickup.order.supplier)["name"]
        entries.append({"kind": "pickup", "at": timestamp(pickup.picked_up_at), "title": f"Farmer pickup: {name}",
                        "detail": f"{pickup.order.product} · {pickup.crates} crates", "kg": str(pickup.net_weight_kg),
                        "status": "completed"})
        if pickup.hub_drop_off_at:
            entries.append({"kind": "hub", "at": timestamp(pickup.hub_drop_off_at), "title": "Hub drop-off",
                            "detail": pickup.lot_code, "kg": str(pickup.net_weight_kg), "status": "completed"})
    for handover in CommunityHandover.objects.filter(driver=driver, confirmed_at__isnull=False).select_related("apartment"):
        entries.append({"kind": "community", "at": timestamp(handover.confirmed_at), "title": f"Community drop: {handover.apartment.name}",
                        "detail": f"{len(handover.order_ids)} bags · received by {handover.received_by_name}", "kg": None,
                        "status": "delivered"})
    delivered = Fulfillment.objects.filter(driver=driver, handoff_at__isnull=False).select_related("order")
    for fulfillment in delivered:
        entries.append({"kind": "order", "at": timestamp(fulfillment.handoff_at),
                        "title": f"Order #{fulfillment.order_id}: {fulfillment.order.apartment_name}",
                        "detail": fulfillment.proof, "kg": None, "status": fulfillment.state})
    entries.sort(key=lambda entry: entry["at"], reverse=True)
    since = timestamp(timezone.make_aware(datetime.combine(week_start, time.min)))
    this_week = [entry for entry in entries if entry["at"] >= since]
    week_orders = [fulfillment for fulfillment in delivered if timezone.localdate(fulfillment.handoff_at) >= week_start
                   and fulfillment.state == Fulfillment.State.DELIVERED]
    on_time = sum(1 for fulfillment in week_orders if fulfillment.handoff_at <= fulfillment.order.ends_at)
    return Response({
        "week_start": week_start,
        "trips": sum(1 for entry in this_week if entry["kind"] in ("hub", "community")),
        "on_time_rate": round(on_time / len(week_orders) * 100, 1) if week_orders else None,
        "kg_hauled": str(sum((Decimal(entry["kg"]) for entry in this_week if entry["kind"] == "hub"), Decimal(0))),
        "entries": entries[:100],
    })


def photo_response(photo):
    response = HttpResponse(bytes(photo.data), content_type=photo.content_type)
    response["X-Content-Type-Options"] = "nosniff"
    response["Content-Security-Policy"] = "sandbox; default-src 'none'"
    return response


@never_cache
@api_view(["GET"])
def photo(request, pk):
    item = get_object_or_404(DriverPhoto, pk=pk)
    if item.uploaded_by_id != request.user.pk and not staff_roles(request.user) & {"procurement", "warehouse"}:
        raise PermissionDenied()
    return photo_response(item)


# Coordinators

@never_cache
@api_view(["GET"])
@permission_classes([IsCoordinator])
def coordinator_handovers(request):
    rows = services.coordinator_handovers(request.user).select_related("driver", "apartment").prefetch_related("photos")
    return Response([
        {**handover_data(handover), "apartment": handover.apartment.name,
         "driver": handover.driver.get_full_name() or handover.driver.username}
        for handover in rows
    ])


@never_cache
@api_view(["POST"])
@permission_classes([IsCoordinator])
def coordinator_code(request, pk):
    handover, code = services.issue_code(request.user, pk)
    return Response({"id": handover.pk, "code": code, "expires_at": timestamp(handover.code_expires_at)})


# Staff

@never_cache
@api_view(["GET"])
@permission_classes([IsProcurement])
def drivers(request):
    return Response([{"id": user.pk, "name": user.get_full_name() or user.username} for user in available_drivers()])


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
def assign(request, order_id):
    data = AssignInput(data=request.data)
    data.is_valid(raise_exception=True)
    pickup = services.assign_pickup(request.user, order_id, data.validated_data["driver_id"])
    return Response({"order_id": order_id, "driver_id": pickup.driver_id})


@never_cache
@api_view(["GET"])
@permission_classes([LogisticsStaff])
def staff_incidents(request):
    rows = DeliveryIncident.objects.select_related("driver", "apartment", "pickup").prefetch_related("photos")[:100]
    return Response([incident_data(incident, staff=True) for incident in rows])


@never_cache
@api_view(["POST"])
@permission_classes([LogisticsStaff])
def staff_acknowledge(request, pk):
    data = AcknowledgeInput(data=request.data)
    data.is_valid(raise_exception=True)
    incident = services.acknowledge_incident(request.user, pk, data.validated_data["response"])
    return Response(incident_data(incident, staff=True))


def pickup_summary(order):
    """Farm pickup facts for purchase-order views; None when no driver is assigned."""
    try:
        pickup = order.farm_pickup
    except FarmPickup.DoesNotExist:
        return None
    return {
        "driver": pickup.driver.get_full_name() or pickup.driver.username, "driver_id": pickup.driver_id,
        "arrived_at": pickup.arrived_at, "picked_up_at": pickup.picked_up_at, "lot_code": pickup.lot_code,
        "crates": pickup.crates, "net_weight_kg": pickup.net_weight_kg and str(pickup.net_weight_kg),
        "hub_drop_off_at": pickup.hub_drop_off_at,
    }

