import hashlib
import json
from collections import defaultdict
from uuid import UUID, uuid5

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from accounts.models import Apartment, ApartmentMembership, User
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


def _require_checkout():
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


def _quote(resident, apartment_id, window_id, items, *, lock):
    apartment, window = _apartment_and_window(resident, apartment_id, window_id, lock=lock)
    lines, allocation = _lines_and_allocation(items, lock=lock)
    if window.starts_at <= timezone.now():
        raise _window_unavailable()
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
    data["quote_version"] = _digest(data)
    return data, allocation, window


def quote_checkout(resident, apartment_id, window_id, items):
    _require_checkout()
    data, _, _ = _quote(resident, apartment_id, window_id, items, lock=False)
    return data


@transaction.atomic
def place_order(resident, apartment_id, window_id, items, request_key, quote_version):
    fingerprint = _digest({
        "apartment_id": apartment_id, "window_id": window_id, "items": items, "quote_version": quote_version,
    })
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
    quote, allocation, window = _quote(locked_resident, apartment_id, window_id, items, lock=True)
    if quote["quote_version"] != quote_version:
        raise CheckoutConflict("quote_changed", "Your checkout terms changed. Review the updated quote.", quote=quote)
    order = Order.objects.create(
        resident=locked_resident, apartment_id=apartment_id, apartment_name=quote["apartment_name"], window=window,
        starts_at=window.starts_at, ends_at=window.ends_at, request_key=request_key, request_fingerprint=fingerprint,
        quote_version=quote_version, subtotal_paise=quote["subtotal_paise"], delivery_fee_paise=quote["delivery_fee_paise"],
        total_paise=quote["total_paise"],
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
    order = get_object_or_404(Order.objects.select_for_update(), pk=order_id)
    if order.status == Order.Status.CANCELLED:
        return order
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
