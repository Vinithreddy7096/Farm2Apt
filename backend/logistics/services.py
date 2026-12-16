import hashlib
import hmac
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import APIException, PermissionDenied

from notifications.inbox_service import publish_notice
from accounts.models import Apartment, CoordinatorAssignment
from farmers.uploads import read_upload
from fulfillment.models import Fulfillment
from fulfillment.services import available_drivers, confirm_drop_off
from orders.models import Order
from procurement.models import OrderEvent, PurchaseOrder

from .models import CommunityHandover, DeliveryIncident, DriverPhoto, FarmPickup, LoadCheck

CODE_LIFETIME = timedelta(minutes=30)
MAX_FAILURES = 5
LOCKOUT = timedelta(minutes=15)
PHOTO_LIMITS = {"pickup": 4, "delivery": 2, "signature": 1, "incident": 4}


class Conflict(APIException):
    status_code = 409
    default_code = "conflict"


def today():
    return timezone.localdate()


# Farm pickups

@transaction.atomic
def assign_pickup(actor, order_id, driver_id):
    order = get_object_or_404(PurchaseOrder.objects.select_for_update(), pk=order_id)
    if order.status != PurchaseOrder.Status.ISSUED or order.supplier_response == PurchaseOrder.SupplierResponse.DECLINED:
        raise Conflict("Only issued orders the farmer has not declined can be assigned for pickup.")
    if order.received_quantity > 0:
        raise Conflict("This order has already been received at the hub.")
    driver = get_object_or_404(available_drivers(), pk=driver_id)
    pickup = FarmPickup.objects.select_for_update().filter(order=order).first()
    if pickup is not None:
        if pickup.driver_id == driver.pk:
            return pickup
        if pickup.picked_up_at:
            raise Conflict("The produce is already on a driver's vehicle.")
        pickup.driver, pickup.assigned_by, pickup.assigned_at, pickup.arrived_at = driver, actor, timezone.now(), None
        pickup.save(update_fields=["driver", "assigned_by", "assigned_at", "arrived_at"])
    else:
        pickup = FarmPickup.objects.create(order=order, driver=driver, assigned_by=actor, assigned_at=timezone.now())
    event = OrderEvent.objects.create(order=order, actor=actor, action="driver_assigned", after={"driver_id": driver.pk})
    publish_notice("pickup_assigned", pickup, occurrence=f"order_event:{event.pk}")
    return pickup


def _own_pickup(driver, order_id):
    # The order row is locked first, like every other purchase-order write.
    get_object_or_404(FarmPickup, order_id=order_id, driver=driver)
    order = PurchaseOrder.objects.select_for_update().get(pk=order_id)
    return order, FarmPickup.objects.select_for_update().get(order=order, driver=driver)


@transaction.atomic
def arrive_at_farm(driver, order_id):
    order, pickup = _own_pickup(driver, order_id)
    if pickup.arrived_at is None:
        pickup.arrived_at = timezone.now()
        pickup.save(update_fields=["arrived_at"])
    return pickup


@transaction.atomic
def record_pickup(driver, order_id, crates, net_weight_kg, temperature_c=None, notes=""):
    order, pickup = _own_pickup(driver, order_id)
    values = (crates, net_weight_kg, temperature_c, notes.strip())
    if pickup.picked_up_at:
        if (pickup.crates, pickup.net_weight_kg, pickup.temperature_c, pickup.notes) != values:
            raise Conflict("Pickup proof was already submitted with different details.")
        return pickup
    if order.supplier_response != PurchaseOrder.SupplierResponse.ACCEPTED:
        raise Conflict("The farmer has not accepted this purchase order.")
    if order.received_quantity > 0:
        raise Conflict("This order has already been received at the hub.")
    now = timezone.now()
    pickup.arrived_at = pickup.arrived_at or now
    pickup.picked_up_at = now
    pickup.lot_code = f"PU-{order.pk:05d}"
    pickup.crates, pickup.net_weight_kg, pickup.temperature_c, pickup.notes = values
    pickup.save()
    OrderEvent.objects.create(order=order, actor=driver, action="picked_up",
                              after={"crates": crates, "net_weight_kg": str(net_weight_kg)})
    return pickup


