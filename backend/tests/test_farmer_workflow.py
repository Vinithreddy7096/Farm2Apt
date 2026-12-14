from decimal import Decimal
from uuid import uuid4

import pytest
from django.contrib.auth.models import Group
from django.core.files.uploadedfile import SimpleUploadedFile

from accounts.models import SupplierProfile, User
from farmers.models import PayoutAccount, SupplierDocument
from procurement.models import PurchaseOrder
from procurement.receiving import post_receipt
from suppliers.models import SupplyOffer
from test_procurement import actor, pilot  # noqa: F401  (pilot is a fixture)

pytestmark = pytest.mark.django_db

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
PDF = b"%PDF-1.4\n" + b"0" * 64
BANK = {
    "holder_name": "Ramesh Reddy", "bank_name": "State Bank of India", "account_number": "30012345674829",
    "confirm_account_number": "30012345674829", "ifsc": "sbin0020412", "upi_id": "ramesh@okicici",
}
DETAILS = {
    "full_name": "Ramesh  Reddy", "mobile": "9849054321", "village": "Kanakamamidi", "district": "Ranga Reddy",
    "pin_code": "501503",
}


def upload(client, kind, content=JPEG, name="photo.jpg", **links):
    return client.post("/api/v1/supplier/documents/", {
        "kind": kind, "file": SimpleUploadedFile(name, content, content_type="image/jpeg"), **links,
    }, format="multipart")


def staff(name, role):
    user = User.objects.create_user(name, is_staff=True)
    user.groups.add(Group.objects.get_or_create(name=role)[0])
    return user


def complete_application(client):
    assert client.patch("/api/v1/supplier/application/", DETAILS, format="json").status_code == 200
    farm = client.post("/api/v1/supplier/farms/", {
        "name": "Reddy Green Farms", "area_acres": "4.50", "farming_type": "organic", "irrigation": ["drip", "borewell"],
        "latitude": "17.30650", "longitude": "78.13620", "crops": [{"crop": "Tomatoes", "acres": "1.5"}],
        "season": "rabi",
    }, format="json")
    assert farm.status_code == 201, farm.json()
    for kind in ("identity_front", "identity_back", "land_record"):
        assert upload(client, kind).status_code == 201
    assert upload(client, "bank_proof", PDF, "passbook.pdf").status_code == 201
    for _ in range(2):
        assert upload(client, "farm_photo", farm_id=farm.json()["id"]).status_code == 201
    assert client.post("/api/v1/supplier/payout-accounts/", BANK, format="json").status_code == 201
    return farm.json()


def test_a_signed_in_person_can_apply_and_submit_once_every_step_is_done():
    person = User.objects.create_user("new-grower")
    farmer = actor(person)
    assert farmer.get("/api/v1/me/").json()["roles"] == []
    started = farmer.post("/api/v1/supplier/apply/", {"supplier_type": "fpo"}, format="json")
    assert started.status_code == 201
    assert started.json()["status"] == "pending" and started.json()["editable"] is True
    assert farmer.post("/api/v1/supplier/apply/", {}, format="json").status_code == 200
    assert farmer.get("/api/v1/me/").json()["roles"] == ["farmer"]

    blocked = farmer.post("/api/v1/supplier/application/submit/")
    assert blocked.status_code == 400 and "farm_photos" in blocked.json()["missing"]
    assert farmer.patch("/api/v1/supplier/application/", {"mobile": "12345"}, format="json").status_code == 400

    complete_application(farmer)
    current = farmer.get("/api/v1/supplier/application/").json()
    assert current["missing"] == ["fpo_name"] and current["full_name"] == "Ramesh Reddy"
    assert farmer.patch("/api/v1/supplier/application/", {"fpo_name": "Chevella FPO"}, format="json").status_code == 200
    submitted = farmer.post("/api/v1/supplier/application/submit/").json()
    assert submitted["submitted_at"] and submitted["editable"] is False

    # Details lock while procurement reviews, but app preferences stay the farmer's to change.
    assert farmer.patch("/api/v1/supplier/application/", {"village": "Elsewhere"}, format="json").status_code == 409
    assert farmer.patch("/api/v1/supplier/application/", {"language": "te"}, format="json").json()["language"] == "te"
    assert upload(farmer, "identity_front").status_code == 409
    accounts = farmer.get("/api/v1/supplier/payout-accounts/").json()
    assert accounts[0]["account_number"] == "•••• 4829" and accounts[0]["ifsc"] == "SBIN0020412"


