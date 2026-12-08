from decimal import Decimal
from uuid import uuid4

import pytest

from accounts.models import SupplierProfile, User
from procurement.models import PurchaseOrder
from procurement.receiving import decide_quarantine, post_receipt
from test_procurement import actor, pilot, run_concurrently


QUEUE = "/api/v1/staff/settlements/"
HISTORY = "/api/v1/supplier/settlements/"


@pytest.mark.django_db(transaction=True)
def test_accepted_receipts_freeze_and_reconcile(pilot):
    people, offer = pilot
    order = PurchaseOrder.objects.create(
        offer=offer, supplier=offer.supplier, product=offer.product, unit=offer.unit,
        harvest_start=offer.harvest_start, harvest_end=offer.harvest_end,
        original_quantity=10, original_price_paise=1800, quantity=10,
        price_paise=1800, status="issued",
    )
    receipt, _ = post_receipt(
        people["warehouse"], order.pk, uuid4(), "kg", accepted=Decimal(6),
        quarantined=Decimal(3), rejected=Decimal(1), rejected_reason="Damaged",
        quarantine_reason="Quality inspection",
    )
    finance = actor(people["finance"])
    url = f"{QUEUE}purchase-orders/{order.pk}/sync/"
    assert finance.post(url).json()[0]["total_paise"] == 10800
    decide_quarantine(people["warehouse"], receipt.lot.pk, uuid4(), "release", Decimal(2), "Inspected")
    draft = finance.post(url).json()[0]
    assert draft["total_paise"] == 14400
    assert finance.post(url).json()[0]["lines"] == draft["lines"]

    detail = f"{QUEUE}{draft['id']}/"
    assert finance.post(detail + "adjust/", {"amount_paise": -400, "reason": "Agreed credit"}).status_code == 200
    approvals = run_concurrently(
        lambda: actor(people["finance"]).post(detail + "approve/").json(),
        lambda: actor(people["finance"]).post(detail + "approve/").json(),
    )
    assert all(row["status"] == "approved" and row["total_paise"] == 14000 for row in approvals)
    assert finance.post(detail + "adjust/", {"amount_paise": 1, "reason": "Too late"}).status_code == 409
    paid = {"reference": "SIM-PAYOUT-001"}
    assert finance.post(detail + "payout/", paid).json()["status"] == "paid"
    assert finance.post(detail + "payout/", paid).status_code == 200
    assert finance.post(detail + "payout/", {"reference": "Conflicting"}).status_code == 409

    farmer = actor(people["farmer"])
    assert farmer.get(HISTORY).json()[0]["total_paise"] == 14000
    other = User.objects.create_user("other-farmer")
    SupplierProfile.objects.create(user=other, status="approved")
    assert actor(other).get(HISTORY).json() == []
    for role in ("resident", "procurement", "warehouse"):
        assert actor(people[role]).get(QUEUE).status_code == 403
        assert actor(people[role]).get(HISTORY).status_code == 403


@pytest.mark.django_db
def test_split_receipts_round_once_per_source_and_later_receipts_make_a_new_draft(pilot):
    people, offer = pilot
    order = PurchaseOrder.objects.create(
        offer=offer, supplier=offer.supplier, product=offer.product, unit=offer.unit,
        harvest_start=offer.harvest_start, harvest_end=offer.harvest_end,
        original_quantity=10, original_price_paise=1, quantity=10,
        price_paise=1, status="issued",
    )

    def receive():
        post_receipt(people["warehouse"], order.pk, uuid4(), "kg",
                     accepted=Decimal("0.500"), quarantined=Decimal(0), rejected=Decimal(0))

    receive()
    receive()
    finance = actor(people["finance"])
    url = f"{QUEUE}purchase-orders/{order.pk}/sync/"
    draft = finance.post(url).json()[0]
    assert [line["amount_paise"] for line in draft["lines"]] == [1, 1]
    assert finance.post(f"{QUEUE}{draft['id']}/approve/").json()["total_paise"] == 2
    receive()
    late, approved = finance.post(url).json()
    assert (late["status"], late["total_paise"], approved["status"], approved["total_paise"]) == (
        "draft", 1, "approved", 2,
    )
