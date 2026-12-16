from decimal import Decimal, ROUND_HALF_UP

from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from notifications.inbox_service import publish_notice
from inventory.models import Movement
from procurement.models import PurchaseOrder

from farmers.services import paid_to

from .models import PayableLine, Settlement


class SettlementConflict(APIException):
    status_code = 409


def payable_amount(quantity, rate_paise):
    return int((quantity * rate_paise).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def acceptance_sources(order):
    return Movement.objects.filter(
        lot__receipt__order=order, action__in=("receipt", "quarantine_release"), on_hand_delta__gt=0,
    )


@transaction.atomic
def sync_order(order_id):
    order = get_object_or_404(PurchaseOrder.objects.select_for_update(), pk=order_id, status="issued")
    sources = list(acceptance_sources(order).filter(payable_line__isnull=True).order_by("id"))
    if sources:
        draft, _ = Settlement.objects.select_for_update().get_or_create(order=order, status=Settlement.Status.DRAFT)
        PayableLine.objects.bulk_create([
            PayableLine(settlement=draft, source=source, quantity=source.on_hand_delta,
                        rate_paise=order.price_paise, amount_paise=payable_amount(source.on_hand_delta, order.price_paise))
            for source in sources
        ])
    return order.settlements.all()


def total_paise(settlement):
    return sum(line.amount_paise for line in settlement.lines.all()) + sum(
        entry.amount_paise for entry in settlement.adjustments.all()
    )


@transaction.atomic
def adjust(settlement_id, actor, amount_paise, reason):
    settlement = get_object_or_404(Settlement.objects.select_for_update(), pk=settlement_id)
    if settlement.status != Settlement.Status.DRAFT:
        raise SettlementConflict("Only draft settlements can be adjusted.")
    if not amount_paise or total_paise(settlement) + amount_paise < 0:
        raise ValidationError("Enter a nonzero adjustment that leaves a nonnegative balance.")
    settlement.adjustments.create(amount_paise=amount_paise, reason=reason, authorized_by=actor)
    return settlement


@transaction.atomic
def approve(settlement_id, actor):
    settlement = get_object_or_404(Settlement.objects.select_for_update(), pk=settlement_id)
    if settlement.status == Settlement.Status.DRAFT:
        settlement.approved_total_paise = total_paise(settlement)
        settlement.approved_at = timezone.now()
        settlement.approved_by = actor
        settlement.status = Settlement.Status.APPROVED
        settlement.save(update_fields=("approved_total_paise", "approved_at", "approved_by", "status"))
        publish_notice("settlement_approved", settlement)
    return settlement


@transaction.atomic
def record_payout(settlement_id, actor, reference, evidence=""):
    settlement = get_object_or_404(Settlement.objects.select_for_update().select_related("order"), pk=settlement_id)
    if settlement.status == Settlement.Status.PAID:
        if (settlement.payout_reference, settlement.payout_evidence) != (reference, evidence):
            raise SettlementConflict("A different payout was already recorded.")
        return settlement
    if settlement.status != Settlement.Status.APPROVED:
        raise SettlementConflict("Approve this settlement before recording a payout.")
    settlement.status = Settlement.Status.PAID
    settlement.paid_at = timezone.now()
    settlement.paid_by = actor
    settlement.payout_reference = reference
    settlement.payout_evidence = evidence
    settlement.paid_to = paid_to(settlement.order.supplier_id)
    try:
        with transaction.atomic():
            settlement.save(update_fields=("status", "paid_at", "paid_by", "payout_reference", "payout_evidence", "paid_to"))
    except IntegrityError as exc:
        if Settlement.objects.filter(payout_reference=reference).exists():
            raise SettlementConflict("This reference belongs to another settlement.") from exc
        raise
    publish_notice("payout_recorded", settlement)
    return settlement
