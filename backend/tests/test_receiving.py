from uuid import uuid4

import pytest

from test_procurement import ORDERS, actor, pilot, run_concurrently, terms

pytestmark = pytest.mark.django_db


def issue(pilot):
    people, offer = pilot
    buyer = actor(people["procurement"])
    response = buyer.post(ORDERS, terms(offer), format="json")
    assert response.status_code == 201
    order = f"{ORDERS}{response.json()['id']}/"
    assert buyer.post(order + "issue/", {"quantity": "10", "price_paise": 4500}, format="json").status_code == 200
    return people, order


def receipt(**changes):
    return {
        "request_key": str(uuid4()), "unit": "kg", "accepted": "4", "rejected": "1",
        "quarantined": "1", "rejected_reason": "Bruised", "quarantine_reason": "Inspect again", **changes,
    }


def test_partial_receipt_splits_stock_and_holds(pilot):
    people, order = issue(pilot)
    receiver = actor(people["warehouse"])
    path = order + "receipts/"
    payload = receipt()
    first = receiver.post(path, payload, format="json")
    assert first.status_code == 201
    lot = first.json()["lot"]
    assert lot["on_hand"] == "4.000"
    assert lot["held"] == "1.000"
    assert receiver.get(order).json()["remaining_quantity"] == "4.000"
    duplicate = receiver.post(path, payload, format="json")
    assert duplicate.status_code == 200
    assert duplicate.json()["id"] == first.json()["id"]
    assert receiver.post(path, {**payload, "accepted": "3"}, format="json").status_code == 409
    assert receiver.post(path, receipt(), format="json").status_code == 409

    decision = {"request_key": str(uuid4()), "action": "release", "quantity": "1", "reason": "Passed inspection"}
    decision_path = f"/api/v1/staff/stock-lots/{lot['id']}/quarantine/"
    assert actor(people["procurement"]).post(decision_path, decision, format="json").status_code == 403
    result = receiver.post(decision_path, decision, format="json")
    assert result.status_code == 201
    assert result.json()["on_hand"] == "5.000"
    assert result.json()["held"] == "0.000"
    assert receiver.post(decision_path, decision, format="json").status_code == 200
    assert receiver.post(decision_path, {**decision, "request_key": str(uuid4())}, format="json").status_code == 409
    recorded = receiver.get(order).json()["receipts"][0]
    assert recorded["quarantined"] == "1.000"
    assert recorded["lot"]["on_hand"] == "5.000"


@pytest.mark.parametrize("changes", [{"accepted": "-1"}, {"unit": "g"}, {"rejected_reason": ""},
                                     {"quarantine_reason": ""}, {"accepted": "0", "rejected": "0", "quarantined": "0"}])
def test_receipt_validation_and_permission(pilot, changes):
    people, order = issue(pilot)
    path = order + "receipts/"
    assert actor(people["warehouse"]).post(path, receipt(**changes), format="json").status_code == 400
    for name in ("procurement", "finance", "farmer", "resident"):
        assert actor(people[name]).post(path, receipt(), format="json").status_code == 403


@pytest.mark.django_db(transaction=True)
def test_concurrent_receipts_cannot_over_receive(pilot):
    people, order = issue(pilot)

    def submit():
        response = actor(people["warehouse"]).post(order + "receipts/", receipt(), format="json")
        return response.status_code

    assert sorted(run_concurrently(submit, submit)) == [201, 409]
    assert actor(people["warehouse"]).get(order).json()["remaining_quantity"] == "4.000"