def test_procurement_returns_then_approves_an_application():
    farmer_user = User.objects.create_user("grower")
    farmer = actor(farmer_user)
    profile_id = farmer.post("/api/v1/supplier/apply/", {}, format="json").json()["supplier_id"]
    buyer = actor(staff("buyer", "procurement"))
    base = f"/api/v1/staff/supplier-profiles/{profile_id}/"
    assert buyer.post(base + "approve/", {"reason": "Too early"}).status_code == 409

    complete_application(farmer)
    farmer.post("/api/v1/supplier/application/submit/")
    review = buyer.get(base + "application/").json()
    assert review["full_name"] == "Ramesh Reddy" and len(review["documents"]) == 6
    assert review["payout_accounts"][0]["account_number"] == "30012345674829"
    assert review["farms"][0]["crops"] == [{"crop": "Tomatoes", "acres": "1.50"}]

    assert buyer.post(base + "return/", {"reason": "Land record photo is blurry"}).json()["status"] == "returned"
    returned = farmer.get("/api/v1/supplier/application/").json()
    assert returned["editable"] and returned["review_reason"] == "Land record photo is blurry"
    assert upload(farmer, "land_record", PDF, "pattadar.pdf").status_code == 201
    assert SupplierDocument.objects.filter(kind="land_record").count() == 1
    assert farmer.post("/api/v1/supplier/application/submit/").json()["status"] == "pending"
    assert buyer.post(base + "approve/", {"reason": "Verified"}).json()["status"] == "approved"
    assert [entry["to_status"] for entry in buyer.get(base + "application/").json()["history"]] == [
        "returned", "pending", "approved",
    ]


def test_documents_are_private_and_checked_by_content():
    owner = User.objects.create_user("owner")
    other = User.objects.create_user("other")
    farmer, outsider = actor(owner), actor(other)
    for client in (farmer, outsider):
        client.post("/api/v1/supplier/apply/", {}, format="json")
    fake = upload(farmer, "identity_front", b"<svg onload=alert(1)>", "id.jpg")
    assert fake.status_code == 400
    stored = upload(farmer, "identity_front", JPEG, "../../id card.jpg").json()
    assert stored["name"] == "id card.jpg" and stored["content_type"] == "image/jpeg"
    path = f"/api/v1/supplier/documents/{stored['id']}/file/"
    response = farmer.get(path)
    assert response.status_code == 200 and response.content == JPEG
    assert response["X-Content-Type-Options"] == "nosniff" and "sandbox" in response["Content-Security-Policy"]
    assert "no-store" in response["Cache-Control"]
    assert outsider.get(path).status_code == 404
    assert actor(staff("buyer", "procurement")).get(f"/api/v1/staff/supplier-documents/{stored['id']}/file/").status_code == 200
    assert actor(staff("picker", "warehouse")).get(f"/api/v1/staff/supplier-documents/{stored['id']}/file/").status_code == 403
    assert farmer.delete(f"/api/v1/supplier/documents/{stored['id']}/").status_code == 204


