from uuid import uuid4

import pytest
from django.contrib.auth.models import Group
from django.core.files.uploadedfile import SimpleUploadedFile

from accounts.models import User
from fulfillment.models import Fulfillment
from logistics.models import CommunityHandover
from procurement.models import PurchaseOrder
from test_fulfillment import _pack_and_assign, _stage, qualified_order  # noqa: F401  (fixture)
from test_checkout import shop  # noqa: F401  (fixture used by qualified_order)
from test_procurement import actor, pilot  # noqa: F401  (fixture)

pytestmark = pytest.mark.django_db
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def driver_user(name="van-driver"):
    user = User.objects.create_user(name, is_staff=True)
    user.groups.add(Group.objects.get_or_create(name="driver")[0])
    return user


@pytest.fixture
def issued(pilot):  # noqa: F811
    people, offer = pilot
    order = PurchaseOrder.objects.create(
        offer=offer, supplier=offer.supplier, product=offer.product, unit=offer.unit,
        harvest_start=offer.harvest_start, harvest_end=offer.harvest_end, original_quantity=10,
        original_price_paise=4500, quantity=10, price_paise=4500, status="issued",
    )
    people["driver"] = driver_user()
    return people, order


def test_procurement_assigns_a_farm_pickup_and_the_driver_carries_it_to_the_hub(issued):
    people, order = issued
    buyer, driver = actor(people["procurement"]), actor(people["driver"])
    assert actor(people["warehouse"]).post(f"/api/v1/staff/purchase-orders/{order.pk}/driver/", {"driver_id": people["driver"].pk}).status_code == 403
    assert buyer.get("/api/v1/staff/drivers/").json() == [{"id": people["driver"].pk, "name": "van-driver"}]
    assert buyer.post(f"/api/v1/staff/purchase-orders/{order.pk}/driver/", {"driver_id": people["warehouse"].pk}).status_code == 404
    assert buyer.post(f"/api/v1/staff/purchase-orders/{order.pk}/driver/", {"driver_id": people["driver"].pk}).status_code == 200

    tasks = driver.get("/api/v1/driver/tasks/").json()
    assert [pickup["order_id"] for pickup in tasks["pickups"]] == [order.pk]
    assert tasks["pickups"][0]["status"] == "assigned" and tasks["pickups"][0]["farmer"]["name"] == "farmer"
    base = f"/api/v1/driver/pickups/{order.pk}/"
    assert driver.post(base + "arrive/").json()["status"] == "arrived"
    proof = {"crates": 4, "net_weight_kg": "9.60", "temperature_c": "18.5", "notes": "Morning harvest"}
    assert driver.post(base + "proof/", proof).status_code == 409  # the farmer has not accepted yet
    order.supplier_response = "accepted"
    order.save(update_fields=["supplier_response"])
    assert driver.post(base + "hub-drop/").status_code == 409
    picked = driver.post(base + "proof/", proof).json()
    assert picked["status"] == "picked_up" and picked["lot_code"] == f"PU-{order.pk:05d}"
    assert driver.post(base + "proof/", proof).status_code == 200
    assert driver.post(base + "proof/", {**proof, "crates": 5}).status_code == 409
    photo = driver.post(base + "photos/", {"file": SimpleUploadedFile("lot.jpg", JPEG)}, format="multipart").json()
    assert len(photo["photos"]) == 1
    assert driver.post(base + "hub-drop/").json()["status"] == "at_hub"
    assert driver.get("/api/v1/driver/tasks/").json()["pickups"] == []
    assert buyer.post(f"/api/v1/staff/purchase-orders/{order.pk}/driver/", {"driver_id": driver_user("second").pk}).status_code == 409

    timeline = actor(people["farmer"]).get(f"/api/v1/supplier/purchase-orders/{order.pk}/").json()
    assert timeline["pickup"]["crates"] == 4 and timeline["pickup"]["hub_drop_off_at"]
    assert {"picked_up", "hub_drop_off"} <= {event["action"] for event in timeline["events"]}
    receiving = actor(people["warehouse"]).get("/api/v1/staff/receiving-orders/").json()
    assert receiving[0]["pickup"]["net_weight_kg"] == "9.60"
    assert actor(driver_user("outsider")).post(base + "arrive/").status_code == 404
    history = driver.get("/api/v1/driver/history/").json()
    assert history["trips"] == 1 and history["kg_hauled"] == "9.60"
    photo_url = f"/api/v1/driver/photos/{photo['photos'][0]}/"
    assert driver.get(photo_url).status_code == 200 and actor(people["warehouse"]).get(photo_url).status_code == 200
    assert actor(people["resident"]).get(photo_url).status_code == 403


@pytest.fixture
def on_van(qualified_order, settings):  # noqa: F811
    settings.VERIFIED_COLLECTION = True
    settings.COLLECTION_SECRET = "test-only-collection-key"
    people, order, _ = qualified_order
    order.handover = "lobby"
    order.save(update_fields=["handover"])
    warehouse = _pack_and_assign(people, order, 2)
    assert _stage(warehouse, order, "dispatch").status_code == 200
    return people, order


