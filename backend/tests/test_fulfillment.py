from datetime import timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from django.contrib.auth.models import Group
from django.utils import timezone

from accounts.models import Apartment, CoordinatorAssignment, User
from inventory.models import Movement
from test_checkout import payload, placement, post, shop
from test_inventory import received_lot
from test_procurement import actor, pilot, run_concurrently


pytestmark = pytest.mark.django_db
WAREHOUSE = "/api/v1/staff/fulfillment/"
DRIVER = "/api/v1/driver/stops/"


def test_warehouse_queue_is_scoped_and_can_be_empty(pilot):
    people, _ = pilot
    response = actor(people["warehouse"]).get("/api/v1/staff/fulfillment/")
    assert response.status_code == 200
    assert response.json() == {"orders": [], "drivers": []}
    for role in ("resident", "procurement", "finance", "farmer"):
        assert actor(people[role]).get("/api/v1/staff/fulfillment/").status_code == 403


def test_partial_dispatch_consumes_and_releases_once(pilot):
    from inventory.services import InventoryConflict, reconcile_lot, reserve_stock, settle_reservation

    people, lot_id = received_lot(pilot)
    warehouse = people["warehouse"]
    reservation = reserve_stock(lot_id, Decimal("3"), uuid4(), actor=warehouse)
    for _ in range(2):
        settled = settle_reservation(reservation.pk, Decimal("1"), actor=warehouse)
        assert settled.state == "partial"
    with pytest.raises(InventoryConflict):
        settle_reservation(reservation.pk, Decimal("2"), actor=warehouse)
    assert reconcile_lot(lot_id) == {"on_hand": Decimal("3"), "reserved": Decimal("0"), "held": Decimal("1")}
    movements = list(Movement.objects.filter(lot_id=lot_id, reference=str(reservation.pk),
                                             action__in=["reserve", "consume", "release"])
                      .values_list("action", "on_hand_delta", "reserved_delta"))
    assert movements == [
        ("reserve", Decimal("0"), Decimal("3")),
        ("consume", Decimal("-1"), Decimal("-1")),
        ("release", Decimal("0"), Decimal("-2")),
    ]


@pytest.fixture
def qualified_order(shop):
    from campaigns.models import Campaign
    from orders.models import Order
    from payments.models import PaymentAttempt

    people, window, pack, lot_id = shop
    resident = actor(people["resident"])
    response = post(resident, placement(resident, payload(window, pack, 2)))
    assert response.status_code == 201
    order = Order.objects.get(pk=response.json()["id"])
    now = timezone.now()
    campaign = Campaign.objects.create(
        apartment=window.apartment, window=window, minimum_orders=1, capacity_orders=5,
        cutoff_at=now - timedelta(minutes=5), state=Campaign.State.QUALIFIED, closed_at=now,
        captured_at_close=1,
    )
    order.campaign = campaign
    order.qualified_at = now
    order.save(update_fields=["campaign", "qualified_at"])
    PaymentAttempt.objects.create(
        order=order, provider_payment_id="synthetic-" + uuid4().hex, amount_paise=order.total_paise,
        captured_at=campaign.cutoff_at - timedelta(minutes=1), expires_at=campaign.cutoff_at,
        status=PaymentAttempt.Status.CAPTURED, eligible_for_qualification=True,
    )
    driver_role = Group.objects.create(name="driver")
    for name in ("driver-assigned", "driver-other"):
        user = User.objects.create_user(name, is_staff=True)
        user.groups.add(driver_role)
        people[name] = user
    people["coordinator"] = User.objects.create_user("fulfillment-coordinator")
    people["other-coordinator"] = User.objects.create_user("other-coordinator")
    CoordinatorAssignment.objects.create(apartment=order.apartment, user=people["coordinator"])
    other = Apartment.objects.create(name="Other building", pilot_approved=True)
    CoordinatorAssignment.objects.create(apartment=other, user=people["other-coordinator"])
    return people, order, lot_id


def _stage(client, order, operation, data=None):
    return client.post(f"{WAREHOUSE}{order.pk}/{operation}/", data or {}, format="json")


