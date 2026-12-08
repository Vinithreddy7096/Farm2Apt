from datetime import timedelta
from time import perf_counter
from unittest.mock import patch

import pytest
from django.contrib.auth.models import Group

from accounts.models import Apartment, ApartmentMembership, CoordinatorAssignment, User
from campaigns.services import sweep_campaigns
from communities.models import DeliveryWindow
from inventory.models import StockLot
from inventory.services import reconcile_lot
from notifications.models import Notification, NotificationPreference
from notifications.services import sweep_notifications
from orders.models import Order
from payments.models import Refund
from payments.services import sweep_payments
from reporting.models import CycleReceipt, PilotCycle
from settlements.services import approve, sync_order
from test_campaigns import create_campaign, payment
from test_checkout import payload, placement, post, shop
from test_fulfillment import _handoff, _quantity, _stage
from test_procurement import actor, pilot, run_concurrently


def second_apartment(first):
    apartment = Apartment.objects.create(name="Synthetic Riverside", pilot_approved=True)
    window = DeliveryWindow.objects.create(
        apartment=apartment, starts_at=first.starts_at + timedelta(minutes=30),
        ends_at=first.ends_at + timedelta(minutes=30), delivery_fee_paise=500,
    )
    resident = User.objects.create_user("riverside-resident")
    ApartmentMembership.objects.create(user=resident, apartment=apartment)
    return window, resident


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("restock", [1, 0], ids=["approved-restock", "quality-rejected"])
def test_second_apartment_shares_stock_without_crossing_handoff_boundaries(shop, restock):
    began = perf_counter()
    people, first, pack, lot_id = shop
    second, other = second_apartment(first)
    coordinators = [
        User.objects.create_user("phase8-coordinator-first"),
        User.objects.create_user("phase8-coordinator-second"),
    ]
    for coordinator, slot in zip(coordinators, (first, second), strict=True):
        CoordinatorAssignment.objects.create(user=coordinator, apartment=slot.apartment)
    NotificationPreference.objects.bulk_create([
        NotificationPreference(user=resident, enabled=True) for resident in (people["resident"], other)
    ])
    driver = User.objects.create_user("phase8-driver", is_staff=True)
    driver.groups.add(Group.objects.create(name="driver"))
    _, campaign_a = create_campaign(shop)
    _, campaign_b = create_campaign((people, second, pack, lot_id))
    finance = actor(people["finance"])
    cycles = [
        PilotCycle.objects.create(campaign_id=campaign["id"], label=f"Synthetic apartment {number}", kind="synthetic",
                                  packing_paise=100, payment_paise=50, delivery_paise=delivery_cost, complaints=0)
        for number, (campaign, delivery_cost) in enumerate(zip((campaign_a, campaign_b), (150, 250), strict=True), start=1)
    ]
    receipt = StockLot.objects.get(pk=lot_id).receipt
    CycleReceipt.objects.create(cycle=cycles[0], receipt=receipt)

    def prepare(resident, slot, campaign):
        client = actor(resident)
        cart = {**payload(slot, pack), "campaign_id": campaign["id"]}
        return placement(client, cart)

    first_request = prepare(people["resident"], first, campaign_a)
    second_request = prepare(other, second, campaign_b)
    for resident in (people["resident"], other):
        catalog = actor(resident).get("/api/v1/catalog/").json()["packs"]
        assert next(row for row in catalog if row["id"] == pack.pk)["available_packs"] == 2
    assert post(actor(people["resident"]), {**payload(second, pack), "campaign_id": campaign_b["id"]},
                quote=True).status_code == 403
    results = run_concurrently(
        lambda: post(actor(people["resident"]), first_request),
        lambda: post(actor(other), second_request),
    )
    assert [result.status_code for result in results] == [201, 201]
    orders = [Order.objects.get(pk=result.json()["id"]) for result in results]
    assert reconcile_lot(lot_id)["reserved"] == 4
    extra = {**payload(first, pack), "campaign_id": campaign_a["id"]}
    refused = post(actor(User.objects.get(username="neighbor")), extra, quote=True)
    assert (refused.status_code, refused.json()["code"]) == (409, "stock_unavailable")

    for resident, result in zip((people["resident"], other), results, strict=True):
        payment(actor(resident), result.json())
    with patch("campaigns.services.timezone.now", return_value=second.starts_at - timedelta(hours=2)):
        assert sweep_campaigns() == 2
    warehouse = actor(people["warehouse"])
    for order in orders:
        assert _stage(warehouse, order, "pick", _quantity(order, 1)).status_code == 200
        assert _stage(warehouse, order, "pack", _quantity(order, 1)).status_code == 200
        assert _stage(warehouse, order, "assign", {"driver_id": driver.pk}).status_code == 200
        assert _stage(warehouse, order, "dispatch").status_code == 200
    for coordinator, order in zip(coordinators, orders, strict=True):
        stops = actor(coordinator).get("/api/v1/coordinator/handoffs/").json()["stops"]
        assert [row["order_id"] for row in stops] == [order.pk]
    with patch("fulfillment.services.timezone.now", return_value=second.starts_at):
        assert _handoff(actor(driver), orders[0], outcome="delivered", proof="Synthetic collection").status_code == 200
        assert _handoff(actor(driver), orders[1], outcome="failed", proof="Synthetic missed collection").status_code == 200
    assert reconcile_lot(lot_id)["on_hand"] == 0
    returned = _stage(warehouse, orders[1], "returns", {
        "order_line_id": orders[1].items.get().pk, "returned_quantity": 1,
        "restock_quantity": restock, "reason": "Synthetic quality inspection",
    })
    assert returned.status_code == 200, returned.data
    assert reconcile_lot(lot_id)["on_hand"] == 2 * restock
    assert reconcile_lot(lot_id)["reserved"] == 0
    sweep_payments()
    sweep_notifications()
    assert Refund.objects.get(payment__order=orders[1], status="succeeded").amount_paise == 18500
    notice_counts = [Notification.objects.filter(order=order, status="sent").count() for order in orders]
    assert all(count >= 3 for count in notice_counts)
    draft = sync_order(receipt.order_id).get()
    approve(draft.pk, people["finance"])
    reports = [finance.get(f"/api/v1/staff/pilot-report/?cycle_id={cycle.pk}").json() for cycle in cycles]
    assert [report["apartment"]["id"] for report in reports] == [first.apartment_id, second.apartment_id]
    assert [report["orders"] for report in reports] == [1, 1]
    assert [report["contribution"]["net_revenue_paise"] for report in reports] == [18500, 0]
    assert all(report["contribution"]["provisional"] for report in reports)
    assert all(report["contribution"]["per_completed_order_paise"] is None for report in reports)
    delivery_costs = [report["contribution"]["costs_paise"]["delivery"] for report in reports]
    assert delivery_costs == [150, 250]
    assert sum(delivery_costs) == 400
    assert reports[0]["reconciliation"]["shared_receipt_ids"] == [receipt.pk]
    assert reports[1]["reconciliation"]["unlinked_receipt_ids"] == [receipt.pk]
    assert reports[0]["reconciliation"]["unpaid_paise"] == 18000
    assert reports[0]["reconciliation"]["variance_paise"] == 0
    assert reports[0]["wastage"][0]["numerator"] == 1 + 2 * (1 - restock)
    assert reports[1]["wastage"] == []
    print({"fixture_seconds": round(perf_counter() - began, 2), "apartments": [first.apartment_id, second.apartment_id],
           "cycles": [cycle.pk for cycle in cycles], "orders": [order.pk for order in orders], "lot": lot_id,
           "delivered_packs": 1, "failed_handoffs": 1, "refund_paise": 18500, "notices": notice_counts,
           "restocked_kg": 2 * restock, "approved_unpaid_paise": 18000})


@pytest.mark.django_db(transaction=True)
def test_three_prequoted_placements_contend_across_two_campaigns(shop):
    people, first, pack, lot_id = shop
    second, other = second_apartment(first)
    _, first_campaign = create_campaign(shop)
    _, second_campaign = create_campaign((people, second, pack, lot_id))
    entrants = (
        (people["resident"], first, first_campaign),
        (User.objects.get(username="neighbor"), first, first_campaign),
        (other, second, second_campaign),
    )

    def prepare(resident, slot, campaign):
        body = placement(actor(resident), {**payload(slot, pack), "campaign_id": campaign["id"]})
        return lambda: post(actor(resident), body)

    responses = run_concurrently(*(prepare(*entrant) for entrant in entrants))
    assert sorted(response.status_code for response in responses) == [201, 201, 409]
    assert next(response.json()["code"] for response in responses if response.status_code == 409) == "stock_unavailable"
    assert Order.objects.count() == 2
    assert StockLot.objects.get(pk=lot_id).reservations.filter(state="active").count() == 2
    assert reconcile_lot(lot_id)["reserved"] == 4
