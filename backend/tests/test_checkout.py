from datetime import timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from django.utils import timezone

from accounts.models import Apartment, ApartmentMembership, User
from inventory.models import Reservation, StockLot
from test_inventory import received_lot
from test_procurement import actor, pilot, run_concurrently


pytestmark = pytest.mark.django_db
CHECKOUT = "/api/v1/checkout/"
ORDERS = "/api/v1/orders/"
STAFF = "/api/v1/staff/resident-orders/"


def test_signed_in_customer_cannot_checkout_without_a_membership():
    client = actor(User.objects.create_user("unscoped"))
    response = client.post(CHECKOUT + "quote/", {
        "apartment_id": 1, "window_id": 1, "items": [{"pack_id": 1, "quantity": 1}],
    }, format="json")
    assert response.status_code == 403


@pytest.fixture
def shop(pilot):
    from catalog.models import LotProductMapping, Product, SellablePack
    from communities.models import DeliveryWindow

    people, lot_id = received_lot(pilot)
    apartment = Apartment.objects.create(name="Gulmohar Residency", pilot_approved=True)
    window = DeliveryWindow.objects.create(
        apartment=apartment, starts_at=timezone.now() + timedelta(days=1),
        ends_at=timezone.now() + timedelta(days=1, hours=2), delivery_fee_paise=500,
    )
    for user in (people["resident"], User.objects.create_user("neighbor")):
        ApartmentMembership.objects.create(apartment=apartment, user=user)
    product = Product.objects.create(name="Tomatoes", description="Seasonal tomatoes", unit="kg")
    LotProductMapping.objects.create(product=product, lot_id=lot_id)
    pack = SellablePack.objects.create(product=product, name="2 kg", inventory_quantity="2", price_paise=18000, published=True)
    return people, window, pack, lot_id


def payload(window, pack, quantity=1):
    return {"apartment_id": window.apartment_id, "window_id": window.pk, "items": [{"pack_id": pack.pk, "quantity": quantity}]}


def post(client, body, *, quote=False):
    return client.post(CHECKOUT + ("quote/" if quote else ""), body, format="json")


def placement(client, body):
    quote = post(client, body, quote=True)
    assert quote.status_code == 200, quote.data
    return {**body, "quote_version": quote.json()["quote_version"], "request_key": str(uuid4())}


def test_order_snapshot_replay_ownership_and_idempotent_cancel(shop, settings):
    people, window, pack, lot_id = shop
    resident, staff = actor(people["resident"]), actor(people["procurement"])
    body = placement(resident, payload(window, pack, 2))
    response = post(resident, body)
    assert response.status_code == 201
    order = response.json()
    assert order["status"] == "staged"
    assert order["total_paise"] == 36500
    assert "reservation_id" not in order["items"][0]
    assert resident.get(ORDERS).json()["orders"] == [order]
    assert resident.get(f"{ORDERS}{order['id']}/").json() == order
    outsider = actor(User.objects.get(username="neighbor"))
    assert outsider.get(f"{ORDERS}{order['id']}/").status_code == 404
    assert outsider.get(ORDERS).json() == {"orders": []}
    assert post(resident, body).status_code == 200
    assert post(resident, {**body, "items": [{"pack_id": pack.pk, "quantity": 1}]}).status_code == 409
    cancel = f"{STAFF}{order['id']}/cancel/"
    assert resident.post(cancel, {"reason": "Pilot rehearsal"}, format="json").status_code == 403
    for _ in range(2):
        cancelled = staff.post(cancel, {"reason": "Pilot rehearsal"}, format="json")
        assert cancelled.status_code == 200
        assert cancelled.json()["status"] == "cancelled"
    assert Reservation.objects.filter(lot_id=lot_id, state="released").count() == 1
    assert StockLot.objects.get(pk=lot_id).reserved == 0
    pack.price_paise = 19000
    pack.save(update_fields=["price_paise"])
    window.active = False
    window.save(update_fields=["active"])
    settings.STAGED_CHECKOUT_ENABLED = False
    replay = post(resident, body)
    assert replay.status_code == 200
    assert replay.json()["status"] == "cancelled"
    assert replay.json()["total_paise"] == 36500
    assert replay.json()["items"][0]["price_paise"] == 18000


def test_price_change_requires_new_confirmation_and_window_is_rechecked(shop):
    people, window, pack, lot_id = shop
    resident = actor(people["resident"])
    body = placement(resident, payload(window, pack))
    pack.price_paise = 20000
    pack.save(update_fields=["price_paise"])
    stale = post(resident, body)
    assert stale.status_code == 409
    assert stale.json()["code"] == "quote_changed"
    assert stale.json()["quote"]["total_paise"] == 20500
    assert not Reservation.objects.filter(lot_id=lot_id).exists()
    body["quote_version"] = stale.json()["quote"]["quote_version"]
    body["request_key"] = str(uuid4())
    window.active = False
    window.save(update_fields=["active"])
    unavailable = post(resident, body)
    assert unavailable.status_code == 409
    assert unavailable.json()["code"] == "window_unavailable"


