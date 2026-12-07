"""Approved pilot policy: failed handoffs and returns, resident cutoff, and qualified campaign cancellation."""
from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

import pytest
from django.utils import timezone

from accounts.models import User
from inventory.models import Movement, StockLot
from test_campaigns import STAFF, create_campaign, payment, place_campaign
from test_checkout import payload, placement, post, shop
from test_fulfillment import _handoff, _pack_and_assign, _stage, qualified_order
from test_procurement import actor, pilot, run_concurrently


pytestmark = pytest.mark.django_db
STAFF_ORDERS = "/api/v1/staff/resident-orders/"
RETURNS = "/api/v1/staff/fulfillment/{}/returns/"


def _available(lot_id):
    return StockLot.objects.get(pk=lot_id).available


def _refunds(order):
    from payments.models import Refund
    return list(Refund.objects.filter(payment__order=order).order_by("pk").values_list("reason", "amount_paise"))


def _fail(people, order, packed):
    warehouse = _pack_and_assign(people, order, packed)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    response = _handoff(actor(people["driver-assigned"]), order, outcome="failed", proof="Nobody collected")
    assert response.status_code == 200, response.data
    return warehouse


def _return(client, order, returned, restocked, reason="Quality checked at the hub"):
    return client.post(RETURNS.format(order.pk), {
        "order_line_id": order.items.get().pk, "returned_quantity": returned,
        "restock_quantity": restocked, "reason": reason,
    }, format="json")


# 1. Failed handoff keeps stock out of sellable inventory


def test_failed_handoff_after_partial_refund_refunds_only_the_rest_and_keeps_stock(qualified_order):
    from fulfillment.models import Fulfillment, FulfillmentEvent, StockReturn
    from payments.services import sweep_payments

    people, order, lot_id = qualified_order
    warehouse = _pack_and_assign(people, order, 1)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    sweep_payments()  # The short-shipment refund completes before the handoff fails.
    available = _available(lot_id)

    driver = actor(people["driver-assigned"])
    for _ in range(2):
        assert _handoff(driver, order, outcome="failed", proof="Nobody collected").status_code == 200
    assert _refunds(order) == [("Short shipment", 18000), ("Failed handoff", order.total_paise - 18000)]
    assert Fulfillment.objects.get(pk=order.pk).refund_paise == order.total_paise
    assert _available(lot_id) == available
    assert FulfillmentEvent.objects.filter(fulfillment_id=order.pk, action="failed").count() == 1

    pending = StockReturn.objects.get()
    assert (pending.lot_id, pending.dispatched_quantity, pending.state) == (lot_id, Decimal("2"), "awaiting")
    failure = FulfillmentEvent.objects.get(fulfillment_id=order.pk, action="failed")
    assert failure.details["stock"] == [{
        "order_line_id": order.items.get().pk, "lot_id": lot_id, "quantity": "2.000", "disposition": "awaiting_return",
    }]


def test_failed_handoff_counts_pending_refund_intents(qualified_order):
    from payments.services import enqueue_refund

    people, order, _ = qualified_order
    # A goodwill refund is still pending with the provider when the handoff fails.
    enqueue_refund(order, "support-goodwill", 1000, "Goodwill credit")
    _fail(people, order, 2)
    assert _refunds(order) == [("Goodwill credit", 1000), ("Failed handoff", order.total_paise - 1000)]


def test_approved_return_restocks_once_with_an_audited_movement(qualified_order):
    from fulfillment.models import StockReturn

    people, order, lot_id = qualified_order
    warehouse = _fail(people, order, 2)
    before = _available(lot_id)
    for _ in range(2):
        response = _return(warehouse, order, 2, 1)
        assert response.status_code == 200, response.data
    assert _available(lot_id) == before + 2  # One pack of two units.
    restock = Movement.objects.get(lot_id=lot_id, action="return_restock")
    assert (restock.on_hand_delta, restock.actor, restock.reason) == (
        Decimal("2"), people["warehouse"], "Quality checked at the hub",
    )
    decided = StockReturn.objects.get()
    assert (decided.state, decided.returned_quantity, decided.restocked_quantity) == (
        "restocked", Decimal("4"), Decimal("2"),
    )
    assert decided.decided_by == people["warehouse"] and decided.decided_at
    assert _return(warehouse, order, 2, 2).status_code == 409


