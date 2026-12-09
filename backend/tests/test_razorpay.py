"""Razorpay payments, with the gateway's HTTP API replaced by an in-memory fake."""
import hashlib
import hmac
import json
from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from payments import razorpay as gateway
from payments.models import PaymentAttempt, ProviderEvent, Refund
from test_payments import campaign_order, payment_url, staged_order  # noqa: F401  (pytest fixtures)
from test_checkout import shop  # noqa: F401  (pytest fixture)
from test_procurement import pilot  # noqa: F401  (pytest fixture)

pytestmark = pytest.mark.django_db
KEY_SECRET = "test-key-secret-for-razorpay"
WEBHOOK_SECRET = "test-webhook-secret-razorpay"
WEBHOOK = "/api/v1/payments/razorpay/webhook/"


class FakeRazorpay:
    """Records calls and plays Razorpay's side of orders, payments and refunds."""

    def __init__(self):
        self.orders, self.payments, self.refunds, self.calls = {}, {}, {}, []
        self.down = False

    def _guard(self, name):
        self.calls.append(name)
        if self.down:
            raise gateway.GatewayError("Razorpay could not be reached (URLError).")

    def create_order(self, amount, receipt, notes):
        self._guard("create_order")
        order = {"id": f"order_{len(self.orders) + 1:04d}TEST", "amount": amount, "currency": "INR", "receipt": receipt}
        self.orders[order["id"]] = order
        return order

    def pay(self, order_id, status="captured", amount=None, suffix="A"):
        order = self.orders[order_id]
        payment = {"id": f"pay_{order_id[6:]}{suffix}", "order_id": order_id, "status": status,
                   "amount": order["amount"] if amount is None else amount, "currency": "INR"}
        self.payments[payment["id"]] = payment
        return payment

    def order_payments(self, order_id):
        self._guard("order_payments")
        return [payment for payment in self.payments.values() if payment["order_id"] == order_id]

    def fetch_payment(self, payment_id):
        self._guard("fetch_payment")
        return self.payments[payment_id]

    def payment_refunds(self, payment_id):
        self._guard("payment_refunds")
        return [refund for refund in self.refunds.values() if refund["payment_id"] == payment_id]

    def create_refund(self, payment_id, amount, receipt, notes):
        self._guard("create_refund")
        refund = {"id": f"rfnd_{len(self.refunds) + 1:04d}", "payment_id": payment_id, "amount": amount,
                  "currency": "INR", "receipt": receipt, "status": "pending"}
        self.refunds[refund["id"]] = refund
        return refund


@pytest.fixture
def razorpay(settings, monkeypatch):
    settings.RAZORPAY_ENABLED = True
    settings.RAZORPAY_KEY_ID = "rzp_test_farm2apt"
    settings.RAZORPAY_KEY_SECRET = KEY_SECRET
    settings.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET
    fake = FakeRazorpay()
    for name in ("create_order", "order_payments", "fetch_payment", "payment_refunds", "create_refund"):
        monkeypatch.setattr(gateway, name, getattr(fake, name))
    return fake


