from unittest.mock import patch
from datetime import timedelta
from uuid import uuid4

import pytest

from accounts.models import ApartmentMembership
from test_checkout import payload, placement, post, shop
from test_fulfillment import qualified_order
from test_procurement import actor, pilot


@pytest.mark.django_db
def test_checkout_pause_preserves_history_and_exact_replay(shop, settings):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    offered = placement(resident, payload(window, pack))
    created = post(resident, offered)
    assert created.status_code == 201
    settings.CHECKOUT_PAUSED = True
    assert post(resident, offered).status_code == 200
    assert post(resident, payload(window, pack), quote=True).status_code == 503
    assert post(resident, {**offered, "request_key": str(uuid4())}).status_code == 503
    assert resident.get("/api/v1/orders/").json()["orders"][0]["id"] == created.json()["id"]
    assert actor(people["finance"]).get("/api/v1/staff/reconciliation/").status_code == 200
    settings.CHECKOUT_PAUSED = False
    assert post(resident, payload(window, pack), quote=True).status_code == 200


@pytest.mark.django_db
def test_membership_and_roles_are_rechecked(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    assert post(resident, payload(window, pack), quote=True).status_code == 200
    ApartmentMembership.objects.filter(user=people["resident"], apartment=window.apartment).update(active=False)
    assert post(resident, payload(window, pack), quote=True).status_code == 403
    finance = actor(people["finance"])
    assert finance.get("/api/v1/staff/settlements/").status_code == 200
    people["finance"].groups.clear()
    assert finance.get("/api/v1/staff/settlements/").status_code == 403
    assert finance.get("/api/v1/staff/pilot-report/").status_code == 403


@pytest.mark.django_db
def test_support_trace_is_private_and_dispositions_are_append_only(qualified_order):
    people, order, lot_id = qualified_order
    path = f"/api/v1/staff/resident-orders/{order.pk}/support/"
    buyer = actor(people["procurement"])
    trace = buyer.get(path).json()
    assert trace["lots"][0]["lot_id"] == lot_id
    assert trace["payments"][0]["status"] == "captured"
    for role in ("resident", "farmer", "warehouse", "driver-assigned", "coordinator", "finance"):
        client = actor(people[role])
        assert client.get(path).status_code == 403
        assert client.post(path, {}).status_code == 403
    body = {"request_key": str(uuid4()), "disposition": "finance", "reason": "Reconcile the synthetic payment"}
    entry = buyer.post(path, body)
    assert entry.status_code == 201
    assert buyer.post(path, body).status_code == 200
    assert buyer.post(path, {**body, "reason": "Changed"}).status_code == 409
    assert buyer.patch(path, body).status_code == 405
    assert buyer.get(path).json()["support_events"] == [entry.json()]
    people["procurement"].groups.clear()
    assert buyer.get(path).status_code == 403


@pytest.mark.django_db
def test_health_is_private_and_flags_paused_workers(pilot):
    from operations.models import WorkerHeartbeat
    from operations.services import WORKER_TASKS, mark_heartbeat, operations_snapshot

    people, _ = pilot
    url = "/api/v1/staff/operations-health/"
    assert actor(people["resident"]).get(url).status_code == 403
    with patch("operations.views.broker_reachable", return_value=False):
        client = actor(people["procurement"])
        degraded = client.get(url)
        assert degraded.status_code == 503
        assert "worker_stale" in degraded.json()["alerts"]
        assert "broker_unavailable" in degraded.json()["alerts"]
    for task in WORKER_TASKS:
        mark_heartbeat(task)
    assert WorkerHeartbeat.objects.count() == len(WORKER_TASKS)
    assert operations_snapshot(broker_ok=True)["alerts"] == []


@pytest.mark.django_db
def test_paid_overdue_order_is_visible_before_any_warehouse_pick(qualified_order):
    from operations.services import operations_snapshot

    _, order, _ = qualified_order
    with patch("operations.services.timezone.now", return_value=order.ends_at + timedelta(minutes=6)):
        snapshot = operations_snapshot(broker_ok=True)
    assert snapshot["backlogs"]["stuck_fulfillment"] == {"count": 1, "oldest_age_seconds": 360}
    assert "stuck_fulfillment" in snapshot["alerts"]