@transaction.atomic
def drop_at_hub(driver, order_id):
    order, pickup = _own_pickup(driver, order_id)
    if pickup.hub_drop_off_at:
        return pickup
    if not pickup.picked_up_at:
        raise Conflict("Submit pickup proof before the hub drop-off.")
    pickup.hub_drop_off_at = timezone.now()
    pickup.save(update_fields=["hub_drop_off_at"])
    OrderEvent.objects.create(order=order, actor=driver, action="hub_drop_off")
    publish_notice("hub_dropoff", pickup)
    return pickup


# Outbound manifest and community handovers

def dispatched_for(driver):
    return Fulfillment.objects.filter(driver=driver, state=Fulfillment.State.DISPATCHED).select_related("order")


@transaction.atomic
def load_orders(driver, order_ids):
    fulfillments = list(dispatched_for(driver).filter(order_id__in=order_ids))
    if len(fulfillments) != len(set(order_ids)):
        raise Conflict("Some of these orders are not dispatched to you. Refresh the manifest.")
    for fulfillment in fulfillments:
        LoadCheck.objects.get_or_create(fulfillment=fulfillment, defaults={"driver": driver})
    return fulfillments


def _building(order):
    return order.handover in (Order.Handover.LOBBY, Order.Handover.SECURITY)


@transaction.atomic
def arrive_at_community(driver, apartment_id):
    orders = sorted(dispatched_for(driver).filter(order__apartment_id=apartment_id).values_list("order_id", flat=True))
    existing = CommunityHandover.objects.select_for_update().filter(
        driver=driver, apartment_id=apartment_id, service_date=today(),
    ).first()
    if existing is not None:
        if existing.confirmed_at is None and orders and existing.order_ids != orders:
            existing.order_ids = orders
            existing.save(update_fields=["order_ids"])
        return existing
    if not orders:
        raise Conflict("You have no dispatched orders for this apartment.")
    try:
        with transaction.atomic():
            return CommunityHandover.objects.create(
                driver=driver, apartment_id=apartment_id, service_date=today(), arrived_at=timezone.now(), order_ids=orders,
            )
    except IntegrityError:
        return CommunityHandover.objects.get(driver=driver, apartment_id=apartment_id, service_date=today())


def _digest(handover, code):
    return hmac.new(settings.SECRET_KEY.encode(), f"handover:{handover.pk}:{code}".encode(), hashlib.sha256).hexdigest()


def coordinator_handovers(user):
    apartments = CoordinatorAssignment.objects.filter(user=user, active=True, apartment__pilot_approved=True).values("apartment_id")
    return CommunityHandover.objects.filter(apartment_id__in=apartments, service_date=today())


@transaction.atomic
def issue_code(coordinator, handover_id):
    handover = get_object_or_404(coordinator_handovers(coordinator).select_for_update(), pk=handover_id)
    if handover.confirmed_at:
        raise Conflict("This delivery was already handed over.")
    code = f"{secrets.randbelow(10_000):04d}"
    handover.code_digest = _digest(handover, code)
    handover.code_issued_at = timezone.now()
    handover.code_expires_at = handover.code_issued_at + CODE_LIFETIME
    handover.code_issued_by = coordinator
    handover.save(update_fields=["code_digest", "code_issued_at", "code_expires_at", "code_issued_by"])
    return handover, code


