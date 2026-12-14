from uuid import uuid4

import pytest

from fulfillment.models import FulfillmentEvent
from notifications.models import Notification, NotificationPreference
from test_fulfillment import DRIVER, _handoff, _pack_and_assign, _stage, qualified_order
from test_checkout import shop
from test_procurement import actor, pilot, run_concurrently


pytestmark = pytest.mark.django_db


@pytest.fixture
def dispatched(qualified_order, settings):
    settings.VERIFIED_COLLECTION = True
    settings.COLLECTION_SECRET = "test-only-collection-key"
    people, order, _ = qualified_order
    order.handover = "lobby"
    order.save(update_fields=["handover"])
    warehouse = _pack_and_assign(people, order, 2)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    return people, order


def test_coordinator_collection_requires_dropoff_and_consumes_once(dispatched):
    people, order = dispatched
    NotificationPreference.objects.create(user=people["resident"], enabled=True)
    resident = actor(people["resident"])
    driver = actor(people["driver-assigned"])
    coordinator = actor(people["coordinator"])
    issue = f"/api/v1/orders/{order.pk}/collection-credential/"
    assert coordinator.post(issue).status_code == 404
    response = resident.post(issue)
    assert response.status_code == 201
    assert "no-store" in response["Cache-Control"]
    code = response.json()
    assert len(code["pin"]) == 6
    assert "pickup_pin" not in resident.get(f"/api/v1/orders/{order.pk}/").json()
    assert _handoff(driver, order, outcome="delivered", proof="Delivered").status_code == 409
    url = f"/api/v1/coordinator/handoffs/{order.pk}/handoff/"
    payload = {"outcome": "delivered", "method": "qr", "credential": code["qr_token"], "request_key": str(uuid4())}
    assert coordinator.post(url, payload, format="json").status_code == 409
    for _ in range(2):
        assert driver.post(f"{DRIVER}{order.pk}/drop-off/").status_code == 200
    assert _handoff(driver, order, outcome="failed", proof="Absent").status_code == 409
    assert actor(people["other-coordinator"]).post(url, payload, format="json").status_code == 404
    for _ in range(2):
        assert coordinator.post(url, payload, format="json").status_code == 200
    payload["request_key"] = str(uuid4())
    assert coordinator.post(url, payload, format="json").status_code == 409
    assert FulfillmentEvent.objects.filter(fulfillment_id=order.pk, action="drop_off").count() == 1
    assert FulfillmentEvent.objects.filter(fulfillment_id=order.pk, action="delivered").count() == 1
    assert Notification.objects.filter(order=order, event="delivered").count() == 1



def test_disabling_feature_preserves_coordinator_custody(dispatched, settings):
    people, order = dispatched
    driver = actor(people["driver-assigned"])
    assert driver.post(f"{DRIVER}{order.pk}/drop-off/").status_code == 200
    settings.VERIFIED_COLLECTION = False
    assert _handoff(driver, order, outcome="delivered", proof="Delivered").status_code == 409


def test_regeneration_preserves_attempts_and_revokes_previous_code(dispatched):
    people, order = dispatched
    resident = actor(people["resident"])
    driver = actor(people["driver-assigned"])
    url = f"/api/v1/orders/{order.pk}/collection-credential/"
    first = resident.post(url).json()
    wrong = "000000" if first["pin"] != "000000" else "999999"
    for _ in range(4):
        result = _handoff(driver, order, outcome="delivered", method="pin", credential=wrong, request_key=str(uuid4()))
        assert result.status_code == 409 and result.json()["code"] == "invalid_credential"
    second = resident.post(url).json()
    result = _handoff(driver, order, outcome="delivered", method="qr", credential=first["qr_token"], request_key=str(uuid4()))
    assert result.status_code == 429 and result.json()["code"] == "verification_locked"
    assert _handoff(driver, order, outcome="delivered", method="pin", credential=second["pin"], request_key=str(uuid4())).status_code == 429
    assert resident.post(url).status_code == 201
    limited = resident.post(url)
    assert limited.status_code == 429 and limited.json()["retry_at"]


@pytest.mark.django_db(transaction=True)
def test_concurrent_dropoff_and_direct_collection_has_single_winner(dispatched):
    people, order = dispatched
    issued = actor(people["resident"]).post(f"/api/v1/orders/{order.pk}/collection-credential/").json()
    driver = people["driver-assigned"]
    results = run_concurrently(
        lambda: actor(driver).post(f"{DRIVER}{order.pk}/drop-off/").status_code,
        lambda: _handoff(actor(driver), order, outcome="delivered", method="pin",
                         credential=issued["pin"], request_key=str(uuid4())).status_code,
    )
    assert sorted(results) == [200, 409]
    assert FulfillmentEvent.objects.filter(fulfillment_id=order.pk, action__in=["drop_off", "delivered"]).count() == 1


def test_revoked_coordinator_cannot_redeem_after_dropoff(dispatched):
    from accounts.models import CoordinatorAssignment

    people, order = dispatched
    coordinator = actor(people["coordinator"])
    pin = actor(people["resident"]).post(f"/api/v1/orders/{order.pk}/collection-credential/").json()["pin"]
    assert actor(people["driver-assigned"]).post(f"{DRIVER}{order.pk}/drop-off/").status_code == 200
    assert coordinator.get("/api/v1/coordinator/handoffs/").json()["stops"][0]["drop_off_at"]
    # Keep the coordinator workspace role with another assignment.
    CoordinatorAssignment.objects.create(user=people["coordinator"],
                                         apartment=people["other-coordinator"].coordinatorassignment_set.get().apartment)
    CoordinatorAssignment.objects.filter(user=people["coordinator"], apartment=order.apartment).update(active=False)
    response = coordinator.post(f"/api/v1/coordinator/handoffs/{order.pk}/handoff/", {
        "outcome": "delivered", "method": "pin", "credential": pin, "request_key": str(uuid4()),
    }, format="json")
    assert response.status_code == 404
    assert not FulfillmentEvent.objects.filter(fulfillment_id=order.pk, action="delivered").exists()


def test_reissue_does_not_repeat_a_still_valid_pin(dispatched, monkeypatch):
    people, order = dispatched
    from fulfillment import credentials

    generated = iter([472, 472, 850])
    monkeypatch.setattr(credentials.secrets, "randbelow", lambda _: next(generated))
    resident = actor(people["resident"])
    path = f"/api/v1/orders/{order.pk}/collection-credential/"
    assert resident.post(path).json()["pin"] == "000472"
    assert resident.post(path).json()["pin"] == "000850"


def test_expired_pin_and_post_window_issuance_are_rejected(dispatched):
    from datetime import timedelta
    from django.utils import timezone
    from fulfillment.models import CollectionCredential

    people, order = dispatched
    resident = actor(people["resident"])
    issue = f"/api/v1/orders/{order.pk}/collection-credential/"
    pin = resident.post(issue).json()["pin"]
    CollectionCredential.objects.filter(fulfillment_id=order.pk).update(expires_at=timezone.now())
    response = _handoff(actor(people["driver-assigned"]), order, outcome="delivered", method="pin",
                        credential=pin, request_key=str(uuid4()))
    assert response.status_code == 409 and response.json()["code"] == "credential_expired"
    order.ends_at = timezone.now() - timedelta(hours=3)
    order.starts_at = order.ends_at - timedelta(hours=1)
    order.save(update_fields=["starts_at", "ends_at"])
    assert resident.post(issue).status_code == 409