def test_return_quantities_are_bounded_by_dispatch_and_acceptance(qualified_order):
    people, order, lot_id = qualified_order
    warehouse = _fail(people, order, 1)
    assert _return(warehouse, order, 2, 0).status_code == 400  # Only one pack left the hub.
    assert _return(warehouse, order, 1, 2).status_code == 400  # Restock cannot exceed what came back.
    assert _return(warehouse, order, 1, 1, reason="").status_code == 400
    assert Movement.objects.filter(lot_id=lot_id, action="return_restock").count() == 0


def test_rejected_and_restricted_returns_stay_unavailable(qualified_order):
    from fulfillment.models import StockReturn
    from inventory.services import restrict_lot

    people, order, lot_id = qualified_order
    warehouse = _fail(people, order, 2)
    restrict_lot(lot_id, people["warehouse"], "Recall rehearsal")
    assert _return(warehouse, order, 2, 1).status_code == 409
    rejected = _return(warehouse, order, 2, 0, reason="Bruised in transit")
    assert rejected.status_code == 200, rejected.data
    assert StockReturn.objects.get().state == "rejected"
    assert Movement.objects.filter(lot_id=lot_id, action="return_restock").count() == 0
    assert StockLot.objects.get(pk=lot_id).on_hand == 0


def test_only_warehouse_staff_decide_returns_for_failed_handoffs(qualified_order):
    people, order, _ = qualified_order
    warehouse = _pack_and_assign(people, order, 2)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    assert _return(warehouse, order, 2, 1).status_code == 409  # Nothing has come back yet.
    assert _handoff(actor(people["driver-assigned"]), order, outcome="failed", proof="Gate closed").status_code == 200
    for role in ("driver-assigned", "resident", "procurement"):
        assert _return(actor(people[role]), order, 2, 1).status_code == 403


# 2. Resident self-service cancellation closes at cutoff


def _cutoff(shop):
    return shop[1].starts_at - timedelta(hours=2)


def _cancel_own(client, order, reason=None):
    return client.post(f"/api/v1/orders/{order['id']}/cancel/", {} if reason is None else {"reason": reason}, format="json")


def test_resident_cancels_before_cutoff_and_replays_return_the_same_result(shop):
    from orders.models import Order
    from payments.models import Refund

    _, campaign = create_campaign(shop)
    resident, order, _ = place_campaign(shop, campaign)
    payment(resident, order)
    listed = resident.get(f"/api/v1/orders/{order['id']}/").json()
    assert listed["cancellation"] == {
        "self_service_until": campaign["cutoff_at"], "self_service_available": True, "cancelled_by": None,
    }
    cancelled = _cancel_own(resident, order, "Travelling that week")
    assert cancelled.status_code == 200, cancelled.data
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["cancellation"]["cancelled_by"] == "resident"
    assert StockLot.objects.get(pk=shop[3]).reserved == 0
    with patch("orders.services.timezone.now", return_value=_cutoff(shop) + timedelta(hours=1)):
        replay = _cancel_own(resident, order, "Travelling that week")
    assert replay.status_code == 200
    assert replay.json() == cancelled.json()
    assert _cancel_own(resident, order, "A different reason").status_code == 409
    assert Refund.objects.get(payment__order_id=order["id"]).amount_paise == order["total_paise"]
    assert Order.objects.get(pk=order["id"]).cancelled_by == shop[0]["resident"]


@pytest.mark.parametrize("offset", [timedelta(0), timedelta(minutes=5)])
def test_self_service_closes_exactly_at_cutoff_even_before_the_cutoff_job(shop, offset):
    from campaigns.models import Campaign

    _, campaign = create_campaign(shop)
    resident, order, _ = place_campaign(shop, campaign)
    with patch("orders.services.timezone.now", return_value=_cutoff(shop) + offset), \
            patch("orders.serializers.timezone.now", return_value=_cutoff(shop) + offset):
        assert resident.get(f"/api/v1/orders/{order['id']}/").json()["cancellation"]["self_service_available"] is False
        response = _cancel_own(resident, order)
    assert response.status_code == 409
    assert response.json()["code"] == "cancellation_closed"
    assert Campaign.objects.get(pk=campaign["id"]).state == "open"  # The cutoff sweep has not run.
    assert resident.get(f"/api/v1/orders/{order['id']}/").json()["status"] == "staged"


