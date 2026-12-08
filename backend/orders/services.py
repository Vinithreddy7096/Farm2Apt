import hashlib
import json
from collections import defaultdict
from uuid import UUID, uuid5

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import APIException, PermissionDenied

from accounts.models import Apartment, ApartmentMembership, User
from campaigns.models import Campaign
from campaigns.serializers import campaign_terms
from catalog.services import checkout_packs, complete_packs, product_lots
from communities.models import DeliveryWindow
from inventory.services import InventoryConflict, release_reservation, reserve_stock

from .models import Order, OrderLine
from .serializers import timestamp


RESERVATION_NAMESPACE = UUID("74b18dc4-a1e7-4afe-a739-6785fed74c52")


class CheckoutConflict(Exception):
    def __init__(self, code, detail, *, quote=None):
        super().__init__(detail)
        self.data = {"code": code, "detail": detail}
        if quote is not None:
            self.data["quote"] = quote


class CheckoutPaused(APIException):
    status_code = 503
    default_detail = "Checkout is paused. Existing orders are still available."
    default_code = "checkout_paused"


def _require_checkout():
    if settings.CHECKOUT_PAUSED:
        raise CheckoutPaused()
    if not settings.STAGED_CHECKOUT_ENABLED:
        raise PermissionDenied("Staged checkout is unavailable.")


def _window_unavailable():
    return CheckoutConflict("window_unavailable", "That collection window is unavailable. Choose another.")


def _out_of_stock():
    return CheckoutConflict("stock_unavailable", "A pack is unavailable in that quantity. Update your cart.")


def _digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _apartment_and_window(resident, apartment_id, window_id, *, lock):
    apartments = Apartment.objects.filter(pk=apartment_id)
    memberships = ApartmentMembership.objects.filter(apartment_id=apartment_id, user=resident)
    if lock:
        apartments = apartments.select_for_update(no_key=True)
        memberships = memberships.select_for_update(no_key=True)
    apartment = apartments.first()
    if not apartment or not apartment.pilot_approved:
        raise PermissionDenied("Checkout requires an approved apartment membership.")
    membership = memberships.first()
    if not membership or not membership.active:
        raise PermissionDenied("Checkout requires an approved apartment membership.")

    windows = DeliveryWindow.objects.filter(pk=window_id, apartment=apartment)
    if lock:
        windows = windows.select_for_update(no_key=True)
    window = windows.first()
    if not window or not window.active or window.starts_at <= timezone.now():
        raise _window_unavailable()
    return apartment, window


def _lines_and_allocation(items, *, lock):
    packs = checkout_packs([item["pack_id"] for item in items], lock=lock)
    if len(packs) != len(items):
        raise _out_of_stock()
    lots = product_lots({pack.product_id for pack in packs.values()}, lock=lock)
    pending = defaultdict(int)
    # Allocate large lines first, using the smallest sufficient lot and breaking ties by ID.
    quantities = {item["pack_id"]: item["quantity"] for item in items}
    ordered_packs = sorted(packs.values(), key=lambda pack: (-pack.inventory_quantity * quantities[pack.pk], pack.pk))
    planned = {}
    for pack in ordered_packs:
        quantity = quantities[pack.pk]
        required = pack.inventory_quantity * quantity
        lot = min((
            candidate for candidate in lots.get(pack.product_id, [])
            if complete_packs(pack, candidate) >= quantity and candidate.available - pending[candidate.pk] >= required
        ), key=lambda candidate: (candidate.available - pending[candidate.pk], candidate.pk), default=None)
        if not lot:
            raise _out_of_stock()
        pending[lot.pk] += required
        planned[pack.pk] = (lot.pk, required)
    return [{
        "pack_id": pack.pk,
        "quantity": quantities[pack.pk],
        "product_name": pack.product.name,
        "name": pack.name,
        "unit": pack.product.unit,
        "inventory_quantity": format(pack.inventory_quantity, ".3f"),
        "price_paise": pack.price_paise,
        "price_version": str(pack.price_version),
        "line_total_paise": pack.price_paise * quantities[pack.pk],
    } for pack in (packs[item["pack_id"]] for item in items)], planned


