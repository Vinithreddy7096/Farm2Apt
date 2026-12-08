from datetime import timedelta
from decimal import Decimal
from uuid import uuid4

import pytest

from campaigns.models import Campaign
from inventory.models import StockLot
from inventory.services import waste_stock
from payments.services import sweep_payments
from reporting.models import CycleReceipt, PilotCycle
from settlements.services import approve, sync_order
from test_checkout import shop
from test_fulfillment import _handoff, _pack_and_assign, _stage, qualified_order
from test_procurement import actor, pilot

URL = "/api/v1/staff/pilot-report/"


@pytest.mark.django_db
def test_economics_discloses_source_totals_and_apartment_scope(qualified_order):
    people, order, lot_id = qualified_order
    receipt = StockLot.objects.get(pk=lot_id).receipt
    settlement = sync_order(receipt.order_id).get()
    approve(settlement.pk, people["finance"])
    cycle = PilotCycle.objects.create(
        campaign=order.campaign, label="Synthetic partial delivery", kind="synthetic",
        packing_paise=100, payment_paise=50, delivery_paise=500,
    )
    CycleReceipt.objects.create(cycle=cycle, receipt=receipt)
    warehouse = _pack_and_assign(people, order, 1)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    assert _handoff(actor(people["driver-assigned"]), order, outcome="delivered", proof="Synthetic").status_code == 200
    sweep_payments()
    waste_stock(lot_id, Decimal("0.500"), uuid4(), people["warehouse"], "Synthetic spoilage")
    finance = actor(people["finance"])
    result = finance.get(f"{URL}?cycle_id={cycle.pk}&apartment_id={order.apartment_id}&kind=synthetic")
    assert result.status_code == 200
    data = result.json()
    assert data["apartment"] == {"id": order.apartment_id, "name": order.apartment.name}
    assert data["contribution"]["captured_paise"] == 36500
    assert data["contribution"]["successful_refunds_paise"] == 18000
    assert data["contribution"]["net_revenue_paise"] == 18500
    assert data["contribution"]["costs_paise"] == {"procurement": 18000, "packing": 100, "payment": 50, "delivery": 500}
    assert data["contribution"]["per_completed_order_paise"] == -150
    assert data["wastage"][0]["numerator"] == 1.5
    assert data["wastage"][0]["denominator"] == 6.0
    assert not data["contribution"]["provisional"]
    assert data["reconciliation"]["unpaid_paise"] == 18000
    assert finance.get(f"{URL}?cycle_id={cycle.pk}&apartment_id={order.apartment_id + 1000}").status_code == 404
    assert finance.get(f"{URL}?cycle_id={cycle.pk}&kind=real").status_code == 404
    assert finance.get(f"{URL}?apartment_id={order.apartment_id + 1000}").json()["cycles"] == []
    assert actor(people["coordinator"]).get(f"{URL}?cycle_id={cycle.pk}").status_code == 403

    other = Campaign.objects.create(
        apartment=order.apartment, window=order.window, minimum_orders=1, capacity_orders=1,
        cutoff_at=order.campaign.cutoff_at + timedelta(minutes=1),
    )
    empty = PilotCycle.objects.create(campaign=other, label="Empty real report fixture", kind="real")
    assert [row["id"] for row in finance.get(URL + "?kind=real").json()["cycles"]] == [empty.pk]
    empty_result = finance.get(f"{URL}?cycle_id={empty.pk}").json()
    assert empty_result["contribution"]["per_completed_order_paise"] is None
    assert empty_result["contribution"]["provisional"]