def confirm_handover(driver, apartment_id, code):
    """Check the coordinator's code. Failed attempts are committed even though the request is refused."""
    with transaction.atomic():
        handover = get_object_or_404(
            CommunityHandover.objects.select_for_update(), driver=driver, apartment_id=apartment_id, service_date=today(),
        )
        if handover.confirmed_at:
            return handover, None
        now = timezone.now()
        if handover.locked_until and handover.locked_until > now:
            return handover, "Too many wrong codes. Try again after " + timezone.localtime(handover.locked_until).strftime("%H:%M") + "."
        if not handover.code_digest or handover.code_expires_at <= now:
            return handover, "Ask the coordinator to open Farm2Apartment and show a new handover code."
        if not hmac.compare_digest(handover.code_digest, _digest(handover, code)):
            handover.failures += 1
            if handover.failures >= MAX_FAILURES:
                handover.failures = 0
                handover.locked_until = now + LOCKOUT
            handover.save(update_fields=["failures", "locked_until"])
            return handover, "That code does not match. Check it with the coordinator."
        coordinator = handover.code_issued_by
        handover.confirmed_at = now
        handover.received_by = coordinator
        handover.received_by_name = coordinator.get_full_name() or coordinator.username
        handover.code_digest = ""
        handover.failures = 0
        handover.save()
        if settings.VERIFIED_COLLECTION:
            # Apartment drop-offs now wait with the coordinator for verified resident collection.
            for fulfillment in dispatched_for(driver).filter(order_id__in=handover.order_ids):
                if _building(fulfillment.order) and fulfillment.drop_off_at is None:
                    confirm_drop_off(fulfillment.order_id, driver)
        return handover, None


@transaction.atomic
def attach_photo(actor, kind, upload, *, pickup=None, handover=None, incident=None):
    subject = {"pickup": pickup, "handover": handover, "incident": incident}
    existing = DriverPhoto.objects.filter(kind=kind, **{key: value for key, value in subject.items() if value is not None})
    if kind == "signature":
        existing.delete()
    elif existing.count() >= PHOTO_LIMITS[kind]:
        raise Conflict(f"You can add up to {PHOTO_LIMITS[kind]} photos here.")
    _, content_type, data, digest = read_upload(upload, images_only=True)
    return DriverPhoto.objects.create(kind=kind, content_type=content_type, size=len(data), sha256=digest, data=data,
                                      uploaded_by=actor, **subject)


@transaction.atomic
def submit_proof(driver, apartment_id, received_by_name, photo, signature):
    handover = get_object_or_404(
        CommunityHandover.objects.select_for_update(), driver=driver, apartment_id=apartment_id, service_date=today(),
    )
    if not handover.confirmed_at:
        raise Conflict("Complete the coordinator handover first.")
    if photo is not None:
        attach_photo(driver, "delivery", photo, handover=handover)
    if signature is not None:
        attach_photo(driver, "signature", signature, handover=handover)
    if not handover.photos.filter(kind="delivery").exists() or not handover.photos.filter(kind="signature").exists():
        raise Conflict("Add a delivery photo and the recipient's signature.")
    handover.received_by_name = received_by_name.strip() or handover.received_by_name
    handover.proof_at = handover.proof_at or timezone.now()
    handover.save(update_fields=["received_by_name", "proof_at"])
    return handover


# Incidents

@transaction.atomic
def report_incident(driver, request_key, kind, description, delay_minutes=None, apartment_id=None, order_id=None, photos=()):
    existing = DeliveryIncident.objects.filter(driver=driver, request_key=request_key).first()
    if existing is not None:
        return existing, False
    apartment = pickup = None
    if apartment_id:
        if not Fulfillment.objects.filter(driver=driver, order__apartment_id=apartment_id).exists():
            raise PermissionDenied("You have no deliveries for that apartment.")
        apartment = Apartment.objects.get(pk=apartment_id)
    if order_id:
        pickup = get_object_or_404(FarmPickup, order_id=order_id, driver=driver)
    incident, created = DeliveryIncident.objects.get_or_create(
        driver=driver, request_key=request_key,
        defaults={"kind": kind, "description": description.strip(), "delay_minutes": delay_minutes,
                  "apartment": apartment, "pickup": pickup},
    )
    if not created:
        return incident, False
    for upload in photos:
        attach_photo(driver, "incident", upload, incident=incident)
    publish_notice("delivery_incident", incident)
    return incident, True


@transaction.atomic
def acknowledge_incident(actor, pk, response):
    incident = get_object_or_404(DeliveryIncident.objects.select_for_update(), pk=pk)
    if incident.status == DeliveryIncident.Status.ACKNOWLEDGED:
        return incident
    incident.status = DeliveryIncident.Status.ACKNOWLEDGED
    incident.acknowledged_by = actor
    incident.acknowledged_at = timezone.now()
    incident.response = response.strip()
    incident.save(update_fields=["status", "acknowledged_by", "acknowledged_at", "response"])
    return incident
