import hashlib
import hmac
import json
from datetime import timedelta
from uuid import uuid4

import pytest
from django.contrib.auth.models import Group
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from inventory.models import Reservation
from orders.models import Order
from test_checkout import payload, placement, post, shop
from test_procurement import actor, pilot, run_concurrently


pytestmark = pytest.mark.django_db
EVENTS = "/api/v1/payments/sandbox/events/"
FINANCE = "/api/v1/staff/reconciliation/"


def payment_url(order):
    return f"/api/v1/orders/{order.pk}/payment/"


@pytest.fixture
def staged_order(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    order = post(resident, placement(resident, payload(window, pack)))
    assert order.status_code == 201, order.data
    return people, resident, Order.objects.get(pk=order.json()["id"])


@pytest.fixture
def campaign_order(staged_order):
    from campaigns.models import Campaign

    people, resident, order = staged_order
    campaign = Campaign.objects.create(
        apartment=order.apartment,
        window=order.window,
        minimum_orders=1,
        capacity_orders=2,
        cutoff_at=timezone.now() + timedelta(hours=1),
        state="open",
    )
    order.campaign = campaign
    order.save(update_fields=["campaign"])
    return people, resident, order


def event(payment, order, **changes):
    fields = {
        "event_id": str(uuid4()),
        "attempt_id": payment["id"],
        "payment_id": payment["provider_payment_id"],
        "order_id": order.pk,
        "amount_paise": order.total_paise,
        "currency": "INR",
        "status": "captured",
    }
    fields.update(changes)
    return fields


def webhook(data, settings, *, signature=None):
    raw = json.dumps(data, separators=(",", ":")).encode()
    secret = getattr(settings, "SIMULATED_PAYMENT_WEBHOOK_SECRET", "") or settings.SECRET_KEY
    digest = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    return APIClient().post(
        EVENTS, raw, content_type="application/json",
        HTTP_X_PAYMENT_SIGNATURE=digest if signature is None else signature,
    )


def test_legacy_checkout_cannot_start_payment(staged_order):
    _, client, order = staged_order
    assert client.post(payment_url(order), {}, format="json").status_code == 409


@pytest.mark.parametrize("started_before_deactivation", [False, True])
def test_deactivated_collection_window_cannot_qualify_a_payment(campaign_order, settings, started_before_deactivation):
    from payments.models import PaymentAttempt

    _, client, order = campaign_order
    url = payment_url(order)
    if started_before_deactivation:
        attempt = client.post(url, {}, format="json").json()["payment"]
    order.window.active = False
    order.window.save(update_fields=["active"])

    if not started_before_deactivation:
        assert client.post(url, {}, format="json").status_code == 409
        assert not PaymentAttempt.objects.filter(order=order).exists()
        return

    assert webhook(event(attempt, order), settings).status_code == 200
    assert not PaymentAttempt.objects.get(order=order).eligible_for_qualification
    refund, = client.get(url).json()["refunds"]
    assert refund["amount_paise"] == order.total_paise
    order.refresh_from_db()
    assert order.status == "cancelled"
    assert Reservation.objects.get(order_line__order=order).state == "released"


def test_owner_starts_one_attempt_and_simulated_capture_replays(campaign_order):
    from payments.models import PaymentAttempt, ProviderEvent

    _, client, order = campaign_order
    url = payment_url(order)
    outsider = actor(User.objects.get(username="neighbor"))
    assert outsider.get(url).status_code == 404
    assert outsider.post(url, {}, format="json").status_code == 404
    initial = client.get(url).json()
    assert initial["payment"] is None
    assert not initial["confirmation_pending"]
    first = client.post(url, {}, format="json")
    assert first.status_code == 201
    attempt = first.json()["payment"]
    assert attempt["amount_paise"] == order.total_paise
    assert attempt["currency"] == "INR"
    assert client.post(url, {"amount_paise": 1}, format="json").status_code == 400
    assert client.post(url, {}, format="json").json()["payment"]["id"] == attempt["id"]
    assert client.get(url).json()["payment"]["status"] == "pending"
    for _ in range(2):
        result = client.post(url + "simulate/", {"scenario": "capture"}, format="json")
        assert result.status_code == 200, result.data
        assert result.json()["payment"]["status"] == "captured"
        assert result.json()["refunds"] == []
    assert PaymentAttempt.objects.count() == 1
    assert ProviderEvent.objects.count() == 1
    assert PaymentAttempt.objects.get().eligible_for_qualification


def test_signed_events_validate_amount_currency_and_reference(campaign_order, settings):
    from payments.models import ProviderEvent

    _, client, order = campaign_order
    url = payment_url(order)
    attempt = client.post(url, {}, format="json").json()["payment"]
    capture = event(attempt, order)
    assert webhook(capture, settings, signature="invalid").status_code == 401
    for adjustment in (
        {"amount_paise": order.total_paise - 1},
        {"currency": "USD"},
        {"order_id": order.pk + 1},
        {"payment_id": "different-provider-id"},
    ):
        mismatch = webhook(event(attempt, order, **adjustment), settings)
        assert mismatch.status_code == 202
        assert mismatch.json()["status"] == "exception"
    assert ProviderEvent.objects.filter(status="exception").count() == 4
    assert client.get(url).json()["payment"]["status"] == "pending"
    for _ in range(2):
        assert webhook(capture, settings).json()["status"] == "applied"
    assert webhook({**capture, "amount_paise": 1}, settings).status_code == 409
    assert webhook(event(attempt, order, status="failed"), settings).json()["status"] == "ignored"
    assert client.get(url).json()["payment"]["status"] == "captured"


def test_timeout_reconciles_a_lost_capture_from_simulator(campaign_order):
    from payments.services import sweep_payments

    _, client, order = campaign_order
    url = payment_url(order)
    assert not client.post(url, {}, format="json").json()["confirmation_pending"]
    lost = client.post(url + "simulate/", {"scenario": "timeout"}, format="json")
    assert lost.status_code == 200
    assert lost.json()["payment"]["status"] == "pending"
    assert lost.json()["confirmation_pending"]
    assert client.get(url).json()["confirmation_pending"]
    sweep_payments()
    result = client.get(url).json()
    assert result["payment"]["status"] == "captured"
    assert not result["confirmation_pending"]
    assert result["refunds"] == []
    assert Reservation.objects.get(order_line__order=order).state == "active"


def test_failed_payment_releases_stock_and_late_capture_refunds(campaign_order, settings):
    from payments.services import sweep_payments

    _, client, order = campaign_order
    url = payment_url(order)
    attempt = client.post(url, {}, format="json").json()["payment"]
    assert client.post(url + "simulate/", {"scenario": "failure"}, format="json").json()["payment"]["status"] == "failed"
    order.refresh_from_db()
    assert order.status == "cancelled"
    assert Reservation.objects.get(order_line__order=order).state == "released"
    assert webhook(event(attempt, order), settings).status_code == 200
    sweep_payments()
    refund, = client.get(url).json()["refunds"]
    assert refund["status"] == "succeeded"
    assert refund["amount_paise"] == order.total_paise


def test_capture_after_wall_clock_expiry_never_qualifies(campaign_order, settings):
    from payments.models import PaymentAttempt
    from payments.services import sweep_payments

    _, client, order = campaign_order
    url = payment_url(order)
    attempt = client.post(url, {}, format="json").json()["payment"]
    PaymentAttempt.objects.filter(order=order).update(expires_at=timezone.now() - timedelta(minutes=1))
    sweep_payments()
    assert client.get(url).json()["payment"]["status"] == "timed_out"
    assert webhook(event(attempt, order), settings).status_code == 200
    assert not PaymentAttempt.objects.get(order=order).eligible_for_qualification
    assert client.get(url).json()["refunds"][0]["amount_paise"] == order.total_paise


def test_refund_worker_checks_receipt_before_retry_and_total_is_capped(campaign_order, monkeypatch):
    from payments import services
    from payments.models import Refund, SimulatedRefundReceipt

    _, client, order = campaign_order
    url = payment_url(order)
    client.post(url, {}, format="json")
    assert client.post(url + "simulate/", {"scenario": "capture"}, format="json").status_code == 200
    refund = services.enqueue_refund(order, "short-one", 1000, "Short shipment")
    assert services.enqueue_refund(order, "short-one", 1000, "Same shortage").pk == refund.pk
    with pytest.raises(services.PaymentConflict):
        services.enqueue_refund(order, "short-one", 500, "Changed")
    with pytest.raises(services.PaymentConflict):
        services.enqueue_refund(order, "too-much", order.total_paise, "Exceeds capture")

    send = services._send_simulated_refund

    def lose_reply(refund):
        send(refund)
        raise TimeoutError("Synthetic gateway timeout")

    monkeypatch.setattr(services, "_send_simulated_refund", lose_reply)
    services.sweep_payments()
    refund.refresh_from_db()
    assert refund.status == "pending"
    assert SimulatedRefundReceipt.objects.filter(refund=refund).count() == 1
    Refund.objects.filter(pk=refund.pk).update(next_retry_at=timezone.now())
    services.sweep_payments()
    refund.refresh_from_db()
    assert refund.status == "succeeded"
    assert refund.attempt_count == 1
    assert SimulatedRefundReceipt.objects.filter(refund=refund).count() == 1


def test_finance_exception_resolution_requires_actor_and_reason(campaign_order, settings):
    from payments.models import ProviderEvent

    people, client, order = campaign_order
    attempt = client.post(payment_url(order), {}, format="json").json()["payment"]
    mismatch = event(attempt, order, currency="USD")
    assert webhook(mismatch, settings).status_code == 202
    finance = actor(people["finance"])
    assert client.get(FINANCE).status_code == 403
    report = finance.get(FINANCE).json()
    assert report["payments"][0]["payment"]["amount_paise"] == order.total_paise
    failure = report["exceptions"][0]
    resolution = FINANCE + f"events/{failure['id']}/resolve/"
    assert finance.post(resolution, {"reason": ""}, format="json").status_code == 400
    assert finance.post(resolution, {"reason": "Confirmed synthetic mismatch"}, format="json").status_code == 200
    record = ProviderEvent.objects.get(event_id=mismatch["event_id"])
    assert record.resolved_by == people["finance"]
    assert record.resolution_reason == "Confirmed synthetic mismatch"
    assert finance.get(FINANCE).json()["payments"][0]["payment"]["status"] == "pending"


def test_finance_reconciles_gateway_receipts_and_resident_only_sees_status(campaign_order, monkeypatch):
    from payments import services
    from payments.models import Refund

    people, client, order = campaign_order
    url = payment_url(order)
    finance = actor(people["finance"])
    client.post(url, {}, format="json")
    client.post(url + "simulate/", {"scenario": "timeout"}, format="json")
    unmatched = finance.get(FINANCE).json()["payments"][0]
    assert unmatched["gateway_captured_paise"] == order.total_paise
    assert unmatched["captured_paise"] == 0

    services.sweep_payments()
    refund = services.enqueue_refund(order, "order-cancelled", order.total_paise, "Staff audit note " + "x" * 460)
    send = services._send_simulated_refund

    def lose_reply(pending):
        send(pending)
        raise TimeoutError("Synthetic lost refund response")

    monkeypatch.setattr(services, "_send_simulated_refund", lose_reply)
    services.sweep_payments()
    unmatched = finance.get(FINANCE).json()["payments"][0]
    assert unmatched["gateway_refunded_paise"] == order.total_paise
    assert unmatched["refunded_paise"] == 0
    public_refund = client.get(url).json()["refunds"][0]
    assert public_refund["reason"] == "Order cancelled"
    assert public_refund["resolution_reason"] == ""

    Refund.objects.filter(pk=refund.pk).update(next_retry_at=timezone.now())
    services.sweep_payments()
    reconciled = finance.get(FINANCE).json()["payments"][0]
    assert reconciled["gateway_refunded_paise"] == reconciled["refunded_paise"] == order.total_paise


@pytest.mark.django_db(transaction=True)
def test_concurrent_payment_starts_share_the_attempt(campaign_order):
    from payments.models import PaymentAttempt, SimulatedIntent

    people, _, order = campaign_order

    def start():
        response = actor(people["resident"]).post(payment_url(order), {}, format="json")
        return response.status_code, response.json()["payment"]["id"]

    first, second = run_concurrently(start, start)
    assert sorted([first[0], second[0]]) == [200, 201]
    assert first[1] == second[1]
    assert PaymentAttempt.objects.count() == SimulatedIntent.objects.count() == 1


def test_payment_sweep_continues_after_a_failing_step(campaign_order, monkeypatch):
    from payments import services
    from payments.models import PaymentAttempt, SimulatedIntent

    _, client, order = campaign_order
    client.post(payment_url(order), {}, format="json")
    SimulatedIntent.objects.update(status=SimulatedIntent.Status.FAILED)
    PaymentAttempt.objects.update(expires_at=timezone.now() - timedelta(seconds=1))

    def broken(payload):
        raise RuntimeError("provider event failed")

    monkeypatch.setattr(services, "apply_provider_event", broken)
    services.sweep_payments()
    assert PaymentAttempt.objects.get(order=order).status == PaymentAttempt.Status.TIMED_OUT


def test_finance_totals_cover_every_page(campaign_order):
    people, client, order = campaign_order
    finance = actor(people["finance"])
    client.post(payment_url(order), {}, format="json")
    client.post(payment_url(order) + "simulate/", {"scenario": "capture"}, format="json")
    report = finance.get(FINANCE).json()
    assert report["totals"] == {
        "gateway_captured_paise": order.total_paise, "refunded_paise": 0,
        "outstanding_refund_paise": 0, "open_exceptions": 0,
    }
    assert report["next_before"] is None
    first = report["payments"][0]["payment"]
    older = finance.get(FINANCE, {"before": order.payment.pk}).json()
    assert older["payments"] == [] and older["totals"] == report["totals"]
    assert first["status"] == "captured"
    assert finance.get(FINANCE, {"before": "x"}).status_code == 400
