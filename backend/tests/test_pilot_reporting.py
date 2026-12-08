from datetime import timedelta
from uuid import uuid4

import pytest

from test_fulfillment import _handoff, _pack_and_assign, _stage, qualified_order
from test_checkout import shop
from test_procurement import actor, pilot


URL = "/api/v1/staff/pilot-report/"


@pytest.mark.django_db
def test_cycle_report_counts_partial_fulfillment_and_missing_costs(qualified_order):
    from campaigns.models import Campaign
    from payments.models import PaymentAttempt, ProviderEvent
    from inventory.models import StockLot
    from procurement.models import Receipt
    from reporting.models import CycleReceipt, PilotCycle

    people, order, lot_id = qualified_order
    cycle = PilotCycle.objects.create(campaign=order.campaign, label="Synthetic cycle one", kind="synthetic")
    used_receipt = StockLot.objects.get(pk=lot_id).receipt
    other_receipt = Receipt.objects.create(
        order=used_receipt.order, request_key=uuid4(), accepted=0, rejected=1, quarantined=0,
        rejected_reason="Synthetic receiving exception",
    )
    CycleReceipt.objects.create(cycle=cycle, receipt=other_receipt)
    finance = actor(people["finance"])
    url = f"{URL}?cycle_id={cycle.pk}"
    initial = finance.get(url).json()
    assert initial["on_time"]["value"] is None
    assert initial["orders"] == 1
    assert initial["captured_before_cutoff"] == 1
    payment = PaymentAttempt.objects.get(order=order)
    PaymentAttempt.objects.filter(pk=payment.pk).update(captured_at=order.campaign.cutoff_at)
    other = Campaign.objects.create(
        apartment=order.apartment, window=order.window, minimum_orders=1,
        capacity_orders=1, cutoff_at=order.campaign.cutoff_at + timedelta(minutes=1),
    )
    real = PilotCycle.objects.create(campaign=other, label="Isolated cycle fixture", kind="real")
    assert finance.get(f"{URL}?cycle_id={real.pk}").json()["orders"] == 0
    for event_id in ("diagnostic-event-1", "diagnostic-event-2"):
        ProviderEvent.objects.create(event_id=event_id, attempt=payment, payload={}, status="exception")
    warehouse = _pack_and_assign(people, order, 1)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    driver = actor(people["driver-assigned"])
    assert _handoff(driver, order, outcome="delivered", proof="Synthetic").status_code == 200
    report = finance.get(url).json()
    assert report["kind"] == "synthetic"
    assert report["fill"][0]["numerator"] == 1
    assert report["fill"][0]["denominator"] == 2
    assert report["shortage_packs"] == 1
    assert report["captured_before_cutoff"] == 0
    assert report["reconciliation"]["unmatched_captures"] == 1
    assert report["contribution"]["provisional"] is True
    assert "procurement" in report["contribution"]["missing"]
    assert report["reconciliation"]["unlinked_receipt_ids"] == [used_receipt.pk]
    assert actor(people["resident"]).get(url).status_code == 403
    assert actor(people["farmer"]).get(url).status_code == 403
    assert finance.get(f"{URL}?cycle_id={real.pk + 1}").status_code == 404


@pytest.mark.django_db
@pytest.mark.parametrize("packed", [1, 2])
def test_failed_handoff_does_not_inflate_stock_shortages(qualified_order, packed):
    from reporting.models import PilotCycle

    people, order, _ = qualified_order
    cycle = PilotCycle.objects.create(campaign=order.campaign, label="Failed handoff", kind="synthetic")
    warehouse = _pack_and_assign(people, order, packed)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    assert _handoff(actor(people["driver-assigned"]), order, outcome="failed", proof="Synthetic").status_code == 200
    report = actor(people["finance"]).get(f"{URL}?cycle_id={cycle.pk}").json()
    assert report["shortage_packs"] == 2 - packed
    assert report["failed_handoffs"] == 1
    assert report["fill"][0]["numerator"] == 0