def _handoff(client, order, **data):
    return client.post(f"{DRIVER}{order.pk}/handoff/", data, format="json")


def _quantity(order, count):
    return {"items": [{"order_line_id": order.items.get().pk, "quantity": count}]}


def _pack_and_assign(people, order, quantity):
    warehouse = actor(people["warehouse"])
    assert _stage(warehouse, order, "pick", _quantity(order, 2)).status_code == 200
    assert _stage(warehouse, order, "pack", _quantity(order, quantity)).status_code == 200
    assert _stage(warehouse, order, "assign", {"driver_id": people["driver-assigned"].pk}).status_code == 200
    return warehouse


def test_unqualified_and_unpaid_orders_stay_out_of_fulfillment(qualified_order):
    from payments.models import PaymentAttempt

    people, order, _ = qualified_order
    warehouse = actor(people["warehouse"])
    when = order.qualified_at
    order.qualified_at = None
    order.save(update_fields=["qualified_at"])
    assert warehouse.get(WAREHOUSE).json()["orders"] == []
    assert _stage(warehouse, order, "pick", _quantity(order, 2)).status_code == 409
    order.qualified_at = when
    order.save(update_fields=["qualified_at"])
    PaymentAttempt.objects.filter(order=order).delete()
    assert warehouse.get(WAREHOUSE).json()["orders"] == []
    assert _stage(warehouse, order, "pick", _quantity(order, 2)).status_code == 409


def test_short_shipment_records_scope_proof_and_refund(qualified_order, settings):
    from fulfillment.models import FulfillmentEvent
    from inventory.models import StockLot
    from inventory.services import reconcile_lot, trace_lot
    from notifications.models import Notification, NotificationPreference
    from payments.models import Refund
    from payments.services import sweep_payments

    people, order, lot_id = qualified_order
    settings.NOTIFICATION_SIMULATION_ENABLED = True
    NotificationPreference.objects.create(user=order.resident, enabled=True)
    warehouse = actor(people["warehouse"])
    queue = warehouse.get(WAREHOUSE).json()
    assert [(entry["order_id"], entry["state"]) for entry in queue["orders"]] == [(order.pk, "ready")]
    assert len(queue["drivers"]) == 2
    assert _stage(warehouse, order, "pack", _quantity(order, 2)).status_code == 409
    assert _stage(warehouse, order, "pick", _quantity(order, 3)).status_code == 400
    warehouse = _pack_and_assign(people, order, 1)
    assert _stage(warehouse, order, "dispatch").json()["state"] == "dispatched"
    assert _stage(warehouse, order, "dispatch").json()["state"] == "dispatched"
    assert FulfillmentEvent.objects.filter(fulfillment_id=order.pk, action="dispatch").count() == 1

    reserved = order.items.get().reservation
    assert reserved.state == "partial"
    assert reconcile_lot(lot_id) == {"on_hand": Decimal("2"), "reserved": Decimal("0"), "held": Decimal("1")}
    driver = actor(people["driver-assigned"])
    outsider = actor(people["driver-other"])
    assert outsider.get(DRIVER).json()["stops"] == []
    assert _handoff(outsider, order, outcome="delivered", proof="Wrong driver").status_code == 404
    assert actor(people["resident"]).get(DRIVER).status_code == 403
    stop = driver.get(DRIVER).json()["stops"][0]
    assert stop["items"][0]["quantity"] == 1
    assert set(stop) == {"order_id", "apartment_name", "starts_at", "ends_at", "state", "handoff_at", "items", "delivery"}
    # Drivers see only how to hand the crate over, never contact or payment details.
    assert stop["delivery"] == {"handover": "doorstep", "handover_note": "", "if_unavailable": "refund", "flat": ""}
    own_handoffs = actor(people["coordinator"]).get("/api/v1/coordinator/handoffs/").json()
    assert own_handoffs["stops"] == [stop]
    assert actor(people["other-coordinator"]).get("/api/v1/coordinator/handoffs/").json()["stops"] == []

    for _ in range(2):
        delivered = _handoff(driver, order, outcome="delivered", proof="Coordinator confirmed one pack")
        assert delivered.status_code == 200
        assert delivered.json()["handoff_at"]
    assert _handoff(driver, order, outcome="failed", proof="Different result").status_code == 409
    refund = Refund.objects.get(payment__order=order)
    assert (refund.amount_paise, refund.status, refund.reason) == (18000, "pending", "Short shipment")
    assert FulfillmentEvent.objects.filter(fulfillment_id=order.pk, action="delivered").count() == 1
    assert Notification.objects.filter(order=order, recipient=order.resident, event="delivered").count() == 1
    sweep_payments()
    refund.refresh_from_db()
    assert refund.status == Refund.Status.SUCCEEDED
    assert refund.simulated_receipt.amount_paise == 18000
    traced = trace_lot(StockLot.objects.get(pk=lot_id).code)
    assert traced["resident_orders"] == [
        {"reservation_id": reserved.pk, "order_id": order.pk, "fulfillment_state": "delivered"},
    ]