def _campaign_for_checkout(resident, campaign_id, apartment_id, window_id, *, lock):
    if campaign_id is None:
        return None
    if not settings.PAYMENT_SIMULATION_ENABLED:
        raise PermissionDenied("Campaign checkout is disabled.")
    if not ApartmentMembership.objects.filter(
        user=resident, apartment_id=apartment_id, active=True, apartment__pilot_approved=True,
    ).exists():
        raise PermissionDenied("Checkout requires an approved apartment membership.")
    campaigns = Campaign.objects.all()
    if lock:
        campaigns = campaigns.select_for_update()
    campaign = get_object_or_404(campaigns, pk=campaign_id)
    if (campaign.apartment_id, campaign.window_id) != (apartment_id, window_id):
        raise PermissionDenied("The campaign does not belong to this apartment and window.")
    if campaign.state != Campaign.State.OPEN or campaign.cutoff_at <= timezone.now():
        raise CheckoutConflict("campaign_unavailable", "This campaign has closed.")
    if campaign.orders.filter(status=Order.Status.STAGED).count() >= campaign.capacity_orders:
        raise CheckoutConflict("campaign_full", "This campaign has reached its order capacity.")
    return campaign


def _quote(resident, apartment_id, window_id, items, *, lock, campaign_id=None):
    campaign = _campaign_for_checkout(resident, campaign_id, apartment_id, window_id, lock=lock)
    apartment, window = _apartment_and_window(resident, apartment_id, window_id, lock=lock)
    if campaign is None:
        # Cancelled or missed campaigns hand the window back to regular checkout.
        states = set(Campaign.objects.filter(
            window=window, state__in=[Campaign.State.OPEN, Campaign.State.QUALIFIED],
        ).values_list("state", flat=True))
        if Campaign.State.OPEN in states:
            raise CheckoutConflict("campaign_required", "Choose the campaign for this collection window.")
        if states:
            raise CheckoutConflict("campaign_unavailable", "The group order for this collection window has closed.")
    lines, allocation = _lines_and_allocation(items, lock=lock)
    if window.starts_at <= timezone.now():
        raise _window_unavailable()
    if campaign and campaign.cutoff_at <= timezone.now():
        raise CheckoutConflict("campaign_unavailable", "This campaign has closed.")
    subtotal = sum(line["line_total_paise"] for line in lines)
    data = {
        "apartment_id": apartment.pk,
        "apartment_name": apartment.name,
        "window_id": window.pk,
        "starts_at": timestamp(window.starts_at),
        "ends_at": timestamp(window.ends_at),
        "items": lines,
        "subtotal_paise": subtotal,
        "delivery_fee_paise": window.delivery_fee_paise,
        "total_paise": subtotal + window.delivery_fee_paise,
    }
    if campaign:
        data.update(campaign_id=campaign.pk, campaign=campaign_terms(campaign))
    data["quote_version"] = _digest(data)
    return data, allocation, window


def quote_checkout(resident, apartment_id, window_id, items, campaign_id=None):
    _require_checkout()
    data, _, _ = _quote(resident, apartment_id, window_id, items, lock=False, campaign_id=campaign_id)
    return data


@transaction.atomic
def place_order(resident, apartment_id, window_id, items, request_key, quote_version, campaign_id=None,
                handover=Order.Handover.DOORSTEP, handover_note="", if_unavailable=Order.IfUnavailable.REFUND):
    terms = {
        "apartment_id": apartment_id, "window_id": window_id, "items": items, "quote_version": quote_version,
    }
    if campaign_id is not None:
        terms["campaign_id"] = campaign_id
    preferences = {"handover": handover, "handover_note": handover_note, "if_unavailable": if_unavailable}
    # Default preferences leave the fingerprint as it was, so retries from older app versions still match.
    if preferences != {"handover": Order.Handover.DOORSTEP, "handover_note": "", "if_unavailable": Order.IfUnavailable.REFUND}:
        terms["preferences"] = preferences
    fingerprint = _digest(terms)
    # This row serializes a resident's retries even before their first order exists.
    locked_resident = User.objects.select_for_update(no_key=True).get(pk=resident.pk)
    if not locked_resident.is_active:
        raise PermissionDenied()
    existing = Order.objects.filter(resident=locked_resident, request_key=request_key).prefetch_related("items").first()
    if existing:
        if existing.request_fingerprint != fingerprint:
            raise CheckoutConflict("request_key_conflict", "That request key belongs to a different checkout.")
        return existing, False

    _require_checkout()
    quote, allocation, window = _quote(locked_resident, apartment_id, window_id, items, lock=True, campaign_id=campaign_id)
    if quote["quote_version"] != quote_version:
        raise CheckoutConflict("quote_changed", "Your checkout terms changed. Review the updated quote.", quote=quote)
    order = Order.objects.create(
        resident=locked_resident, apartment_id=apartment_id, apartment_name=quote["apartment_name"], window=window,
        campaign_id=campaign_id,
        starts_at=window.starts_at, ends_at=window.ends_at, request_key=request_key, request_fingerprint=fingerprint,
        quote_version=quote_version, subtotal_paise=quote["subtotal_paise"], delivery_fee_paise=quote["delivery_fee_paise"],
        total_paise=quote["total_paise"], **preferences,
    )
    for line in quote["items"]:
        pack_id = line["pack_id"]
        lot_id, required = allocation[pack_id]
        operation_key = uuid5(RESERVATION_NAMESPACE, f"{resident.pk}:{request_key}:{pack_id}")
        try:
            reservation = reserve_stock(lot_id, required, operation_key, actor=resident)
        except InventoryConflict as exc:
            raise _out_of_stock() from exc
        OrderLine.objects.create(order=order, reservation=reservation, **line)
    return order, True


