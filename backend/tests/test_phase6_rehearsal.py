from datetime import timedelta
from unittest.mock import patch

import pytest
from django.contrib.auth.models import Group

from accounts.models import User
from inventory.models import StockLot
from inventory.services import reconcile_lot
from notifications.models import Notification, NotificationPreference
from notifications.services import sweep_notifications
from orders.models import Order
from payments.models import Refund
from payments.services import sweep_payments
from reporting.models import CycleReceipt, PilotCycle
from test_campaigns import STAFF, create_campaign, payment, place_campaign
from test_checkout import shop
from test_fulfillment import _handoff, _quantity, _stage
from test_procurement import actor, pilot


@pytest.mark.django_db
@pytest.mark.parametrize("minimum", [1, 2], ids=["successful-handoff", "minimum-missed"])
def test_synthetic_buying_cycle(shop, minimum):
    people, window, _, lot_id = shop
    lot = StockLot.objects.select_related("receipt__order").get(pk=lot_id)
    NotificationPreference.objects.create(user=people["resident"], enabled=True)
    staff, campaign = create_campaign(shop, minimum=minimum)
    cycle = PilotCycle.objects.create(
        campaign_id=campaign["id"], label=f"Synthetic rehearsal {minimum}",
        kind=PilotCycle.Kind.SYNTHETIC, packing_paise=100, payment_paise=50, delivery_paise=500, complaints=0,
    )
    CycleReceipt.objects.create(cycle=cycle, receipt=lot.receipt)
    buyer, order_data, _ = place_campaign(shop, campaign)
    payment(buyer, order_data)
    with patch("campaigns.services.timezone.now", return_value=window.starts_at - timedelta(hours=2)):
        response = staff.post(f"{STAFF}{campaign['id']}/close/", {}, format="json")
    assert response.status_code == 200, response.data
    order = Order.objects.get(pk=order_data["id"])
    finance = actor(people["finance"])
    if minimum == 1:
        assert response.json()["state"] == "qualified"
        driver = User.objects.create_user("synthetic-driver", is_staff=True)
        driver.groups.add(Group.objects.create(name="driver"))
        warehouse = actor(people["warehouse"])
        assert _stage(warehouse, order, "pick", _quantity(order, 1)).status_code == 200
        assert _stage(warehouse, order, "pack", _quantity(order, 1)).status_code == 200
        assert _stage(warehouse, order, "assign", {"driver_id": driver.pk}).status_code == 200
        assert _stage(warehouse, order, "dispatch").status_code == 200
        with patch("fulfillment.services.timezone.now", return_value=window.starts_at):
            assert _handoff(actor(driver), order, outcome="delivered", proof="Synthetic handoff").status_code == 200
        queue = "/api/v1/staff/settlements/"
        synced = finance.post(f"{queue}purchase-orders/{lot.receipt.order_id}/sync/")
        assert synced.status_code == 200, synced.data
        draft = synced.json()[0]
        assert draft["total_paise"] == 18000
        address = f"{queue}{draft['id']}/"
        assert finance.post(address + "approve/").json()["status"] == "approved"
        assert finance.post(address + "payout/", {"reference": "SIM-CYCLE-1"}).json()["status"] == "paid"
        assert actor(people["farmer"]).get("/api/v1/supplier/settlements/").json()[0]["total_paise"] == 18000
    else:
        assert response.json()["state"] == "missed"
        assert order.status == "cancelled"
        sweep_payments()
        refund = Refund.objects.get(payment__order=order)
        assert refund.status == "succeeded"
        assert refund.amount_paise == order.total_paise
    sweep_notifications()
    assert Notification.objects.filter(order=order, status="sent").exists()
    assert reconcile_lot(lot_id)["reserved"] == 0
    report = finance.get(f"/api/v1/staff/pilot-report/?cycle_id={cycle.pk}").json()
    assert report["orders"] == 1
    assert report["captured_before_cutoff"] == 1
    assert report["fill"][0]["numerator"] == (1 if minimum == 1 else 0)
    assert report["reconciliation"]["unmatched_refunds"] == 0
    assert report["reconciliation"]["variance_paise"] == (0 if minimum == 1 else -18000)
    assert report["contribution"]["net_revenue_paise"] == (order.total_paise if minimum == 1 else 0)
    if minimum == 2:
        queued = finance.post(f"/api/v1/staff/settlements/purchase-orders/{lot.receipt.order_id}/sync/")
        draft = queued.json()[0]
        assert draft["total_paise"] == 18000
        assert finance.post(f"/api/v1/staff/settlements/{draft['id']}/approve/").status_code == 200
        report = finance.get(f"/api/v1/staff/pilot-report/?cycle_id={cycle.pk}").json()
        assert report["reconciliation"]["variance_paise"] == 0
        assert report["reconciliation"]["unpaid_paise"] == 18000
    print({
        "cycle": cycle.pk, "campaign": campaign["id"], "order": order.pk, "lot": lot_id,
        "scenario": response.json()["state"], "orders": report["orders"], "fill": report["fill"][0]["numerator"],
        "refund_paise": 0 if minimum == 1 else refund.amount_paise,
        "notices": Notification.objects.filter(order=order, status="sent").count(),
        "settlement_variance_paise": report["reconciliation"]["variance_paise"],
        "unpaid_paise": report["reconciliation"]["unpaid_paise"],
    })
