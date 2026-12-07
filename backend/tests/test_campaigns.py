from datetime import timedelta
from unittest.mock import patch

import pytest
from django.utils import timezone

from accounts.models import Apartment, ApartmentMembership, User
from inventory.models import StockLot
from test_checkout import payload, placement, post, shop
from test_procurement import actor, pilot, run_concurrently


pytestmark = pytest.mark.django_db
CAMPAIGNS = "/api/v1/campaigns/"
STAFF = "/api/v1/staff/campaigns/"


def test_campaigns_are_not_public():
    from rest_framework.test import APIClient
    assert APIClient().get(CAMPAIGNS).status_code == 403


def campaign_request(window, minimum=1, capacity=2):
    return {
        "apartment_id": window.apartment_id,
        "window_id": window.pk,
        "minimum_orders": minimum,
        "capacity_orders": capacity,
        "cutoff_at": (window.starts_at - timedelta(hours=2)).isoformat(),
    }


def create_campaign(ship, *, minimum=1, capacity=2, opened=True):
    people, window, _, _ = ship
    client = actor(people["procurement"])
    result = client.post(STAFF, campaign_request(window, minimum, capacity), format="json")
    assert result.status_code == 201, result.data
    campaign = result.json()
    if opened:
        result = client.post(f"{STAFF}{campaign['id']}/open/", {}, format="json")
        assert result.status_code == 200, result.data
        campaign = result.json()
    return client, campaign


def place_campaign(ship, campaign, username="resident"):
    people, window, pack, _ = ship
    user = people["resident"] if username == "resident" else User.objects.get(username=username)
    client = actor(user)
    cart = {**payload(window, pack), "campaign_id": campaign["id"]}
    submitted = placement(client, cart)
    result = post(client, submitted)
    assert result.status_code == 201, result.data
    return client, result.json(), submitted


