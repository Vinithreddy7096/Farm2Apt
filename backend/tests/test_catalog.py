from uuid import uuid4

import pytest
from rest_framework.test import APIClient

from accounts.models import Apartment, ApartmentMembership
from inventory.services import reserve_stock, restrict_lot
from test_procurement import actor, pilot
from test_receiving import issue, receipt

pytestmark = pytest.mark.django_db

CATALOG = "/api/v1/catalog/"
STAFF = "/api/v1/staff/catalog/"


def create_listing(buyer, *, published=True, inventory_quantity="1.000", unit="kg"):
    product = buyer.post(STAFF + "products/", {
        "name": "Company tomatoes", "description": "Seasonal tomatoes for pickup.", "unit": unit,
    }, format="json")
    assert product.status_code == 201, product.json()
    product = product.json()
    pack = buyer.post(STAFF + "packs/", {
        "product_id": product["id"], "name": "Family pack", "inventory_quantity": inventory_quantity,
        "price_paise": 6500, "published": published,
    }, format="json")
    assert pack.status_code == 201, pack.json()
    return product, pack.json()


def map_lot(buyer, product_id, lot_id):
    return buyer.post(STAFF + "lot-mappings/", {"product_id": product_id, "lot_id": lot_id}, format="json")


def eligible_resident(people):
    apartment = Apartment.objects.create(name="Synthetic apartment", pilot_approved=True)
    ApartmentMembership.objects.create(user=people["resident"], apartment=apartment)
    return actor(people["resident"])


def test_only_procurement_staff_can_manage_catalog(pilot):
    people, _ = pilot
    buyer = actor(people["procurement"])
    for role in ("resident", "farmer", "finance", "warehouse"):
        client = actor(people[role])
        assert client.get(STAFF).status_code == 403
        assert client.post(STAFF + "products/", {"name": "Forbidden", "unit": "kg"}, format="json").status_code == 403
        assert client.post(STAFF + "packs/", {}, format="json").status_code == 403
        assert client.patch(STAFF + "packs/1/", {}, format="json").status_code == 403
        assert client.post(STAFF + "lot-mappings/", {}, format="json").status_code == 403
    product, pack = create_listing(buyer, published=False)
    state = buyer.get(STAFF)
    assert state.status_code == 200
    assert "no-store" in state["Cache-Control"]
    assert state.json() == {"products": [product], "packs": [pack], "unmapped_lots": []}
    assert buyer.post(STAFF + "packs/", {
        "product_id": product["id"], "name": "Invalid", "inventory_quantity": "1.001",
        "price_paise": 0, "published": True,
    }, format="json").status_code == 400


def test_listing_publication_and_version_follow_sellable_terms(pilot):
    people, _ = pilot
    resident = eligible_resident(people)
    buyer = actor(people["procurement"])
    _, draft = create_listing(buyer, published=False)
    assert resident.get(CATALOG).json() == {"packs": []}
    path = f"{STAFF}packs/{draft['id']}/"
    first = buyer.patch(path, {"published": True}, format="json")
    assert first.status_code == 200
    published = resident.get(CATALOG).json()["packs"][0]
    assert published == {
        "id": draft["id"], "product_name": "Company tomatoes", "name": "Family pack",
        "description": "Seasonal tomatoes for pickup.", "unit": "kg", "inventory_quantity": "1.000",
        "price_paise": 6500, "price_version": first.json()["price_version"], "available_packs": 0,
        "product_id": draft["product_id"], "category": "vegetables", "organic": False, "grade": "",
        "origin": "", "distance_km": None, "storage_tip": "", "image_url": "", "mrp_paise": None,
    }
    assert first.json()["price_version"] != draft["price_version"]
    revised = buyer.patch(path, {"price_paise": 6800}, format="json").json()
    assert revised["price_version"] != published["price_version"]
    assert resident.get(CATALOG).json()["packs"][0]["price_paise"] == 6800
    repeated = buyer.patch(path, {"price_paise": 6800}, format="json").json()
    assert repeated["price_version"] == revised["price_version"]


def test_eligibility_requires_approved_apartment_and_active_membership(pilot):
    people, _ = pilot
    assert APIClient().get(CATALOG).status_code == 403
    client = actor(people["resident"])
    assert client.get(CATALOG).status_code == 403
    apartment = Apartment.objects.create(name="Pending community")
    membership = ApartmentMembership.objects.create(user=people["resident"], apartment=apartment)
    assert client.get(CATALOG).status_code == 403
    apartment.pilot_approved = True
    apartment.save(update_fields=["pilot_approved"])
    assert client.get(CATALOG).status_code == 200
    membership.active = False
    membership.save(update_fields=["active"])
    assert client.get(CATALOG).status_code == 403
    assert actor(people["procurement"]).get(CATALOG).status_code == 403


def test_catalog_counts_complete_packs_per_explicitly_mapped_eligible_lot(pilot):
    people, order = issue(pilot)
    resident = eligible_resident(people)
    buyer = actor(people["procurement"])
    receiver = actor(people["warehouse"])
    product, _ = create_listing(buyer)
    other_product, _ = create_listing(buyer, unit="piece", published=False)

    def receive(accepted, quarantined="0"):
        response = receiver.post(order + "receipts/", receipt(
            accepted=accepted, quarantined=quarantined, rejected="0", rejected_reason="",
            quarantine_reason="Inspect again" if quarantined != "0" else "",
        ), format="json")
        assert response.status_code == 201, response.json()
        return response.json()["lot"]["id"]

    first = receive("1.550")
    second = receive("1.550")
    restricted = receive("2")
    held = receive("0", quarantined="3.900")
    unmapped = receive("1")
    for lot_id in (first, second, restricted, held):
        assert map_lot(buyer, product["id"], lot_id).status_code == 201
    assert map_lot(buyer, product["id"], first).status_code == 200
    assert map_lot(buyer, other_product["id"], unmapped).status_code == 400
    assert [lot["id"] for lot in buyer.get(STAFF).json()["unmapped_lots"]] == [unmapped]
    restrict_lot(restricted, people["warehouse"], "Synthetic recall")
    projection = resident.get(CATALOG).json()["packs"][0]
    assert projection["available_packs"] == 1
    assert not {"supplier_id", "supplier_username", "lot", "lot_ids", "purchase_price_paise"} & projection.keys()
    reserve_stock(first, "1.000", uuid4())
    assert resident.get(CATALOG).json()["packs"][0]["available_packs"] == 1
    reserve_stock(second, "1.000", uuid4())
    assert resident.get(CATALOG).json()["packs"][0]["available_packs"] == 0
