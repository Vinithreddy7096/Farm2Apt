import hashlib
import hmac
import logging
from dataclasses import dataclass
from datetime import timedelta
from uuid import UUID, uuid4

from django.conf import settings
from django.db import transaction
from django.db.models import Q, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone

from notifications.inbox_service import publish_notice
from campaigns.models import Campaign
from communities.access import eligible_apartments
from orders.models import Order

from . import razorpay as gateway
from .models import (
    PaymentAttempt,
    ProviderEvent,
    Refund,
    RefundResolution,
    SimulatedIntent,
    SimulatedRefundReceipt,
)


logger = logging.getLogger(__name__)
ATTEMPT_LIFETIME = timedelta(minutes=10)
REFUND_LEASE = timedelta(seconds=30)
REFUND_RETRY_LIMIT = 5
SWEEP_BATCH_SIZE = 100


class PaymentConflict(Exception):
    pass


class InvalidCheckout(Exception):
    """The browser's checkout result failed signature verification."""


@dataclass(frozen=True)
class GatewayReceipt:
    provider_refund_id: str
    amount_paise: int
    currency: str


def simulation_enabled():
    return getattr(settings, "PAYMENT_SIMULATION_ENABLED", settings.LOCAL)


def payments_enabled():
    return gateway.enabled() or simulation_enabled()


def valid_webhook_signature(body, signature):
    secret = getattr(settings, "SIMULATED_PAYMENT_WEBHOOK_SECRET", "")
    if not secret and settings.LOCAL:
        secret = settings.SECRET_KEY
    if not secret or len(signature) != 64 or not signature.isascii():
        return False
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


def _lock_payment_context(order_id):
    pointer = get_object_or_404(Order.objects.only("campaign_id"), pk=order_id)
    campaign = None
    if pointer.campaign_id is not None:
        campaign = Campaign.objects.select_for_update().get(pk=pointer.campaign_id)
    order = Order.objects.select_for_update().get(pk=order_id)
    payment = PaymentAttempt.objects.select_for_update().filter(order=order).first()
    return campaign, order, payment


def _payable(campaign, order, at):
    return (
        campaign is not None
        and campaign.state == "open"
        and at < campaign.cutoff_at
        and order.status == Order.Status.STAGED
        and order.qualified_at is None
        and order.resident.is_active
        and order.window.active
        and eligible_apartments(order.resident).filter(pk=order.apartment_id).exists()
    )


@transaction.atomic
def start_payment(order_id):
    campaign, order, existing = _lock_payment_context(order_id)
    if existing is not None:
        return existing, False
    now = timezone.now()
    if not _payable(campaign, order, now):
        raise PaymentConflict("Payment requires an active checkout in an open campaign.")
    public_id = uuid4()
    expires_at = min(now + ATTEMPT_LIFETIME, campaign.cutoff_at)
    if gateway.enabled():
        # The Razorpay order fixes the amount the customer can pay. The receipt is unique per attempt.
        remote = gateway.create_order(order.total_paise, public_id.hex, {"order": str(order.pk), "attempt": str(public_id)})
        if (remote.get("amount"), remote.get("currency")) != (order.total_paise, "INR") or not remote.get("id"):
            raise gateway.GatewayError("Razorpay returned an order that does not match this checkout.")
        attempt = PaymentAttempt.objects.create(
            order=order, public_id=public_id, provider=PaymentAttempt.Provider.RAZORPAY,
            provider_payment_id=remote["id"], amount_paise=order.total_paise, expires_at=expires_at,
        )
        return attempt, True
    attempt = PaymentAttempt.objects.create(
        order=order,
        public_id=public_id,
        provider_payment_id=f"sim_pay_{public_id.hex}",
        amount_paise=order.total_paise,
        expires_at=expires_at,
    )
    SimulatedIntent.objects.create(payment=attempt)
    return attempt, True


def _cancel_staged(order, reason):
    from orders.services import cancel_order

    if order.status == Order.Status.STAGED and order.qualified_at is None:
        cancel_order(order.pk, None, reason)


def _late_capture_refund(order, payment):
    _cancel_staged(order, "Payment capture arrived outside the eligible campaign window.")
    enqueue_refund(order, "order-cancelled", payment.amount_paise, "Ineligible payment capture")


