from decimal import Decimal
from uuid import uuid4

import pytest

from test_procurement import actor, pilot, run_concurrently
from test_receiving import issue, receipt

pytestmark = pytest.mark.django_db


def received_lot(pilot):
    people, order = issue(pilot)
    response = actor(people["warehouse"]).post(order + "receipts/", receipt(), format="json")
    assert response.status_code == 201
    return people, response.json()["lot"]["id"]


def test_inventory_contract_and_reconciliation(pilot):
    from inventory.services import (
        InventoryConflict, adjust_stock, available_stock, consume_reservation,
        reconcile_lot, release_reservation, reserve_stock, waste_stock,
    )

    people, lot = received_lot(pilot)
    warehouse = people["warehouse"]
    assert available_stock(lot) == Decimal("4")
    key = uuid4()
    hold = reserve_stock(lot, Decimal("3"), key)
    assert reserve_stock(lot, Decimal("3"), key).pk == hold.pk
    with pytest.raises(InventoryConflict):
        reserve_stock(lot, Decimal("2"), uuid4())
    with pytest.raises(InventoryConflict):
        reserve_stock(lot, Decimal("2"), key)
    with pytest.raises(InventoryConflict):
        adjust_stock(lot, Decimal("-2"), uuid4(), warehouse, "Physical count")
    assert release_reservation(hold.pk).state == "released"
    assert release_reservation(hold.pk).state == "released"
    with pytest.raises(InventoryConflict):
        consume_reservation(hold.pk)
    next_hold = reserve_stock(lot, Decimal("2"), uuid4())
    assert consume_reservation(next_hold.pk).state == "consumed"
    assert consume_reservation(next_hold.pk).state == "consumed"
    waste_key = uuid4()
    waste_stock(lot, Decimal("1"), waste_key, warehouse, "Spoilage")
    waste_stock(lot, Decimal("1"), waste_key, warehouse, "Spoilage")
    adjust_stock(lot, Decimal("-0.5"), uuid4(), warehouse, "Reweighed")
    assert available_stock(lot) == Decimal("0.5")
    assert reconcile_lot(lot) == {"on_hand": Decimal("0.5"), "reserved": Decimal("0"), "held": Decimal("1")}
    assert actor(people["resident"]).get(f"/api/v1/staff/stock-lots/{lot}/").status_code == 403


@pytest.mark.django_db(transaction=True)
def test_two_workers_cannot_reserve_the_same_stock(pilot):
    from inventory.services import InventoryConflict, available_stock, reserve_stock

    _, lot = received_lot(pilot)

    def reserve():
        try:
            reserve_stock(lot, Decimal("4"), uuid4())
            return "reserved"
        except InventoryConflict:
            return "conflict"

    assert sorted(run_concurrently(reserve, reserve)) == ["conflict", "reserved"]
    assert available_stock(lot) == Decimal("0")


def test_recall_traces_source_and_blocks_stock_use(pilot):
    from inventory.services import (
        InventoryConflict, available_stock, consume_reservation, release_reservation,
        reserve_stock, restrict_lot, trace_lot,
    )

    people, lot = received_lot(pilot)
    reservation = reserve_stock(lot, Decimal("1"), uuid4())
    started = restrict_lot(lot, people["warehouse"], "Synthetic recall rehearsal")
    assert restrict_lot(lot, people["warehouse"], "Synthetic recall rehearsal").pk == started.pk
    traced = trace_lot(started.code)
    assert traced["purchase_order_id"] > 0
    assert traced["receipt_id"] > 0
    assert traced["supplier_id"] == pilot[1].supplier_id
    assert traced["reservation_ids"] == [reservation.pk]
    assert traced["on_hand"] == Decimal("4")
    assert traced["held"] == Decimal("1")
    assert available_stock(lot) == Decimal("0")
    with pytest.raises(InventoryConflict):
        reserve_stock(lot, Decimal("1"), uuid4())
    with pytest.raises(InventoryConflict):
        consume_reservation(reservation.pk)
    assert release_reservation(reservation.pk).state == "released"