@transaction.atomic
def cancel_order(order_id, actor, reason):
    source = get_object_or_404(Order.objects.only("campaign_id"), pk=order_id)
    if source.campaign_id:
        Campaign.objects.select_for_update().get(pk=source.campaign_id)
    order = get_object_or_404(Order.objects.select_for_update(), pk=order_id)
    if order.status == Order.Status.CANCELLED:
        return order
    if order.campaign_id:
        from fulfillment.models import Fulfillment
        from payments.models import PaymentAttempt
        from payments.services import PaymentConflict, enqueue_refund

        shipment = getattr(order, "fulfillment", None)
        if shipment and shipment.state in (Fulfillment.State.DISPATCHED, Fulfillment.State.DELIVERED, Fulfillment.State.FAILED):
            raise CheckoutConflict("already_dispatched", "Use the fulfillment handoff process for a dispatched order.")

        capture = PaymentAttempt.objects.select_for_update().filter(order=order, status="captured").first()
        # Refund only the captured balance that no earlier refund intent already covers.
        outstanding = capture.amount_paise - sum(capture.refunds.values_list("amount_paise", flat=True)) if capture else 0
        if outstanding > 0:
            try:
                enqueue_refund(order, "order-cancelled", outstanding, reason)
            except PaymentConflict as exc:
                raise CheckoutConflict("refund_conflict", str(exc)) from exc
    # Concurrent cancellations use the same lot ordering as checkout.
    lines = order.items.select_related("reservation").order_by("reservation__lot_id", "reservation_id")
    try:
        for line in lines:
            release_reservation(line.reservation_id, actor=actor)
    except InventoryConflict as exc:
        raise CheckoutConflict("reservation_conflict", "This order has stock that can no longer be released.") from exc
    order.status = Order.Status.CANCELLED
    order.cancelled_at = timezone.now()
    order.cancelled_by = actor
    order.cancellation_reason = reason
    order.save(update_fields=["status", "cancelled_at", "cancelled_by", "cancellation_reason"])
    return order


SELF_SERVICE_REASON = "Cancelled by the resident before the campaign cutoff."


@transaction.atomic
def cancel_own_order(order_id, resident, reason=None):
    """Resident self-service cancellation. It closes at the campaign cutoff, whether or not the sweep has run."""
    reason = reason or SELF_SERVICE_REASON
    source = get_object_or_404(Order.objects.only("campaign_id"), pk=order_id, resident=resident)
    if source.campaign_id is None:
        raise CheckoutConflict("self_service_unavailable", "Contact support to cancel this order.")
    # Same lock order as cutoff, payment, and fulfillment: campaign, then order.
    campaign = Campaign.objects.select_for_update().get(pk=source.campaign_id)
    order = Order.objects.select_for_update().get(pk=order_id)
    if order.status == Order.Status.CANCELLED:
        if order.cancelled_by_id == resident.pk and order.cancellation_reason == reason:
            return order
        raise CheckoutConflict("already_cancelled", "This order was already cancelled.")
    if not self_service_open(campaign, timezone.now()):
        raise CheckoutConflict("cancellation_closed", "Cancellation closed at the campaign cutoff. Contact support for help.")
    return cancel_order(order_id, resident, reason)


def self_service_open(campaign, now):
    return campaign.state == Campaign.State.OPEN and now < campaign.cutoff_at