def _apply_capture(campaign, order, payment, gateway_payment_id=""):
    now = timezone.now()
    eligible = (
        payment.status == PaymentAttempt.Status.PENDING
        and now < payment.expires_at
        and _payable(campaign, order, now)
    )
    payment.status = PaymentAttempt.Status.CAPTURED
    payment.captured_at = now
    payment.eligible_for_qualification = eligible
    payment.gateway_payment_id = gateway_payment_id
    payment.save(update_fields=["status", "captured_at", "eligible_for_qualification", "gateway_payment_id"])
    if eligible:
        from notifications.services import queue_order_update
        queue_order_update(order, "payment_confirmed")
        publish_notice("payment_confirmed", order, occurrence=f"payment:{payment.pk}",
                       simulated=payment.provider == PaymentAttempt.Provider.SIMULATED)
    else:
        _late_capture_refund(order, payment)


def _record_event(payload, payment):
    record, created = ProviderEvent.objects.get_or_create(
        event_id=payload["event_id"],
        defaults={"attempt": payment, "payload": payload, "status": ProviderEvent.Status.IGNORED},
    )
    if not created and record.payload != payload:
        raise PaymentConflict("That event ID was used for different data.")
    return record, created


@transaction.atomic
def apply_provider_event(payload):
    pointer = PaymentAttempt.objects.filter(public_id=payload["attempt_id"]).only("order_id").first()
    if pointer is None:
        record, created = _record_event(payload, None)
        if created:
            record.status = ProviderEvent.Status.EXCEPTION
            record.reason = "The payment attempt is unknown."
            record.save(update_fields=["status", "reason"])
        return record

    campaign, order, payment = _lock_payment_context(pointer.order_id)
    record, created = _record_event(payload, payment)
    if not created:
        return record

    expected = (payment.provider_payment_id, order.pk, order.total_paise, payment.currency)
    observed = (payload["payment_id"], payload["order_id"], payload["amount_paise"], payload["currency"])
    if observed != expected or payment.amount_paise != order.total_paise:
        record.status = ProviderEvent.Status.EXCEPTION
        record.reason = "Provider reference, order, amount, or currency does not match the immutable order."
    elif payment.status == PaymentAttempt.Status.CAPTURED:
        record.reason = "The capture was already recorded."
    elif payload["status"] == "captured":
        _apply_capture(campaign, order, payment, payload.get("gateway_payment_id", ""))
        record.status = ProviderEvent.Status.APPLIED
    elif payload["status"] == "failed" and payment.provider == PaymentAttempt.Provider.RAZORPAY:
        # Razorpay Checkout lets the customer try again on the same order, and a failure can even be
        # followed by a capture. The payment window, not one failed try, decides the outcome.
        record.reason = "A failed Razorpay try; the customer can retry until the payment window closes."
    elif payload["status"] == "failed" and payment.status == PaymentAttempt.Status.PENDING:
        payment.status = PaymentAttempt.Status.FAILED
        payment.save(update_fields=["status"])
        _cancel_staged(order, "The simulated payment failed.")
        record.status = ProviderEvent.Status.APPLIED
    else:
        record.reason = "An older provider state could not replace this payment's current state."
    record.save(update_fields=["status", "reason"])
    return record


def _intent_event(intent):
    payment = intent.payment
    return {
        "event_id": f"sim_evt_{payment.public_id.hex}_{intent.status}",
        "attempt_id": str(payment.public_id),
        "payment_id": payment.provider_payment_id,
        "order_id": payment.order_id,
        "amount_paise": payment.amount_paise,
        "currency": payment.currency,
        "status": intent.status,
    }


@transaction.atomic
def _record_simulated_outcome(order_id, scenario):
    # This is the simulated provider's durable record. Commit it before applying the response.
    intent = get_object_or_404(
        SimulatedIntent.objects.select_for_update(of=("self",)).select_related("payment"),
        payment__order_id=order_id,
    )
    status = SimulatedIntent.Status.FAILED if scenario == "failure" else SimulatedIntent.Status.CAPTURED
    if intent.status != SimulatedIntent.Status.CAPTURED and intent.status != status:
        intent.status = status
        intent.save(update_fields=["status", "updated_at"])
    return _intent_event(intent)


def simulate_outcome(order_id, scenario):
    payload = _record_simulated_outcome(order_id, scenario)
    if scenario != "timeout":
        apply_provider_event(payload)


@transaction.atomic
def _expire_payment(order_id):
    _, order, payment = _lock_payment_context(order_id)
    if (
        payment is not None
        and payment.status == PaymentAttempt.Status.PENDING
        and payment.expires_at <= timezone.now()
    ):
        payment.status = PaymentAttempt.Status.TIMED_OUT
        payment.save(update_fields=["status"])
        _cancel_staged(order, "Payment confirmation did not arrive before the timeout.")


