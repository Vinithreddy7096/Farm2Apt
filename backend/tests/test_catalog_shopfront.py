import pytest

from test_catalog import CATALOG, STAFF, create_listing, eligible_resident
from test_procurement import actor, pilot  # noqa: F401  (pytest fixture)

pytestmark = pytest.mark.django_db


def test_procurement_describes_products_for_the_shopfront(pilot):
    people, _ = pilot
    buyer = actor(people["procurement"])
    resident = eligible_resident(people)
    product, pack = create_listing(buyer)
    details = {
        "category": "leafy", "organic": True, "grade": "A+", "origin": "Shamshabad", "distance_km": 38,
        "storage_tip": "Refrigerate and use within 2 days.", "image_url": "/landing/produce.jpg",
    }
    updated = buyer.patch(f"{STAFF}products/{product['id']}/", details, format="json")
    assert updated.status_code == 200, updated.json()
    assert {key: updated.json()[key] for key in details} == details
    listed = resident.get(CATALOG).json()["packs"][0]
    assert {key: listed[key] for key in details} == details
    assert listed["product_id"] == product["id"]
    # Shopfront details never change what the resident pays.
    assert listed["price_version"] == pack["price_version"]


@pytest.mark.parametrize(("field", "value"), [
    ("image_url", "javascript:alert(1)"), ("image_url", "//evil.example/x.png"), ("image_url", "http://plain.example/x.png"),
    ("distance_km", 501), ("category", "sweets"), ("grade", "B"),
])
def test_shopfront_validation(pilot, field, value):
    people, _ = pilot
    buyer = actor(people["procurement"])
    product, _ = create_listing(buyer)
    response = buyer.patch(f"{STAFF}products/{product['id']}/", {field: value}, format="json")
    assert response.status_code == 400 and field in response.json()


def test_product_unit_stays_fixed_and_only_procurement_edits(pilot):
    people, _ = pilot
    buyer = actor(people["procurement"])
    product, _ = create_listing(buyer)
    path = f"{STAFF}products/{product['id']}/"
    assert buyer.patch(path, {"unit": "piece", "origin": "Kolar"}, format="json").json()["unit"] == "kg"
    for role in ("resident", "farmer", "finance", "warehouse"):
        assert actor(people[role]).patch(path, {"origin": "X"}, format="json").status_code == 403


def test_mrp_is_shown_but_never_below_the_price(pilot):
    people, _ = pilot
    buyer = actor(people["procurement"])
    resident = eligible_resident(people)
    _, pack = create_listing(buyer)
    path = f"{STAFF}packs/{pack['id']}/"
    assert buyer.patch(path, {"mrp_paise": 6000}, format="json").status_code == 400
    with_mrp = buyer.patch(path, {"mrp_paise": 8800}, format="json")
    assert with_mrp.status_code == 200 and with_mrp.json()["mrp_paise"] == 8800
    assert resident.get(CATALOG).json()["packs"][0]["mrp_paise"] == 8800
    # Raising the price above the MRP must come with a new MRP.
    assert buyer.patch(path, {"price_paise": 9000}, format="json").status_code == 400
    assert buyer.patch(path, {"price_paise": 9000, "mrp_paise": None}, format="json").status_code == 200