def test_finance_verifies_bank_accounts_and_payouts_record_where_money_went(pilot):  # noqa: F811
    people, offer = pilot
    farmer = actor(people["farmer"])
    created = farmer.post("/api/v1/supplier/payout-accounts/", BANK, format="json")
    assert created.status_code == 201 and created.json()["is_primary"] and created.json()["status"] == "pending"
    mismatch = farmer.post("/api/v1/supplier/payout-accounts/", {**BANK, "confirm_account_number": "1"}, format="json")
    assert mismatch.status_code == 400 and "confirm_account_number" in mismatch.json()
    account_id = created.json()["id"]
    review = f"/api/v1/staff/payout-accounts/{account_id}/review/"
    assert actor(people["procurement"]).post(review, {"status": "verified"}).status_code == 403
    assert actor(people["finance"]).post(review, {"status": "rejected"}).status_code == 400
    assert actor(people["finance"]).post(review, {"status": "verified"}).json()["status"] == "verified"

    second = farmer.post("/api/v1/supplier/payout-accounts/", {
        **BANK, "account_number": "999988887777", "confirm_account_number": "999988887777",
    }, format="json").json()
    assert farmer.patch(f"/api/v1/supplier/payout-accounts/{second['id']}/", {"is_primary": True}, format="json").status_code == 409
    changed = farmer.patch(f"/api/v1/supplier/payout-accounts/{account_id}/", {"upi_id": "ramesh@oksbi"}, format="json")
    assert changed.json()["status"] == "pending"
    actor(people["finance"]).post(review, {"status": "verified"})

    order = PurchaseOrder.objects.create(
        offer=offer, supplier=offer.supplier, product=offer.product, unit=offer.unit,
        harvest_start=offer.harvest_start, harvest_end=offer.harvest_end, original_quantity=10,
        original_price_paise=1800, quantity=10, price_paise=1800, status="issued", supplier_response="accepted",
    )
    post_receipt(people["warehouse"], order.pk, uuid4(), "kg", accepted=Decimal(10), rejected=Decimal(0),
                 quarantined=Decimal(0))
    finance = actor(people["finance"])
    draft = finance.post(f"/api/v1/staff/settlements/purchase-orders/{order.pk}/sync/").json()[0]
    assert draft["payout_account"]["account_number"] == "30012345674829"
    finance.post(f"/api/v1/staff/settlements/{draft['id']}/approve/")
    paid = finance.post(f"/api/v1/staff/settlements/{draft['id']}/payout/", {"reference": "UTR4082194821"}).json()
    assert paid["paid_to"] == "State Bank of India · •••• 4829"
    assert farmer.get("/api/v1/supplier/settlements/").json()[0]["paid_to"] == paid["paid_to"]


def test_farmers_grade_and_withdraw_listed_produce(pilot):  # noqa: F811
    people, offer = pilot
    farmer = actor(people["farmer"])
    listed = farmer.post("/api/v1/supplier/offers/", {
        "submission_key": str(uuid4()), "product": "Okra", "quantity": "350", "unit": "kg",
        "expected_price_paise": 3200, "harvest_start": "2026-12-20", "harvest_end": "2026-12-21", "grade": "A",
    }, format="json").json()
    assert listed["grade"] == "A" and listed["purchase_order_id"] is None
    assert upload(farmer, "produce_photo", offer_id=listed["id"]).status_code == 201
    assert upload(farmer, "produce_photo", PDF, "lot.pdf", offer_id=listed["id"]).status_code == 400
    withdrawn = farmer.post(f"/api/v1/supplier/offers/{listed['id']}/withdraw/").json()
    assert withdrawn["state"] == "withdrawn" and withdrawn["photos"]
    assert farmer.patch(f"/api/v1/supplier/offers/{listed['id']}/", {"quantity": "1"}, format="json").status_code == 409

    buyer = actor(people["procurement"])
    assert buyer.post("/api/v1/staff/purchase-orders/", {"offer_id": offer.pk, "quantity": "10", "price_paise": 4500}).status_code == 201
    assert farmer.post(f"/api/v1/supplier/offers/{offer.pk}/withdraw/").status_code == 409
    assert farmer.get("/api/v1/supplier/offers/").json()[-1]["purchase_order_id"] is not None


def issue(buyer, offer):
    order = buyer.post("/api/v1/staff/purchase-orders/", {"offer_id": offer.pk, "quantity": "10", "price_paise": 4500}).json()
    buyer.post(f"/api/v1/staff/purchase-orders/{order['id']}/pickup/", {"pickup_at": "2026-12-12T05:30:00+05:30"})
    buyer.post(f"/api/v1/staff/purchase-orders/{order['id']}/issue/", {"quantity": "10", "price_paise": 4500})
    return order["id"]