def test_regular_checkout_orders_have_no_self_service_cancellation(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    placed = post(resident, placement(resident, payload(window, pack)))
    assert placed.status_code == 201
    assert placed.json()["cancellation"]["self_service_available"] is False
    denied = _cancel_own(resident, placed.json())
    assert denied.status_code == 409
    assert denied.json()["code"] == "self_service_unavailable"


def test_self_service_is_owner_only(shop):
    people, _, _, _ = shop
    _, campaign = create_campaign(shop)
    _, order, _ = place_campaign(shop, campaign)
    assert _cancel_own(actor(User.objects.get(username="neighbor")), order).status_code == 404
    assert _cancel_own(actor(people["procurement"]), order).status_code == 404
    assert _cancel_own(actor(people["resident"]), {"id": 999999}).status_code == 404


def test_support_exception_after_cutoff_before_dispatch_is_audited_once(qualified_order):
    from orders.models import Order
    from inventory.models import Reservation

    people, order, lot_id = qualified_order
    support = actor(people["procurement"])
    for role in ("warehouse", "resident", "finance"):
        assert actor(people[role]).post(f"{STAFF_ORDERS}{order.pk}/cancel/", {"reason": "x"}, format="json").status_code == 403
    assert support.post(f"{STAFF_ORDERS}{order.pk}/cancel/", {}, format="json").status_code == 400
    for _ in range(2):
        response = support.post(f"{STAFF_ORDERS}{order.pk}/cancel/", {"reason": "Resident hospitalised"}, format="json")
        assert response.status_code == 200, response.data
    live = Order.objects.get(pk=order.pk)
    assert (live.status, live.cancelled_by, live.cancellation_reason) == (
        "cancelled", people["procurement"], "Resident hospitalised",
    )
    assert live.cancelled_at is not None
    assert _refunds(order) == [("Resident hospitalised", order.total_paise)]
    assert Reservation.objects.get(order_line__order=order).state == "released"
    assert Movement.objects.filter(lot_id=lot_id, action="release").count() == 1
    assert response.json()["cancellation"]["cancelled_by"] == "support"


def test_support_cannot_cancel_after_dispatch(qualified_order):
    people, order, _ = qualified_order
    warehouse = _pack_and_assign(people, order, 2)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    response = actor(people["procurement"]).post(f"{STAFF_ORDERS}{order.pk}/cancel/", {"reason": "Late"}, format="json")
    assert response.status_code == 409
    assert response.json()["code"] == "already_dispatched"
    assert _refunds(order) == []


# 3. Staff can cancel a qualified campaign before dispatch


def _cancel_campaign(client, order, reason="Supplier crop failure"):
    data = {} if reason is None else {"reason": reason}
    return client.post(f"{STAFF}{order.campaign_id}/cancel/", data, format="json")


def test_qualified_campaign_cancellation_preserves_the_qualification_record(qualified_order, settings):
    from campaigns.models import Campaign, CampaignCancellation
    from notifications.models import Notification, NotificationPreference
    from orders.models import Order

    people, order, lot_id = qualified_order
    settings.NOTIFICATION_SIMULATION_ENABLED = True
    NotificationPreference.objects.create(user=order.resident, enabled=True)
    warehouse = actor(people["warehouse"])
    assert _stage(warehouse, order, "pick", {"items": [{"order_line_id": order.items.get().pk, "quantity": 2}]}).status_code == 200
    qualified = Campaign.objects.get(pk=order.campaign_id)
    staff = actor(people["procurement"])
    assert _cancel_campaign(actor(people["warehouse"]), order).status_code == 403
    assert _cancel_campaign(staff, order, reason=None).status_code == 400
    for _ in range(2):
        response = _cancel_campaign(staff, order)
        assert response.status_code == 200, response.data
        assert response.json()["state"] == "cancelled"

    record = CampaignCancellation.objects.get()
    assert (record.campaign_id, record.prior_state, record.actor, record.reason) == (
        order.campaign_id, "qualified", people["procurement"], "Supplier crop failure",
    )
    assert record.created_at and record.prior_closed_at == qualified.closed_at
    assert record.prior_captured_at_close == qualified.captured_at_close
    campaign = Campaign.objects.get(pk=order.campaign_id)
    assert (campaign.closed_at, campaign.captured_at_close) == (qualified.closed_at, qualified.captured_at_close)
    live = Order.objects.get(pk=order.pk)
    assert live.status == "cancelled" and live.qualified_at == order.qualified_at
    resident_view = actor(order.resident).get(f"/api/v1/orders/{order.pk}/").json()
    assert resident_view["cancellation"]["cancelled_by"] == "campaign"
    assert _refunds(order) == [("Supplier crop failure", order.total_paise)]
    assert StockLot.objects.get(pk=lot_id).reserved == 0
    assert Notification.objects.filter(order=order, event="campaign_cancelled").count() == 1
    assert _stage(warehouse, order, "dispatch").status_code == 409
    assert warehouse.get("/api/v1/staff/fulfillment/").json()["orders"] == []


def test_dispatched_order_blocks_campaign_wide_cancellation(qualified_order):
    from campaigns.models import CampaignCancellation

    people, order, lot_id = qualified_order
    warehouse = _pack_and_assign(people, order, 2)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    response = _cancel_campaign(actor(people["procurement"]), order)
    assert response.status_code == 409
    assert CampaignCancellation.objects.count() == 0
    assert _refunds(order) == []
    assert StockLot.objects.get(pk=lot_id).on_hand == 0
    assert _handoff(actor(people["driver-assigned"]), order, outcome="delivered", proof="Handed over").status_code == 200


def test_late_capture_after_qualified_cancellation_is_refunded_without_reopening(shop):
    from campaigns.models import Campaign
    from payments.models import Refund

    staff, campaign = create_campaign(shop, minimum=1, capacity=3)
    paid_client, paid, _ = place_campaign(shop, campaign)
    payment(paid_client, paid)
    late_client, late, _ = place_campaign(shop, campaign, username="neighbor")
    path = f"/api/v1/orders/{late['id']}/payment/"
    assert late_client.post(path, {}, format="json").status_code in {200, 201}
    with patch("campaigns.services.timezone.now", return_value=_cutoff(shop)):
        assert staff.post(f"{STAFF}{campaign['id']}/close/", {}, format="json").json()["state"] == "qualified"
    cancelled = staff.post(f"{STAFF}{campaign['id']}/cancel/", {"reason": "Hub flooded"}, format="json")
    assert cancelled.status_code == 200, cancelled.data
    assert late_client.post(path + "simulate/", {"scenario": "capture"}, format="json").status_code == 200
    assert Campaign.objects.get(pk=campaign["id"]).state == "cancelled"
    assert Refund.objects.filter(payment__order_id=late["id"]).count() == 1
    assert Refund.objects.filter(payment__order_id=paid["id"]).count() == 1


@pytest.mark.django_db(transaction=True)
def test_dispatch_racing_campaign_cancellation_has_one_consistent_winner(qualified_order):
    from campaigns.models import Campaign
    from fulfillment.models import Fulfillment
    from inventory.services import reconcile_lot

    people, order, lot_id = qualified_order
    _pack_and_assign(people, order, 2)

    def dispatch():
        return _stage(actor(people["warehouse"]), order, "dispatch").status_code

    def cancel():
        return _cancel_campaign(actor(people["procurement"]), order).status_code

    results = run_concurrently(dispatch, cancel)
    assert sorted(results) == [200, 409]
    balances = reconcile_lot(lot_id)
    if Campaign.objects.get(pk=order.campaign_id).state == "cancelled":
        assert Fulfillment.objects.get(pk=order.pk).state == "packed"
        assert balances["on_hand"] == Decimal("4") and balances["reserved"] == Decimal("0")
        assert _refunds(order) == [("Supplier crop failure", order.total_paise)]
    else:
        assert Fulfillment.objects.get(pk=order.pk).state == "dispatched"
        assert balances["on_hand"] == Decimal("0")
        assert _refunds(order) == []