def test_draft_and_cross_apartment_scope_and_quote_terms(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    farmer = actor(people["farmer"])
    assert farmer.post(STAFF, campaign_request(window), format="json").status_code == 403
    staff, campaign = create_campaign(shop, opened=False)
    assert resident.get(CAMPAIGNS).json()["campaigns"] == []
    url = f"{STAFF}{campaign['id']}/open/"
    assert staff.post(url, {}, format="json").status_code == 200
    assert len(resident.get(CAMPAIGNS).json()["campaigns"]) == 1
    elsewhere = Apartment.objects.create(name="Other", pilot_approved=True)
    ApartmentMembership.objects.filter(user=User.objects.get(username="neighbor")).update(apartment=elsewhere)
    outsider = actor(User.objects.get(username="neighbor"))
    cart = {**payload(window, pack), "campaign_id": campaign["id"]}
    assert outsider.get(CAMPAIGNS).json()["campaigns"] == []
    assert post(outsider, cart, quote=True).status_code == 403
    q = post(resident, cart, quote=True).json()
    assert q["campaign"]["minimum_orders"] == 1
    assert q["campaign"]["capacity_orders"] == 2
    pack.price_paise += 500
    pack.save(update_fields=["price_paise"])
    changed = post(resident, {**cart, "quote_version": q["quote_version"], "request_key": "93bed434-8622-4d26-b837-0ada2140af47"})
    assert changed.status_code == 409
    assert changed.json()["code"] == "quote_changed"
    assert changed.json()["quote"]["campaign_id"] == campaign["id"]


@pytest.mark.django_db(transaction=True)
def test_capacity_counts_pending_commitments_across_residents(shop):
    people, window, pack, lot_id = shop
    _, campaign = create_campaign(shop, capacity=1)
    residents = [people["resident"], User.objects.get(username="neighbor")]
    cart = {**payload(window, pack), "campaign_id": campaign["id"]}
    payloads = [placement(actor(user), cart) for user in residents]
    def submit(user, body):
        return lambda: post(actor(user), body).status_code
    assert sorted(run_concurrently(*[submit(user, body) for user, body in zip(residents, payloads, strict=True)])) == [201, 409]
    assert StockLot.objects.get(pk=lot_id).reserved == 2


def test_legacy_checkout_cannot_bypass_a_published_campaign(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    legacy_request = placement(resident, payload(window, pack))
    assert post(resident, legacy_request).status_code == 201
    create_campaign(shop)
    assert post(resident, legacy_request).status_code == 200
    unavailable = post(resident, payload(window, pack), quote=True)
    assert unavailable.status_code == 409
    assert unavailable.json()["code"] == "campaign_required"


def payment(client, order):
    path = f"/api/v1/orders/{order['id']}/payment/"
    assert client.post(path, {}, format="json").status_code in {200, 201}
    response = client.post(path + "simulate/", {"scenario": "capture"}, format="json")
    assert response.status_code == 200, response.data


@pytest.mark.parametrize(("minimum", "state", "reserved"), [(1, "qualified", 2), (2, "missed", 0)])
def test_cutoff_is_replay_safe_and_preserves_financial_outcome(shop, minimum, state, reserved):
    from orders.models import Order
    from payments.models import Refund
    staff, campaign = create_campaign(shop, minimum=minimum)
    resident, order, request = place_campaign(shop, campaign)
    payment(resident, order)
    assert staff.post(f"{STAFF}{campaign['id']}/close/", {}, format="json").status_code == 409
    cutoff = shop[1].starts_at - timedelta(hours=2)
    with patch("campaigns.services.timezone.now", return_value=cutoff):
        result = staff.post(f"{STAFF}{campaign['id']}/close/", {}, format="json")
        assert result.status_code == 200, result.data
        assert result.json()["state"] == state
        assert staff.post(f"{STAFF}{campaign['id']}/close/", {}, format="json").json() == result.json()
    live = Order.objects.get(pk=order["id"])
    assert (live.qualified_at is not None) == (state == "qualified")
    assert StockLot.objects.get(pk=shop[3]).reserved == reserved
    replay = post(resident, request)
    assert replay.status_code == 200
    assert replay.json()["status"] == ("staged" if state == "qualified" else "cancelled")
    if state == "missed":
        refund = Refund.objects.get(payment__order=live)
        assert refund.amount_paise == order["total_paise"]
    else:
        assert Refund.objects.count() == 0


def test_paid_order_loses_qualification_when_membership_is_revoked(shop):
    from payments.models import Refund
    staff, campaign = create_campaign(shop)
    resident, order, _ = place_campaign(shop, campaign)
    payment(resident, order)
    ApartmentMembership.objects.filter(user=shop[0]["resident"]).update(active=False)
    with patch("campaigns.services.timezone.now", return_value=shop[1].starts_at - timedelta(hours=2)):
        decision = staff.post(f"{STAFF}{campaign['id']}/close/", {}, format="json")
    assert decision.status_code == 200
    assert decision.json()["state"] == "missed"
    assert Refund.objects.get(payment__order_id=order["id"]).amount_paise == order["total_paise"]


@pytest.mark.django_db(transaction=True)
def test_capture_racing_cutoff_cannot_reopen_campaign(shop):
    from payments.models import PaymentAttempt, Refund
    staff, campaign = create_campaign(shop)
    resident, order, _ = place_campaign(shop, campaign)
    path = f"/api/v1/orders/{order['id']}/payment/"
    assert resident.post(path, {}, format="json").status_code in {200, 201}
    people, window, _, lot_id = shop

    def close():
        return actor(people["procurement"]).post(f"{STAFF}{campaign['id']}/close/", {}, format="json")

    def capture():
        return actor(people["resident"]).post(path + "simulate/", {"scenario": "capture"}, format="json")

    with patch("campaigns.services.timezone.now", return_value=window.starts_at - timedelta(hours=2)):
        close_result, capture_result = run_concurrently(close, capture)
    assert close_result.status_code == capture_result.status_code == 200
    assert close_result.json()["state"] == "missed"
    assert not PaymentAttempt.objects.get(order_id=order["id"]).eligible_for_qualification
    assert Refund.objects.get(payment__order_id=order["id"]).amount_paise == order["total_paise"]
    assert StockLot.objects.get(pk=lot_id).reserved == 0


def test_cancelled_campaign_returns_window_to_regular_checkout(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    staff, campaign = create_campaign(shop)
    assert post(resident, payload(window, pack), quote=True).json()["code"] == "campaign_required"
    cancelled = staff.post(f"{STAFF}{campaign['id']}/cancel/", {"reason": "Supplier withdrew"}, format="json")
    assert cancelled.status_code == 200, cancelled.data
    assert post(resident, payload(window, pack), quote=True).status_code == 200


def test_qualified_campaign_keeps_its_window_closed_to_regular_checkout(shop):
    from campaigns.models import Campaign

    people, window, pack, _ = shop
    _, campaign = create_campaign(shop)
    Campaign.objects.filter(pk=campaign["id"]).update(state=Campaign.State.QUALIFIED)
    response = post(actor(people["resident"]), payload(window, pack), quote=True)
    assert response.status_code == 409
    assert response.json()["code"] == "campaign_unavailable"


def test_campaign_cannot_open_where_payments_are_unavailable(shop, settings):
    settings.PAYMENT_SIMULATION_ENABLED = False
    client, campaign = create_campaign(shop, opened=False)
    assert client.post(f"{STAFF}{campaign['id']}/open/", {}, format="json").status_code == 409
    people, window, pack, _ = shop
    assert post(actor(people["resident"]), payload(window, pack), quote=True).status_code == 200


def test_failing_cutoff_does_not_stop_the_sweep(shop):
    from campaigns.models import Campaign
    from campaigns.services import sweep_campaigns

    _, campaign = create_campaign(shop)
    Campaign.objects.filter(pk=campaign["id"]).update(cutoff_at=timezone.now() - timedelta(minutes=1))
    with patch("campaigns.services.decide_campaign", side_effect=RuntimeError("cutoff failed")) as decide:
        assert sweep_campaigns() == 0
    decide.assert_called_once_with(campaign["id"])