def test_coordinator_code_confirms_the_community_handover(on_van):
    people, order = on_van
    driver, coordinator = actor(people["driver-assigned"]), actor(people["coordinator"])
    community = next(group for group in driver.get("/api/v1/driver/tasks/").json()["communities"])
    assert community["apartment_id"] == order.apartment_id and community["bags"] == 1 and community["loaded"] == 0
    assert driver.post("/api/v1/driver/manifest/load/", {"order_ids": [order.pk]}, format="json").json()["communities"][0]["loaded"] == 1
    assert driver.post("/api/v1/driver/manifest/load/", {"order_ids": [order.pk + 999]}, format="json").status_code == 409

    base = f"/api/v1/driver/communities/{order.apartment_id}/"
    arrived = driver.post(base + "arrive/").json()
    assert arrived["handover"]["order_ids"] == [order.pk]
    assert driver.post(base + "handover/", {"code": "1234"}).status_code == 409  # no code issued yet
    waiting = coordinator.get("/api/v1/coordinator/driver-handovers/").json()
    assert waiting[0]["driver"] == "driver-assigned"
    assert actor(people["other-coordinator"]).post(f"/api/v1/coordinator/driver-handovers/{waiting[0]['id']}/code/").status_code == 404
    code = coordinator.post(f"/api/v1/coordinator/driver-handovers/{waiting[0]['id']}/code/").json()["code"]
    wrong = "0000" if code != "0000" else "1111"
    for _ in range(5):
        assert driver.post(base + "handover/", {"code": wrong}).status_code == 409
    locked = driver.post(base + "handover/", {"code": code})
    assert locked.status_code == 409 and "Too many" in locked.json()["detail"]
    CommunityHandover.objects.update(locked_until=None)
    confirmed = driver.post(base + "handover/", {"code": code}).json()
    assert confirmed["handover"]["confirmed_at"] and confirmed["handover"]["received_by_name"] == people["coordinator"].username
    assert Fulfillment.objects.get(pk=order.pk).drop_off_at is not None

    proof = driver.post(base + "proof/", {"received_by_name": "Tower B desk"}, format="multipart")
    assert proof.status_code == 409
    done = driver.post(base + "proof/", {
        "received_by_name": "Tower B desk", "photo": SimpleUploadedFile("drop.jpg", JPEG),
        "signature": SimpleUploadedFile("sign.png", PNG),
    }, format="multipart").json()
    assert done["handover"]["proof_at"] and done["handover"]["signature"]
    assert driver.get("/api/v1/driver/history/").json()["entries"][0]["kind"] == "community"


def test_without_verified_collection_the_handover_leaves_orders_for_per_order_handoff(on_van, settings):
    people, order = on_van
    settings.VERIFIED_COLLECTION = False
    driver, coordinator = actor(people["driver-assigned"]), actor(people["coordinator"])
    base = f"/api/v1/driver/communities/{order.apartment_id}/"
    driver.post(base + "arrive/")
    handover = coordinator.get("/api/v1/coordinator/driver-handovers/").json()[0]
    code = coordinator.post(f"/api/v1/coordinator/driver-handovers/{handover['id']}/code/").json()["code"]
    assert driver.post(base + "handover/", {"code": code}).status_code == 200
    assert Fulfillment.objects.get(pk=order.pk).drop_off_at is None


def test_drivers_report_incidents_that_staff_acknowledge(on_van):
    people, order = on_van
    driver = actor(people["driver-assigned"])
    report = {"request_key": str(uuid4()), "kind": "gate_access", "delay_minutes": 30,
              "description": "Service gate closed", "apartment_id": order.apartment_id}
    created = driver.post("/api/v1/driver/incidents/", {**report, "photo": SimpleUploadedFile("gate.jpg", JPEG)}, format="multipart")
    assert created.status_code == 201 and len(created.json()["photos"]) == 1
    assert driver.post("/api/v1/driver/incidents/", report, format="multipart").status_code == 200
    assert actor(driver_user("stranger")).post("/api/v1/driver/incidents/", {**report, "request_key": str(uuid4())}, format="multipart").status_code == 403
    warehouse = actor(people["warehouse"])
    queue = warehouse.get("/api/v1/staff/delivery-incidents/").json()
    assert queue[0]["driver"] == "driver-assigned" and queue[0]["status"] == "open"
    acknowledged = warehouse.post(f"/api/v1/staff/delivery-incidents/{queue[0]['id']}/acknowledge/", {"response": "Calling the RWA"}).json()
    assert acknowledged["status"] == "acknowledged"
    assert driver.get("/api/v1/driver/incidents/").json()[0]["response"] == "Calling the RWA"
    assert actor(people["resident"]).get("/api/v1/staff/delivery-incidents/").status_code == 403


def test_driver_profile_is_private_to_drivers(on_van):
    people, _ = on_van
    driver = actor(people["driver-assigned"])
    assert driver.patch("/api/v1/driver/profile/", {"vehicle_number": "ts 07 ub  4412", "vehicle_type": "Reefer van"}, format="json").json() == {
        "vehicle_number": "TS 07 UB 4412", "vehicle_type": "Reefer van",
    }
    assert driver.get("/api/v1/driver/tasks/").json()["driver"]["vehicle_number"] == "TS 07 UB 4412"
    assert actor(people["coordinator"]).get("/api/v1/driver/tasks/").status_code == 403
