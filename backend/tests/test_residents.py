from uuid import uuid4

import pytest

from accounts.models import User
from residents.models import SupportTicket
from test_checkout import payload, placement, post, shop  # noqa: F401  (pytest fixture)
from test_procurement import actor, pilot  # noqa: F401  (pytest fixture)

pytestmark = pytest.mark.django_db
FAVORITES = "/api/v1/favorites/"
BASKETS = "/api/v1/baskets/"
TICKETS = "/api/v1/support/tickets/"
STAFF_TICKETS = "/api/v1/staff/support-tickets/"


def test_favorites_are_private_idempotent_and_need_a_membership(shop):
    people, _, pack, _ = shop
    resident = actor(people["resident"])
    product_id = pack.product_id
    assert resident.post(FAVORITES, {"product_id": product_id}, format="json").status_code == 201
    assert resident.post(FAVORITES, {"product_id": product_id}, format="json").status_code == 200
    assert resident.get(FAVORITES).json() == {"favorites": [product_id]}
    neighbor = actor(User.objects.get(username="neighbor"))
    assert neighbor.get(FAVORITES).json() == {"favorites": []}
    # Only products with a published pack can be saved.
    pack.published = False
    pack.save()
    assert neighbor.post(FAVORITES, {"product_id": product_id}, format="json").status_code == 404
    assert resident.delete(f"{FAVORITES}{product_id}/").status_code == 204
    assert resident.get(FAVORITES).json() == {"favorites": []}
    outsider = actor(User.objects.create_user("outsider"))
    assert outsider.get(FAVORITES).status_code == 403


def test_saved_baskets_belong_to_one_member_and_price_current_packs(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    body = {"name": "Saturday basket", "apartment_id": window.apartment_id, "items": [{"pack_id": pack.pk, "quantity": 2}]}
    created = resident.post(BASKETS, body, format="json")
    assert created.status_code == 201, created.json()
    basket = created.json()
    assert basket["active"] is True
    assert basket["estimated_total_paise"] == 36000
    assert basket["items"] == [{
        "pack_id": pack.pk, "quantity": 2, "product_name": "Tomatoes", "name": "2 kg", "price_paise": 18000, "available": True,
    }]
    assert resident.post(BASKETS, {**body, "items": [{"pack_id": pack.pk, "quantity": 21}]}, format="json").status_code == 400
    assert resident.post(BASKETS, {**body, "apartment_id": 999999}, format="json").status_code == 400

    paused = resident.patch(f"{BASKETS}{basket['id']}/", {"active": False, "name": "Pantry"}, format="json").json()
    assert (paused["active"], paused["name"]) == (False, "Pantry")
    pack.price_paise = 20000
    pack.save()
    assert resident.get(BASKETS).json()["baskets"][0]["estimated_total_paise"] == 40000
    pack.published = False
    pack.save()
    listed = resident.get(BASKETS).json()["baskets"][0]
    assert listed["items"][0]["available"] is False and listed["estimated_total_paise"] == 0

    neighbor = actor(User.objects.get(username="neighbor"))
    assert neighbor.get(BASKETS).json() == {"baskets": []}
    assert neighbor.patch(f"{BASKETS}{basket['id']}/", {"active": True}, format="json").status_code == 404
    assert neighbor.delete(f"{BASKETS}{basket['id']}/").status_code == 404
    assert resident.delete(f"{BASKETS}{basket['id']}/").status_code == 204
    assert resident.get(BASKETS).json() == {"baskets": []}


def test_support_tickets_are_idempotent_private_and_answered_by_procurement(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    order = post(resident, placement(resident, payload(window, pack))).json()
    body = {
        "request_key": str(uuid4()), "category": "missing_item", "subject": "Tomatoes missing",
        "description": "The 2 kg tomato pack was not in my bag.", "order_id": order["id"],
    }
    created = resident.post(TICKETS, body, format="json")
    assert created.status_code == 201, created.json()
    ticket = created.json()
    assert (ticket["status"], ticket["order_id"], ticket["response"]) == ("open", order["id"], "")
    assert resident.post(TICKETS, body, format="json").status_code == 200
    assert resident.post(TICKETS, {**body, "subject": "Different"}, format="json").status_code == 409
    assert resident.get(TICKETS).json()["tickets"] == [ticket]

    neighbor = actor(User.objects.get(username="neighbor"))
    assert neighbor.post(TICKETS, {**body, "request_key": str(uuid4())}, format="json").status_code == 400
    assert neighbor.get(TICKETS).json() == {"tickets": []}
    general = neighbor.post(TICKETS, {**body, "request_key": str(uuid4()), "category": "other"} | {"order_id": None}, format="json")
    assert general.status_code == 400  # order_id must be omitted, not null
    general = {key: value for key, value in body.items() if key != "order_id"}
    assert neighbor.post(TICKETS, {**general, "request_key": str(uuid4())}, format="json").status_code == 201

    respond = f"{STAFF_TICKETS}{ticket['id']}/respond/"
    reply = {"status": "resolved", "response": "Refund of the tomato pack is on its way."}
    assert resident.post(respond, reply, format="json").status_code == 403
    assert resident.get(STAFF_TICKETS).status_code == 403
    staff = actor(people["procurement"])
    queue = staff.get(STAFF_TICKETS + "?status=open").json()["tickets"]
    assert {entry["resident"] for entry in queue} == {"resident", "neighbor"}
    answered = staff.post(respond, reply, format="json")
    assert answered.status_code == 200, answered.json()
    assert answered.json()["status"] == "resolved" and answered.json()["resolved_at"]
    assert staff.post(respond, reply, format="json").status_code == 409
    mine = resident.get(TICKETS).json()["tickets"][0]
    assert (mine["status"], mine["response"]) == ("resolved", reply["response"])
    assert "resident_id" not in mine
    assert SupportTicket.objects.get(pk=ticket["id"]).responded_by_id == people["procurement"].pk


def test_support_tickets_without_an_order_need_a_membership():
    outsider = actor(User.objects.create_user("no-home"))
    body = {"request_key": str(uuid4()), "category": "other", "subject": "Hello", "description": "Where do you deliver?"}
    assert outsider.post(TICKETS, body, format="json").status_code == 403


def test_account_summarises_the_resident_and_their_homes(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    resident.post(FAVORITES, {"product_id": pack.product_id}, format="json")
    account = resident.get("/api/v1/account/").json()
    assert account["username"] == people["resident"].username
    assert account["favorites"] == 1 and account["orders"] == 0 and account["baskets"] == 0
    assert [home["name"] for home in account["homes"]] == ["Gulmohar Residency"]
    assert account["homes"][0]["apartment_id"] == window.apartment_id