def test_cross_apartment_and_membership_revocation_deny_placement(shop):
    people, window, pack, _ = shop
    resident = actor(people["resident"])
    body = placement(resident, payload(window, pack))
    other = Apartment.objects.create(name="Other community", pilot_approved=True)
    assert post(resident, {**body, "apartment_id": other.pk}).status_code == 403
    ApartmentMembership.objects.filter(user=people["resident"]).update(active=False)
    assert post(resident, body).status_code == 403


def test_multi_line_conflict_rolls_back_all_writes(shop, monkeypatch):
    from catalog.models import SellablePack
    from inventory.services import InventoryConflict
    from orders import services
    from orders.models import Order

    people, window, pack, lot_id = shop
    other_pack = SellablePack.objects.create(
        product=pack.product, name="1 kg", inventory_quantity="1", price_paise=9500, published=True,
    )
    resident = actor(people["resident"])
    request = payload(window, pack)
    request["items"].append({"pack_id": other_pack.pk, "quantity": 1})
    body = placement(resident, request)
    reserve = services.reserve_stock
    calls = []

    def reject_second(*args, **kwargs):
        calls.append(args)
        if len(calls) == 2:
            raise InventoryConflict("Stock changed")
        return reserve(*args, **kwargs)

    monkeypatch.setattr(services, "reserve_stock", reject_second)
    response = post(resident, body)
    assert response.status_code == 409
    assert response.json()["code"] == "stock_unavailable"
    assert len(calls) == 2
    assert not Order.objects.exists()
    assert not Reservation.objects.exists()
    assert StockLot.objects.get(pk=lot_id).reserved == 0


def test_allocator_preserves_the_larger_lot_for_two_smaller_lines(shop):
    from catalog.models import LotProductMapping, SellablePack
    from inventory.services import adjust_stock
    from procurement.receiving import post_receipt

    people, window, pack, lot_id = shop
    warehouse = people["warehouse"]
    order_id = StockLot.objects.get(pk=lot_id).receipt.order_id
    adjust_stock(lot_id, Decimal("2"), uuid4(), warehouse, "Synthetic recount")
    smaller, _ = post_receipt(
        warehouse, order_id, uuid4(), "kg", accepted=Decimal("4"), rejected=Decimal("0"),
        quarantined=Decimal("0"), rejected_reason="", quarantine_reason="",
    )
    LotProductMapping.objects.create(product=pack.product, lot=smaller.lot)
    three_kg_packs = [
        SellablePack.objects.create(
            product=pack.product, name=name, inventory_quantity="3", price_paise=25000, published=True,
        ) for name in ("3 kg produce box", "3 kg kitchen box")
    ]
    cart = payload(window, pack, 2)
    cart["items"].extend({"pack_id": other.pk, "quantity": 1} for other in three_kg_packs)
    resident = actor(people["resident"])
    response = post(resident, placement(resident, cart))
    assert response.status_code == 201
    quantities = Reservation.objects.values_list("lot_id", "quantity").order_by("lot_id")
    assert list(quantities) == [(lot_id, Decimal("3")), (lot_id, Decimal("3")), (smaller.lot.pk, Decimal("4"))]


@pytest.mark.django_db(transaction=True)
def test_two_residents_cannot_checkout_the_last_complete_line(shop):
    people, window, pack, lot_id = shop
    resident, neighbor = people["resident"], User.objects.get(username="neighbor")
    # Each buyer sees both remaining packs before they compete for them.
    body1 = placement(actor(resident), payload(window, pack, 2))
    body2 = placement(actor(neighbor), payload(window, pack, 2))
    results = run_concurrently(
        lambda: post(actor(resident), body1).status_code,
        lambda: post(actor(neighbor), body2).status_code,
    )
    assert sorted(results) == [201, 409]
    assert Reservation.objects.filter(lot_id=lot_id, state="active").count() == 1


@pytest.mark.django_db(transaction=True)
def test_same_key_concurrently_returns_one_order(shop):
    people, window, pack, lot_id = shop
    resident = people["resident"]
    body = placement(actor(resident), payload(window, pack, 2))

    def submit():
        response = post(actor(resident), body)
        return response.status_code, response.json()["id"]

    results = run_concurrently(submit, submit)
    assert sorted(status for status, _ in results) == [200, 201]
    assert len({pk for _, pk in results}) == 1
    assert Reservation.objects.filter(lot_id=lot_id, state="active").count() == 1