def checkout_signature(order_id, payment_id):
    return hmac.new(KEY_SECRET.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()


def send_webhook(event, entity_key, entity, *, secret=WEBHOOK_SECRET):
    body = json.dumps({"entity": "event", "event": event, "contains": [entity_key],
                       "payload": {entity_key: {"entity": entity}}}).encode()
    signature = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return APIClient().post(WEBHOOK, body, content_type="application/json", HTTP_X_RAZORPAY_SIGNATURE=signature)


def start(client, order):
    response = client.post(payment_url(order), {}, format="json")
    assert response.status_code == 201, response.json()
    return response.json()


def test_starting_payment_creates_a_razorpay_order_for_the_saved_total(campaign_order, razorpay):
    _, client, order = campaign_order
    body = start(client, order)
    attempt = PaymentAttempt.objects.get(order=order)
    assert attempt.provider == "razorpay"
    remote = razorpay.orders[attempt.provider_payment_id]
    assert (remote["amount"], remote["receipt"]) == (order.total_paise, attempt.public_id.hex)
    assert body["gateway"] == "razorpay" and body["simulation_enabled"] is False
    assert body["checkout"] == {
        "key_id": "rzp_test_farm2apt", "order_id": attempt.provider_payment_id, "amount_paise": order.total_paise,
        "currency": "INR", "name": "Farm2Apartment", "description": f"Order #{order.pk}",
    }
    assert "secret" not in json.dumps(body).lower()
    # Starting again reuses the attempt instead of creating a second Razorpay order.
    assert client.post(payment_url(order), {}, format="json").status_code == 200
    assert razorpay.calls.count("create_order") == 1


def test_gateway_outage_on_start_leaves_no_attempt(campaign_order, razorpay):
    _, client, order = campaign_order
    razorpay.down = True
    response = client.post(payment_url(order), {}, format="json")
    assert response.status_code == 503 and "temporarily unavailable" in response.json()["detail"]
    assert not PaymentAttempt.objects.filter(order=order).exists()


def test_signed_checkout_result_captures_once_and_webhook_is_the_same_event(campaign_order, razorpay):
    _, client, order = campaign_order
    start(client, order)
    attempt = PaymentAttempt.objects.get(order=order)
    paid = razorpay.pay(attempt.provider_payment_id)
    url = payment_url(order) + "razorpay/"

    forged = client.post(url, {"razorpay_payment_id": paid["id"], "razorpay_signature": "0" * 64}, format="json")
    assert forged.status_code == 400
    attempt.refresh_from_db()
    assert attempt.status == "pending"

    confirmed = client.post(url, {"razorpay_payment_id": paid["id"],
                                  "razorpay_signature": checkout_signature(attempt.provider_payment_id, paid["id"])}, format="json")
    assert confirmed.status_code == 200, confirmed.json()
    assert confirmed.json()["payment"]["status"] == "captured" and confirmed.json()["checkout"] is None
    attempt.refresh_from_db()
    assert (attempt.status, attempt.gateway_payment_id, attempt.eligible_for_qualification) == ("captured", paid["id"], True)

    assert send_webhook("payment.captured", "payment", paid).status_code == 200
    assert send_webhook("order.paid", "payment", paid).status_code == 200
    assert ProviderEvent.objects.filter(attempt=attempt).count() == 1


def test_signature_must_match_our_own_razorpay_order(campaign_order, razorpay):
    _, client, order = campaign_order
    start(client, order)
    attempt = PaymentAttempt.objects.get(order=order)
    other = razorpay.create_order(100, "elsewhere", {})
    stray = razorpay.pay(other["id"])
    # Correctly signed for a different Razorpay order, so it cannot pay for this one.
    response = client.post(payment_url(order) + "razorpay/", {
        "razorpay_payment_id": stray["id"], "razorpay_signature": checkout_signature(other["id"], stray["id"]),
    }, format="json")
    assert response.status_code == 400
    attempt.refresh_from_db()
    assert attempt.status == "pending"


def test_webhooks_need_a_valid_signature_and_ignore_unknown_events(campaign_order, razorpay):
    _, client, order = campaign_order
    start(client, order)
    attempt = PaymentAttempt.objects.get(order=order)
    paid = razorpay.pay(attempt.provider_payment_id)
    assert send_webhook("payment.captured", "payment", paid, secret="wrong-secret-entirely").status_code == 401
    attempt.refresh_from_db()
    assert attempt.status == "pending"
    assert send_webhook("payment.downtime.started", "payment", {}).status_code == 200
    assert send_webhook("payment.captured", "payment", paid).status_code == 200
    attempt.refresh_from_db()
    assert attempt.status == "captured"


def test_a_failed_try_keeps_the_order_open_for_a_retry(campaign_order, razorpay):
    _, client, order = campaign_order
    start(client, order)
    attempt = PaymentAttempt.objects.get(order=order)
    failed = razorpay.pay(attempt.provider_payment_id, status="failed", suffix="F")
    assert send_webhook("payment.failed", "payment", failed).status_code == 200
    attempt.refresh_from_db()
    order.refresh_from_db()
    assert (attempt.status, order.status) == ("pending", "staged")
    assert ProviderEvent.objects.get(attempt=attempt).status == "ignored"
    retry = razorpay.pay(attempt.provider_payment_id, suffix="R")
    assert send_webhook("payment.captured", "payment", retry).status_code == 200
    attempt.refresh_from_db()
    assert (attempt.status, attempt.gateway_payment_id) == ("captured", retry["id"])


def test_mismatched_amount_becomes_a_finance_exception(campaign_order, razorpay):
    _, client, order = campaign_order
    start(client, order)
    attempt = PaymentAttempt.objects.get(order=order)
    wrong = razorpay.pay(attempt.provider_payment_id, amount=order.total_paise - 1)
    send_webhook("payment.captured", "payment", wrong)
    attempt.refresh_from_db()
    assert attempt.status == "pending"
    assert ProviderEvent.objects.get(attempt=attempt).status == "exception"


def test_sweep_recovers_a_capture_when_browser_and_webhook_were_lost(campaign_order, razorpay):
    from payments.services import sweep_payments

    _, client, order = campaign_order
    start(client, order)
    attempt = PaymentAttempt.objects.get(order=order)
    PaymentAttempt.objects.filter(pk=attempt.pk).update(created_at=timezone.now() - timedelta(minutes=1))
    razorpay.pay(attempt.provider_payment_id)
    sweep_payments()
    attempt.refresh_from_db()
    assert attempt.status == "captured"


def test_unpaid_attempt_times_out_and_a_late_capture_is_refunded_through_razorpay(campaign_order, razorpay):
    from payments.services import sweep_payments

    _, client, order = campaign_order
    start(client, order)
    attempt = PaymentAttempt.objects.get(order=order)
    PaymentAttempt.objects.filter(pk=attempt.pk).update(expires_at=timezone.now() - timedelta(seconds=1))
    sweep_payments()
    attempt.refresh_from_db()
    order.refresh_from_db()
    assert (attempt.status, order.status) == ("timed_out", "cancelled")

    late = razorpay.pay(attempt.provider_payment_id, suffix="L")
    send_webhook("payment.captured", "payment", late)
    refund = Refund.objects.get(payment=attempt)
    assert (refund.amount_paise, refund.status) == (order.total_paise, "pending")

    sweep_payments()  # creates the refund at Razorpay, which is still processing it
    remote = next(iter(razorpay.refunds.values()))
    assert (remote["payment_id"], remote["amount"], remote["receipt"]) == (late["id"], order.total_paise, refund.public_id.hex)
    refund.refresh_from_db()
    assert refund.status == "pending" and refund.next_retry_at > timezone.now()

    Refund.objects.filter(pk=refund.pk).update(next_retry_at=timezone.now())
    sweep_payments()  # finds the existing refund by receipt instead of creating a second one
    assert razorpay.calls.count("create_refund") == 1

    remote["status"] = "processed"
    assert send_webhook("refund.processed", "refund", remote).status_code == 200
    refund.refresh_from_db()
    assert (refund.status, refund.provider_refund_id) == ("succeeded", remote["id"])


def test_refund_failures_retry_then_need_review(campaign_order, razorpay):
    from payments.services import enqueue_refund, sweep_payments

    _, client, order = campaign_order
    start(client, order)
    attempt = PaymentAttempt.objects.get(order=order)
    paid = razorpay.pay(attempt.provider_payment_id)
    send_webhook("payment.captured", "payment", paid)
    refund = enqueue_refund(order, "fulfillment:short", 100, "Short shipment")
    razorpay.down = True
    for _ in range(5):
        Refund.objects.filter(pk=refund.pk).update(next_retry_at=timezone.now())
        sweep_payments()
    refund.refresh_from_db()
    assert refund.status == "exception" and "could not be reached" in refund.last_error
    assert razorpay.calls.count("create_refund") == 0  # the lookup failed first, so nothing was sent twice