def test_farmers_answer_purchase_orders_and_procurement_resolves_adjustments(pilot):  # noqa: F811
    people, offer = pilot
    farmer, buyer = actor(people["farmer"]), actor(people["procurement"])
    draft = buyer.post("/api/v1/staff/purchase-orders/", {"offer_id": offer.pk, "quantity": "10", "price_paise": 4500}).json()
    assert farmer.get("/api/v1/supplier/purchase-orders/").json() == []
    buyer.post(f"/api/v1/staff/purchase-orders/{draft['id']}/pickup/", {"pickup_at": "2026-12-12T05:30:00+05:30"})
    buyer.post(f"/api/v1/staff/purchase-orders/{draft['id']}/issue/", {"quantity": "10", "price_paise": 4500})
    base = f"/api/v1/supplier/purchase-orders/{draft['id']}/"
    current = farmer.get(base).json()
    assert current["stage"] == "new" and current["pickup_at"].startswith("2026-12-12T00:00")

    assert farmer.post(base + "ready/", {}).status_code == 409
    request = {"request_key": str(uuid4()), "quantity": "8", "price_paise": 4700, "reason": "partial_harvest", "note": "Rain"}
    assert farmer.post(base + "adjustments/", {**request, "quantity": "10", "price_paise": 4500}).status_code == 400
    assert farmer.post(base + "adjustments/", request).status_code == 201
    assert farmer.post(base + "adjustments/", request).status_code == 200
    assert farmer.post(base + "adjustments/", {**request, "request_key": str(uuid4())}).status_code == 409
    adjustment = buyer.get(f"/api/v1/staff/purchase-orders/{draft['id']}/").json()["adjustments"][0]
    assert adjustment["status"] == "open"
    resolved = buyer.post(f"/api/v1/staff/order-adjustments/{adjustment['id']}/resolve/", {
        "decision": "approve", "response": "Agreed for the rain",
    }).json()
    assert (resolved["quantity"], resolved["price_paise"], resolved["supplier_response"]) == ("8.000", 4700, "accepted")

    ready = farmer.post(base + "ready/", {"crates": 4}).json()
    assert ready["stage"] == "ready" and ready["crates"] == 4
    receipt, _ = post_receipt(people["warehouse"], draft["id"], uuid4(), "kg", accepted=Decimal(7),
                              rejected=Decimal("0.5"), quarantined=Decimal("0.5"), rejected_reason="Overripe",
                              quarantine_reason="Moisture check")
    received = farmer.get(base).json()
    assert received["stage"] == "received"
    assert received["quality"] | {"receipts": None} == {"accepted": "7.000", "rejected": "0.500", "held": "0.500", "receipts": None}
    assert {event["action"] for event in received["events"]} >= {"issued", "adjust_requested", "adjust_approved", "marked_ready"}

    other = User.objects.create_user("other-grower")
    SupplierProfile.objects.create(user=other, status="approved")
    assert actor(other).get(base).status_code == 404


def test_declined_orders_cannot_be_received(pilot):  # noqa: F811
    people, offer = pilot
    farmer, buyer = actor(people["farmer"]), actor(people["procurement"])
    order_id = issue(buyer, offer)
    base = f"/api/v1/supplier/purchase-orders/{order_id}/"
    assert farmer.post(base + "respond/", {"decision": "decline"}).status_code == 400
    declined = farmer.post(base + "respond/", {"decision": "decline", "reason": "Hail damaged the crop"}).json()
    assert declined["stage"] == "declined"
    assert farmer.post(base + "respond/", {"decision": "accept"}).status_code == 409
    assert actor(people["warehouse"]).get("/api/v1/staff/receiving-orders/").json() == []
    warehouse = actor(people["warehouse"])
    response = warehouse.post(f"/api/v1/staff/purchase-orders/{order_id}/receipts/", {
        "request_key": str(uuid4()), "unit": "kg", "accepted": "1", "rejected": "0", "quarantined": "0",
    })
    assert response.status_code == 409
    assert buyer.get(f"/api/v1/staff/purchase-orders/{order_id}/").json()["response_reason"] == "Hail damaged the crop"


def test_suspended_farmers_cannot_accept_orders(pilot):  # noqa: F811
    people, offer = pilot
    order_id = issue(actor(people["procurement"]), offer)
    SupplierProfile.objects.filter(user=people["farmer"]).update(status="suspended")
    response = actor(people["farmer"]).post(f"/api/v1/supplier/purchase-orders/{order_id}/respond/", {"decision": "accept"})
    assert response.status_code == 403


