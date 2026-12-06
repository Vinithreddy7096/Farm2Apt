from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from django.contrib.auth.models import Group
from django.db import close_old_connections
from rest_framework.test import APIClient

from accounts.models import SupplierProfile, User
from suppliers.models import SupplyOffer

ORDERS = "/api/v1/staff/purchase-orders/"
RECEIVING = "/api/v1/staff/receiving-orders/"


@pytest.fixture
def pilot():
    people = {}
    for role in ("procurement", "warehouse", "finance", "farmer", "resident"):
        user = User.objects.create_user(role, is_staff=role in {"procurement", "warehouse", "finance"})
        if user.is_staff:
            user.groups.add(Group.objects.create(name=role))
        people[role] = user
    supplier = SupplierProfile.objects.create(user=people["farmer"], status="approved")
    offer = SupplyOffer.objects.create(
        supplier=supplier, submission_key=uuid4(), submission_digest="0"*64,
        product="Tomatoes", quantity="10", unit="kg", expected_price_paise=4500,
        harvest_start="2026-12-08", harvest_end="2026-12-10", state="reviewed",
    )
    return people, offer


def actor(user):
    client = APIClient(enforce_csrf_checks=True)
    client.force_login(user)
    client.get("/api/v1/auth/csrf/")
    client.credentials(HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value)
    return client


def terms(offer, **changes):
    return {"offer_id": offer.pk, "quantity": "10", "price_paise": 4500, **changes}


def run_concurrently(*operations):
    gate = Barrier(len(operations), timeout=10)

    def run(operation):
        close_old_connections()
        try:
            gate.wait()
            return operation()
        finally:
            close_old_connections()

    with ThreadPoolExecutor(len(operations)) as pool:
        return list(pool.map(run, operations))


@pytest.mark.django_db
def test_purchase_order_conversion_audit_and_permissions(pilot):
    people, offer = pilot
    buyer, warehouse = actor(people["procurement"]), actor(people["warehouse"])
    for name in ("finance", "warehouse", "farmer", "resident"):
        assert actor(people[name]).post(ORDERS, terms(offer), format="json").status_code == 403
    assert buyer.post(ORDERS, terms(offer, quantity="9"), format="json").status_code == 400
    payload = terms(offer, quantity="9", reason="Smaller packing run")
    created = buyer.post(ORDERS, payload, format="json")
    assert created.status_code == 201
    order = created.json()
    assert (order["original_quantity"], order["unit"], order["status"]) == ("10.000", "kg", "draft")
    url = f"{ORDERS}{order['id']}/"
    assert buyer.post(ORDERS, payload, format="json").status_code == 200
    assert buyer.post(ORDERS, terms(offer), format="json").status_code == 409
    assert warehouse.get(url).status_code == 404
    assert buyer.patch(url, {"price_paise": 4400}, format="json").status_code == 400
    assert buyer.patch(url, {"price_paise": 4400, "reason": "Agreed rate"}, format="json").status_code == 200
    assert buyer.post(ORDERS, payload, format="json").status_code == 200
    assert buyer.post(url + "issue/", {"quantity": "9", "price_paise": 4500}, format="json").status_code == 409
    confirmed = {"quantity": "9", "price_paise": 4400}
    assert buyer.post(url + "issue/", confirmed, format="json").status_code == 200
    assert buyer.post(url + "issue/", confirmed, format="json").status_code == 200
    assert buyer.patch(url, {"quantity": "8", "reason": "Too late"}, format="json").status_code == 409
    issued = buyer.get(url).json()
    assert [entry["action"] for entry in issued["history"]] == ["created", "terms_changed", "issued"]
    assert issued["history"][1]["before"]["price_paise"] == 4500
    assert issued["history"][1]["after"]["price_paise"] == 4400
    assert warehouse.get(url).status_code == 200
    assert "price_paise" not in warehouse.get(url).json()
    assert "no-store" in buyer.get(url)["Cache-Control"]


@pytest.mark.django_db
def test_warehouse_projection_is_issued_only_for_dual_role_staff(pilot):
    people, offer = pilot
    people["procurement"].groups.add(Group.objects.get(name="warehouse"))
    dual = actor(people["procurement"])
    order = dual.post(ORDERS, terms(offer), format="json").json()
    assert dual.get(RECEIVING).json() == []
    assert dual.get(f"{RECEIVING}{order['id']}/").status_code == 404
    assert dual.post(f"{ORDERS}{order['id']}/issue/", {"quantity": "10", "price_paise": 4500}, format="json").status_code == 200
    assert "price_paise" not in dual.get(RECEIVING).json()[0]
    assert "price_paise" not in dual.get(f"{RECEIVING}{order['id']}/").json()


@pytest.mark.django_db
def test_conversion_rechecks_offer_and_supplier(pilot):
    people, offer = pilot
    buyer = actor(people["procurement"])
    offer.state = "submitted"
    offer.save(update_fields=["state"])
    assert buyer.post(ORDERS, terms(offer), format="json").status_code == 409
    offer.state = "reviewed"
    offer.save(update_fields=["state"])
    offer.supplier.status = "suspended"
    offer.supplier.save(update_fields=["status"])
    assert buyer.post(ORDERS, terms(offer), format="json").status_code == 409


@pytest.mark.django_db(transaction=True)
def test_concurrent_matching_conversion_returns_one_order(pilot):
    people, offer = pilot

    def submit():
        response = actor(people["procurement"]).post(ORDERS, terms(offer), format="json")
        return response.status_code, response.json()

    first, second = run_concurrently(submit, submit)
    assert sorted([first[0], second[0]]) == [200, 201]
    assert first[1]["id"] == second[1]["id"]
