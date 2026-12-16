from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from notifications.inbox_service import publish_notice
from accounts.models import SupplierProfile
from suppliers.models import SupplyOffer

from .models import OrderEvent, PurchaseOrder


class Conflict(APIException):
    status_code = 409
    default_code = "conflict"


def snapshot(quantity, price):
    return {"quantity": format(quantity, ".3f"), "price_paise": price}


def approved(profile):
    if not profile.active or profile.status != SupplierProfile.Status.APPROVED:
        raise Conflict("The supplier must be approved.")


@transaction.atomic
def convert_offer(actor, offer_id, quantity, price_paise, reason=""):
    source = get_object_or_404(SupplyOffer.objects.only("supplier_id"), pk=offer_id)
    # Supplier then offer is also the order used when amending a Phase 2 offer.
    supplier = SupplierProfile.objects.select_for_update().get(pk=source.supplier_id)
    offer = SupplyOffer.objects.select_for_update().get(pk=offer_id)
    proposed = snapshot(quantity, price_paise)
    existing = PurchaseOrder.objects.filter(offer=offer).first()
    if existing:
        creation = existing.history.get(action="created")
        if creation.after != proposed or creation.reason != reason:
            raise Conflict("This offer already has an order with different initial terms.")
        return existing, False
    approved(supplier)
    if offer.state != SupplyOffer.State.REVIEWED:
        raise Conflict("Only a reviewed offer can become a purchase order.")
    original = snapshot(offer.quantity, offer.expected_price_paise)
    if proposed != original and not reason:
        raise ValidationError({"reason": "Explain the change from the reviewed offer."})
    order = PurchaseOrder.objects.create(
        offer=offer, supplier=supplier, product=offer.product, unit=offer.unit,
        harvest_start=offer.harvest_start, harvest_end=offer.harvest_end,
        original_quantity=offer.quantity, original_price_paise=offer.expected_price_paise,
        quantity=quantity, price_paise=price_paise,
    )
    OrderEvent.objects.create(order=order, actor=actor, action="created", reason=reason,
                              before=original, after=proposed)
    return order, True


@transaction.atomic
def edit_order(actor, order_id, **terms):
    order = get_object_or_404(PurchaseOrder.objects.select_for_update(), pk=order_id)
    if order.status != PurchaseOrder.Status.DRAFT:
        raise Conflict("Issued terms are frozen.")
    before = snapshot(order.quantity, order.price_paise)
    quantity = terms.get("quantity", order.quantity)
    price = terms.get("price_paise", order.price_paise)
    after = snapshot(quantity, price)
    if before != after:
        reason = terms.get("reason", "")
        if not reason:
            raise ValidationError({"reason": "Explain the change to the draft terms."})
        order.quantity, order.price_paise = quantity, price
        order.save(update_fields=["quantity", "price_paise"])
        OrderEvent.objects.create(order=order, actor=actor, action="terms_changed", reason=reason,
                                  before=before, after=after)
    return order


@transaction.atomic
def issue_order(actor, order_id, quantity, price_paise):
    source = get_object_or_404(PurchaseOrder.objects.only("supplier_id"), pk=order_id)
    supplier = SupplierProfile.objects.select_for_update().get(pk=source.supplier_id)
    order = PurchaseOrder.objects.select_for_update().get(pk=order_id)
    if (order.quantity, order.price_paise) != (quantity, price_paise):
        raise Conflict("The saved terms changed. Reopen the order to review the current terms.")
    if order.status == PurchaseOrder.Status.DRAFT:
        approved(supplier)
        order.issued_at = timezone.now()
        order.status = PurchaseOrder.Status.ISSUED
        order.save(update_fields=["status", "issued_at"])
        OrderEvent.objects.create(order=order, actor=actor, action="issued",
                                  before={"status": "draft"}, after={"status": "issued"})
        publish_notice("purchase_order_issued", order)
    return order
