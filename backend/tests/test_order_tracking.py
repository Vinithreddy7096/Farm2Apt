import pytest

from orders.models import Order
from test_checkout import ORDERS, STAFF, payload, placement, post, shop  # noqa: F401  (pytest fixture)
from test_fulfillment import _handoff, _pack_and_assign, _stage, qualified_order  # noqa: F401  (pytest fixture)
from test_procurement import actor, pilot  # noqa: F401  (pytest fixture)

pytestmark = pytest.mark.django_db


def test_resident_gets_a_private_pickup_pin_and_a_confirmed_timeline(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    created = post(resident, placement(resident, payload(window, pack))).json()
    order = Order.objects.get(pk=created["id"])
    assert created["pickup_pin"] == order.pickup_pin and len(order.pickup_pin) == 4 and order.pickup_pin.isdigit()
    listed = resident.get(ORDERS).json()["orders"][0]
    assert listed["pickup_pin"] == order.pickup_pin
    assert listed["tracking"]["state"] == "ready"
    assert [step["key"] for step in listed["tracking"]["steps"]] == ["confirmed", "pick", "pack", "dispatch", "delivered"]
    assert listed["tracking"]["steps"][0]["at"] == listed["created_at"]
    assert all(step["at"] is None for step in listed["tracking"]["steps"][1:])
    # Staff order views never carry the resident's PIN.
    staff = actor(people["procurement"]).get(STAFF).json()["orders"]
    assert all("pickup_pin" not in entry for entry in staff)


def test_pins_are_four_random_digits():
    from orders.models import new_pickup_pin

    pins = [new_pickup_pin() for _ in range(200)]
    assert all(len(pin) == 4 and pin.isdigit() for pin in pins)
    assert len(set(pins)) > 150  # Random, including leading zeros, not a counter.


def test_timeline_follows_the_warehouse_and_a_verified_pin_handoff(qualified_order):
    people, order, _ = qualified_order
    resident = actor(people["resident"])
    warehouse = _pack_and_assign(people, order, 1)
    assert _stage(warehouse, order, "dispatch").json()["state"] == "dispatched"
    tracking = resident.get(f"{ORDERS}{order.pk}/").json()["tracking"]
    assert tracking["state"] == "dispatched"
    assert [step["key"] for step in tracking["steps"] if step["at"]] == ["confirmed", "pick", "pack", "dispatch"]

    driver = actor(people["driver-assigned"])
    wrong = "0000" if order.pickup_pin != "0000" else "1111"
    refused = _handoff(driver, order, outcome="delivered", proof="Tower B lobby", pin=wrong)
    assert refused.status_code == 409 and "PIN" in refused.json()["detail"]
    assert _handoff(driver, order, outcome="delivered", proof="Tower B lobby", pin="12").status_code == 400
    done = _handoff(driver, order, outcome="delivered", proof="Tower B lobby", pin=order.pickup_pin)
    assert done.status_code == 200, done.json()
    order.fulfillment.refresh_from_db()
    assert order.fulfillment.proof == "Tower B lobby · Pickup PIN verified"
    # A retry of the same verified handoff is harmless.
    assert _handoff(driver, order, outcome="delivered", proof="Tower B lobby", pin=order.pickup_pin).status_code == 200

    final = resident.get(f"{ORDERS}{order.pk}/").json()
    assert final["tracking"]["state"] == "delivered"
    assert final["tracking"]["steps"][-1]["key"] == "delivered" and final["tracking"]["steps"][-1]["at"]
    assert "pickup_pin" not in final


def test_handoff_without_a_pin_still_works_during_the_pilot(qualified_order):
    people, order, _ = qualified_order
    warehouse = _pack_and_assign(people, order, 1)
    _stage(warehouse, order, "dispatch")
    response = _handoff(actor(people["driver-assigned"]), order, outcome="delivered", proof="Handed to resident")
    assert response.status_code == 200
