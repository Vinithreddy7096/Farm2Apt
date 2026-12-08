import pytest

from orders.models import Order
from test_checkout import ORDERS, payload, placement, post, shop  # noqa: F401  (pytest fixture)
from test_procurement import actor, pilot  # noqa: F401  (pytest fixture)

pytestmark = pytest.mark.django_db


def test_checkout_records_handover_and_unavailable_item_preferences(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    body = {**placement(resident, payload(window, pack)),
            "handover": "lobby", "handover_note": "  MyGate passcode 4821  ", "if_unavailable": "call"}
    created = post(resident, body)
    assert created.status_code == 201, created.data
    expected = {"handover": "lobby", "handover_note": "MyGate passcode 4821", "if_unavailable": "call"}
    assert created.json()["preferences"] == expected
    assert resident.get(f"{ORDERS}{created.json()['id']}/").json()["preferences"] == expected
    # A retry with the same request returns the same order; changed preferences are a different checkout.
    assert post(resident, body).status_code == 200
    changed = post(resident, {**body, "handover": "security"})
    assert changed.status_code == 409 and changed.json()["code"] == "request_key_conflict"


def test_preferences_default_to_doorstep_and_refund(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    created = post(resident, placement(resident, payload(window, pack)))
    assert created.json()["preferences"] == {"handover": "doorstep", "handover_note": "", "if_unavailable": "refund"}
    order = Order.objects.get(pk=created.json()["id"])
    assert (order.handover, order.if_unavailable) == ("doorstep", "refund")


@pytest.mark.parametrize(("field", "value"), [
    ("handover", "rooftop"), ("if_unavailable", "keep"), ("handover_note", "x" * 201),
])
def test_preference_validation(shop, field, value):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    response = post(resident, {**placement(resident, payload(window, pack)), field: value})
    assert response.status_code == 400 and field in response.json()


def test_driver_delivery_terms_include_the_approved_flat(shop):
    from communities.models import JoinRequest
    from fulfillment.views import _delivery_terms

    people, window, pack, _ = shop
    resident = actor(people["resident"])
    order = Order.objects.get(pk=post(resident, {**placement(resident, payload(window, pack)), "handover": "doorstep"}).json()["id"])
    assert _delivery_terms(order)["flat"] == ""
    common = {"user": people["resident"], "apartment": window.apartment, "resident_name": "Ananya", "mobile_number": "9845012345"}
    JoinRequest.objects.create(**common, tower="Tower A", flat_number="A-101", status=JoinRequest.Status.DECLINED)
    JoinRequest.objects.create(**common, tower="Tower B", flat_number="B-1204", status=JoinRequest.Status.APPROVED)
    assert _delivery_terms(order) == {"handover": "doorstep", "handover_note": "", "if_unavailable": "refund", "flat": "Tower B, B-1204"}