@transaction.atomic
def enqueue_refund(order, key, amount_paise, reason):
    _, _, payment = _lock_payment_context(order.pk)
    if payment is None or payment.status != PaymentAttempt.Status.CAPTURED:
        raise PaymentConflict("A refund requires a captured payment.")
    if not key or len(key) > 120 or not reason or len(reason) > 500:
        raise PaymentConflict("A refund requires a valid business key and reason.")
    if isinstance(amount_paise, bool) or not isinstance(amount_paise, int) or amount_paise <= 0:
        raise PaymentConflict("A refund amount must be positive integer paise.")
    existing = payment.refunds.filter(business_key=key).first()
    if existing is not None:
        if existing.amount_paise != amount_paise:
            raise PaymentConflict("That refund key belongs to a different amount.")
        return existing
    reserved = payment.refunds.aggregate(total=Sum("amount_paise", default=0))["total"]
    if amount_paise + reserved > payment.amount_paise:
        raise PaymentConflict("Total refunds cannot exceed the captured amount.")
    return Refund.objects.create(payment=payment, business_key=key, amount_paise=amount_paise, reason=reason)


def _send_simulated_refund(refund):
    receipt, _ = SimulatedRefundReceipt.objects.get_or_create(
        refund=refund,
        defaults={
            "provider_refund_id": f"sim_refund_{refund.public_id.hex}",
            "amount_paise": refund.amount_paise,
            "currency": refund.payment.currency,
        },
    )
    return receipt


@transaction.atomic
def _finish_refund(refund, receipt):
    _, _, payment = _lock_payment_context(refund.payment.order_id)
    intent = Refund.objects.select_for_update().get(pk=refund.pk, payment=payment)
    if intent.status != Refund.Status.PENDING:
        return
    if (receipt.amount_paise, receipt.currency) != (intent.amount_paise, payment.currency):
        intent.status = Refund.Status.EXCEPTION
        intent.last_error = "The simulated provider receipt does not match the refund amount or currency."
        intent.save(update_fields=["status", "last_error"])
        return
    intent.status = Refund.Status.SUCCEEDED
    intent.provider_refund_id = receipt.provider_refund_id
    intent.succeeded_at = timezone.now()
    intent.last_error = ""
    intent.save(update_fields=["status", "provider_refund_id", "succeeded_at", "last_error"])
    publish_notice("refund_confirmed", payment.order, occurrence=f"refund:{intent.pk}",
                   simulated=payment.provider == PaymentAttempt.Provider.SIMULATED)


@transaction.atomic
def _retry_refund(refund, error="The simulated gateway did not confirm the refund."):
    _, _, payment = _lock_payment_context(refund.payment.order_id)
    intent = Refund.objects.select_for_update().get(pk=refund.pk, payment=payment)
    if intent.status != Refund.Status.PENDING:
        return
    intent.attempt_count += 1
    intent.last_error = error[:240]
    if intent.attempt_count >= REFUND_RETRY_LIMIT:
        intent.status = Refund.Status.EXCEPTION
    else:
        intent.next_retry_at = timezone.now() + timedelta(seconds=2 ** intent.attempt_count)
    intent.save(update_fields=["attempt_count", "last_error", "status", "next_retry_at"])


def _reconcile_refund(refund_id):
    now = timezone.now()
    claimed = Refund.objects.filter(
        pk=refund_id, status=Refund.Status.PENDING, next_retry_at__lte=now,
    ).update(next_retry_at=now + REFUND_LEASE)
    if not claimed:
        return
    refund = Refund.objects.select_related("payment").get(pk=refund_id)
    if refund.payment.provider == PaymentAttempt.Provider.RAZORPAY:
        _reconcile_razorpay_refund(refund)
        return
    try:
        receipt = SimulatedRefundReceipt.objects.filter(refund=refund).first()
        if receipt is None:
            receipt = _send_simulated_refund(refund)
    except TimeoutError:
        _retry_refund(refund)
    else:
        _finish_refund(refund, receipt)


def _isolated(task, item):
    # One failing record must not stop the rest of the sweep.
    try:
        task(item)
    except Exception as exc:
        logger.error("Payment sweep step %s failed (%s)", task.__name__, type(exc).__name__)