def test_restricted_lot_blocks_dispatch_without_consuming_stock(qualified_order):
    from inventory.services import reconcile_lot, restrict_lot

    people, order, lot_id = qualified_order
    warehouse = _pack_and_assign(people, order, 2)
    restrict_lot(lot_id, people["warehouse"], "Recall rehearsal")
    response = _stage(warehouse, order, "dispatch")
    assert response.status_code == 409
    assert warehouse.get(WAREHOUSE).json()["orders"][0]["state"] == "packed"
    assert reconcile_lot(lot_id) == {"on_hand": Decimal("4"), "reserved": Decimal("4"), "held": Decimal("1")}


def test_failed_handoff_refunds_the_total_without_returning_outbound_stock(qualified_order):
    from inventory.services import reconcile_lot
    from payments.models import Refund

    people, order, lot_id = qualified_order
    warehouse = _pack_and_assign(people, order, 2)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    driver = actor(people["driver-assigned"])
    response = _handoff(driver, order, outcome="failed", proof="Coordinator was unavailable")
    assert response.status_code == 200
    assert response.json()["state"] == "failed"
    assert Refund.objects.get(payment__order=order).amount_paise == order.total_paise
    assert reconcile_lot(lot_id) == {"on_hand": Decimal("0"), "reserved": Decimal("0"), "held": Decimal("1")}


@pytest.mark.django_db(transaction=True)
def test_competing_dispatches_consume_inventory_once(qualified_order):
    from fulfillment.models import FulfillmentEvent
    from inventory.services import reconcile_lot

    people, order, lot_id = qualified_order
    _pack_and_assign(people, order, 2)

    def dispatch():
        return _stage(actor(people["warehouse"]), order, "dispatch").status_code

    assert run_concurrently(dispatch, dispatch) == [200, 200]
    assert FulfillmentEvent.objects.filter(fulfillment_id=order.pk, action="dispatch").count() == 1
    assert reconcile_lot(lot_id)["on_hand"] == Decimal("0")


def test_short_shipment_refund_is_issued_at_dispatch_and_failure_refunds_the_rest(qualified_order):
    from fulfillment.models import Fulfillment
    from payments.models import Refund

    people, order, _ = qualified_order
    warehouse = _pack_and_assign(people, order, 1)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    short = Refund.objects.get(payment__order=order)
    assert (short.amount_paise, short.reason) == (18000, "Short shipment")
    assert Fulfillment.objects.get(pk=order.pk).refund_paise == 18000

    driver = actor(people["driver-assigned"])
    assert _handoff(driver, order, outcome="failed", proof="Nobody collected").status_code == 200
    refunds = Refund.objects.filter(payment__order=order).order_by("pk")
    assert [refund.reason for refund in refunds] == ["Short shipment", "Failed handoff"]
    assert sum(refund.amount_paise for refund in refunds) == order.total_paise
    assert Fulfillment.objects.get(pk=order.pk).refund_paise == order.total_paise