def test_support_and_dispute_threads(pilot):  # noqa: F811
    people, offer = pilot
    farmer, buyer = actor(people["farmer"]), actor(people["procurement"])
    order_id = issue(buyer, offer)
    key = str(uuid4())
    body = {"request_key": key, "category": "qc_dispute", "subject": "18 kg marked overripe", "body": "They were firm."}
    assert farmer.post("/api/v1/supplier/tickets/", {**body, "request_key": str(uuid4())} | {"order_id": None}, format="json").status_code == 400
    ticket = farmer.post("/api/v1/supplier/tickets/", {**body, "order_id": order_id}, format="json")
    assert ticket.status_code == 201
    assert farmer.post("/api/v1/supplier/tickets/", {**body, "order_id": order_id}, format="json").status_code == 200
    ticket_id = ticket.json()["id"]
    assert upload(farmer, "evidence", ticket_id=ticket_id).status_code == 201

    queue = actor(people["finance"]).get("/api/v1/staff/supplier-tickets/").json()
    assert queue[0]["supplier_username"] == "farmer" and queue[0]["attachments"]
    assert actor(people["warehouse"]).get("/api/v1/staff/supplier-tickets/").status_code == 403
    replied = buyer.post(f"/api/v1/staff/supplier-tickets/{ticket_id}/messages/", {"body": "Checking the QC photos."}).json()
    assert replied["status"] == "in_review"
    resolved = buyer.post(f"/api/v1/staff/supplier-tickets/{ticket_id}/messages/", {
        "body": "Credited 18 kg.", "status": "resolved",
    }).json()
    assert resolved["status"] == "resolved" and resolved["resolved_at"]
    assert upload(farmer, "evidence", ticket_id=ticket_id).status_code == 409
    reopened = farmer.post(f"/api/v1/supplier/tickets/{ticket_id}/messages/", {"body": "Thank you"}).json()
    assert reopened["status"] == "open" and [m["from_staff"] for m in reopened["messages"]] == [False, True, True, False]

    other = User.objects.create_user("other-grower")
    SupplierProfile.objects.create(user=other, status="approved")
    assert actor(other).post(f"/api/v1/supplier/tickets/{ticket_id}/messages/", {"body": "Hi"}).status_code == 404
    assert actor(other).get("/api/v1/supplier/tickets/").json() == []


def test_farms_validate_crops_and_keep_one_primary():
    farmer = actor(User.objects.create_user("grower"))
    farmer.post("/api/v1/supplier/apply/", {}, format="json")
    too_much = farmer.post("/api/v1/supplier/farms/", {
        "name": "Plot", "area_acres": "1", "crops": [{"crop": "Tomatoes", "acres": "2"}],
    }, format="json")
    assert too_much.status_code == 400
    first = farmer.post("/api/v1/supplier/farms/", {"name": "Plot A", "area_acres": "2"}, format="json").json()
    second = farmer.post("/api/v1/supplier/farms/", {"name": "Plot B", "area_acres": "1"}, format="json").json()
    assert first["is_primary"] and not second["is_primary"]
    assert first["hub_distance_km"] is None
    farmer.patch(f"/api/v1/supplier/farms/{second['id']}/", {"is_primary": True}, format="json")
    farms = farmer.get("/api/v1/supplier/farms/").json()
    assert [farm["name"] for farm in farms if farm["is_primary"]] == ["Plot B"]
    assert farmer.delete(f"/api/v1/supplier/farms/{second['id']}/").status_code == 204
    assert farmer.get("/api/v1/supplier/farms/").json()[0]["is_primary"] is True
    assert farmer.delete(f"/api/v1/supplier/farms/{first['id']}/").status_code == 409


def test_hub_distance_uses_configured_hub(settings):
    settings.PROCUREMENT_HUB_LOCATION = (17.2403, 78.4294)
    farmer = actor(User.objects.create_user("grower"))
    farmer.post("/api/v1/supplier/apply/", {}, format="json")
    farm = farmer.post("/api/v1/supplier/farms/", {
        "name": "Plot", "area_acres": "2", "latitude": "17.3065", "longitude": "78.1362",
    }, format="json").json()
    assert 30 < farm["hub_distance_km"] < 35 and farm["within_radius"] is True


def test_seeded_profiles_without_an_application_keep_the_old_review_path():
    farmer = User.objects.create_user("legacy")
    profile = SupplierProfile.objects.create(user=farmer)
    buyer = actor(staff("buyer", "procurement"))
    assert buyer.post(f"/api/v1/staff/supplier-profiles/{profile.pk}/approve/", {"reason": "Known grower"}).status_code == 200
    assert not PayoutAccount.objects.exists() and SupplyOffer.objects.count() == 0
    buyer.get(f"/api/v1/staff/supplier-profiles/{profile.pk}/application/")
    second = SupplierProfile.objects.create(user=User.objects.create_user("legacy-2"))
    assert buyer.get(f"/api/v1/staff/supplier-profiles/{second.pk}/application/").status_code == 200
    assert buyer.post(f"/api/v1/staff/supplier-profiles/{second.pk}/approve/", {"reason": "Known grower"}).status_code == 200