def sweep_payments():
    if simulation_enabled():
        _sweep_simulated_intents()
    if gateway.enabled():
        # Catch captures whose webhook and browser confirmation both went missing, before expiry runs.
        settled = timezone.now() - timedelta(seconds=30)
        waiting = PaymentAttempt.objects.filter(
            provider=PaymentAttempt.Provider.RAZORPAY, status=PaymentAttempt.Status.PENDING, created_at__lte=settled,
        ).order_by("created_at", "pk")[:SWEEP_BATCH_SIZE]
        for attempt in waiting:
            _isolated(_reconcile_razorpay_attempt, attempt)

    pending = PaymentAttempt.objects.filter(
        status=PaymentAttempt.Status.PENDING, expires_at__lte=timezone.now(),
    ).order_by("expires_at", "pk")
    for order_id in pending.values_list("order_id", flat=True)[:SWEEP_BATCH_SIZE]:
        _isolated(_expire_payment, order_id)

    refunds = Refund.objects.filter(
        status=Refund.Status.PENDING, next_retry_at__lte=timezone.now(),
    ).order_by("next_retry_at", "pk")
    for refund_id in refunds.values_list("pk", flat=True)[:SWEEP_BATCH_SIZE]:
        _isolated(_reconcile_refund, refund_id)


def _sweep_simulated_intents():
    unresolved_captures = Q(
        status=SimulatedIntent.Status.CAPTURED,
        payment__status__in=[PaymentAttempt.Status.PENDING, PaymentAttempt.Status.FAILED, PaymentAttempt.Status.TIMED_OUT],
    )
    unresolved_failures = Q(status=SimulatedIntent.Status.FAILED, payment__status=PaymentAttempt.Status.PENDING)
    intents = (
        SimulatedIntent.objects.filter(unresolved_captures | unresolved_failures)
        .select_related("payment").order_by("updated_at", "pk")[:SWEEP_BATCH_SIZE]
    )
    for intent in intents:
        _isolated(apply_provider_event, _intent_event(intent))


@transaction.atomic
def retry_refund_exception(refund_id, actor, reason):
    pointer = get_object_or_404(Refund.objects.select_related("payment"), pk=refund_id)
    _, _, payment = _lock_payment_context(pointer.payment.order_id)
    refund = Refund.objects.select_for_update().get(pk=refund_id, payment=payment)
    if refund.status != Refund.Status.EXCEPTION:
        last = refund.resolutions.first()
        if last and last.actor_id == actor.pk and last.reason == reason:
            return refund
        raise PaymentConflict("Only an exception can be submitted for refund retry.")
    RefundResolution.objects.create(refund=refund, actor=actor, reason=reason)
    refund.status = Refund.Status.PENDING
    refund.attempt_count = 0
    refund.next_retry_at = timezone.now()
    refund.save(update_fields=["status", "attempt_count", "next_retry_at"])
    return refund


@transaction.atomic
def resolve_event_exception(event_id, actor, reason):
    event = get_object_or_404(ProviderEvent.objects.select_for_update(), pk=event_id)
    if event.status != ProviderEvent.Status.EXCEPTION:
        raise PaymentConflict("Only an exception can be resolved.")
    if event.resolved_at is not None:
        if (event.resolved_by_id, event.resolution_reason) == (actor.pk, reason):
            return event
        raise PaymentConflict("This exception was already resolved.")
    event.resolved_at = timezone.now()
    event.resolved_by = actor
    event.resolution_reason = reason
    event.save(update_fields=["resolved_at", "resolved_by", "resolution_reason"])
    return event


# --- Razorpay -------------------------------------------------------------------------------------
# Razorpay reports payments in three ways: the browser's signed checkout result, signed webhooks, and
# the sweep's own lookups. All three become the same normalised event, so whichever arrives first
# applies it and the others are recognised as the same event.

RAZORPAY_REFUND_POLL = timedelta(minutes=5)


def _razorpay_event(attempt_id, entity, status):
    return {
        "event_id": f"rzp_{entity['id']}_{status}",
        "attempt_id": attempt_id,
        "payment_id": entity.get("order_id") or "",
        "order_id": None,
        "amount_paise": entity.get("amount"),
        "currency": entity.get("currency"),
        "status": status,
        "gateway_payment_id": entity["id"],
    }


def apply_razorpay_payment(entity):
    """Applies a Razorpay payment entity. Authorized and created payments wait for capture."""
    status = {"captured": "captured", "refunded": "captured", "failed": "failed"}.get(entity.get("status"))
    if status is None or not str(entity.get("id", "")).startswith("pay_"):
        return None
    attempt = PaymentAttempt.objects.filter(
        provider=PaymentAttempt.Provider.RAZORPAY, provider_payment_id=entity.get("order_id") or "",
    ).only("public_id", "order_id").first()
    if attempt is None:
        with transaction.atomic():
            record, created = _record_event(_razorpay_event("", entity, status), None)
            if created:
                record.status = ProviderEvent.Status.EXCEPTION
                record.reason = "A Razorpay payment arrived for an order this app did not create."
                record.save(update_fields=["status", "reason"])
        return record
    payload = _razorpay_event(str(attempt.public_id), entity, status)
    payload["order_id"] = attempt.order_id
    return apply_provider_event(payload)


def confirm_checkout(order_id, payment_id, signature):
    """Accepts the browser's checkout result only with a valid signature, then re-reads the payment."""
    attempt = PaymentAttempt.objects.filter(order_id=order_id, provider=PaymentAttempt.Provider.RAZORPAY).first()
    if attempt is None:
        raise PaymentConflict("This order has no Razorpay payment to confirm.")
    # Verify against our own stored Razorpay order id, never one supplied by the browser.
    if not gateway.valid_checkout_signature(attempt.provider_payment_id, payment_id, signature):
        raise InvalidCheckout("The payment confirmation could not be verified.")
    entity = gateway.fetch_payment(payment_id)
    if entity.get("order_id") != attempt.provider_payment_id:
        raise InvalidCheckout("The payment belongs to a different order.")
    apply_razorpay_payment(entity)


def _reconcile_razorpay_attempt(attempt):
    for entity in gateway.order_payments(attempt.provider_payment_id):
        if entity.get("status") in ("captured", "refunded"):
            apply_razorpay_payment(entity)
            return


def handle_razorpay_webhook(data):
    event = data.get("event", "")
    payload = data.get("payload") or {}
    if event in ("payment.captured", "payment.failed", "order.paid"):
        entity = (payload.get("payment") or {}).get("entity")
        if isinstance(entity, dict):
            apply_razorpay_payment(entity)
    elif event in ("refund.processed", "refund.failed"):
        entity = (payload.get("refund") or {}).get("entity")
        if isinstance(entity, dict):
            apply_razorpay_refund(entity)


def _refund_for_receipt(receipt):
    try:
        public_id = UUID(hex=str(receipt or ""))
    except ValueError:
        return None
    return Refund.objects.select_related("payment").filter(public_id=public_id).first()


def apply_razorpay_refund(entity):
    refund = _refund_for_receipt(entity.get("receipt"))
    if refund is None or refund.payment.provider != PaymentAttempt.Provider.RAZORPAY:
        return
    _settle_razorpay_refund(refund, entity)


def _settle_razorpay_refund(refund, entity):
    status = entity.get("status")
    if status == "processed":
        _finish_refund(refund, GatewayReceipt(entity["id"], entity.get("amount"), entity.get("currency")))
    elif status == "failed":
        _fail_refund(refund, "Razorpay could not process the refund.")
    else:
        _defer_refund(refund)


@transaction.atomic
def _fail_refund(refund, error):
    _, _, payment = _lock_payment_context(refund.payment.order_id)
    intent = Refund.objects.select_for_update().get(pk=refund.pk, payment=payment)
    if intent.status == Refund.Status.PENDING:
        intent.status = Refund.Status.EXCEPTION
        intent.last_error = error
        intent.save(update_fields=["status", "last_error"])


@transaction.atomic
def _defer_refund(refund):
    # Razorpay accepted the refund and is still processing it: check again later without counting a failure.
    _, _, payment = _lock_payment_context(refund.payment.order_id)
    intent = Refund.objects.select_for_update().get(pk=refund.pk, payment=payment)
    if intent.status == Refund.Status.PENDING:
        intent.next_retry_at = timezone.now() + RAZORPAY_REFUND_POLL
        intent.save(update_fields=["next_retry_at"])


def _reconcile_razorpay_refund(refund):
    payment = refund.payment
    receipt = refund.public_id.hex
    try:
        if not payment.gateway_payment_id:
            raise gateway.GatewayError("The captured Razorpay payment id is missing.")
        found = next((item for item in gateway.payment_refunds(payment.gateway_payment_id)
                      if item.get("receipt") == receipt), None)
        if found is None:
            found = gateway.create_refund(payment.gateway_payment_id, refund.amount_paise, receipt,
                                          {"order": str(payment.order_id), "reason": refund.reason[:200]})
    except gateway.GatewayError as error:
        _retry_refund(refund, str(error))
        return
    _settle_razorpay_refund(refund, found)
