from uuid import uuid4

import pytest
from django.contrib.auth.models import Group
from rest_framework.test import APIClient

from accounts.models import SupplierProfile

pytestmark = pytest.mark.django_db
OFFERS = "/api/v1/supplier/offers/"
STAFF = "/api/v1/staff/supply-offers/"


@pytest.fixture
def actors(django_user_model):
    identities = {}
    group = Group.objects.create(name="procurement")
    for name in ("owner", "other", "buyer", "staff", "resident"):
        user = django_user_model.objects.create_user(name, is_staff=name in {"buyer", "staff"})
        if name in {"owner", "other"}:
            SupplierProfile.objects.create(user=user, status=SupplierProfile.Status.APPROVED)
        if name == "buyer":
            user.groups.add(group)
        api = APIClient(enforce_csrf_checks=True)
        api.force_login(user)
        api.get("/api/v1/auth/csrf/")
        api.credentials(HTTP_X_CSRFTOKEN=api.cookies["csrftoken"].value)
        identities[name] = (api, user)
    return identities


@pytest.fixture
def offer():
    return {
        "submission_key": str(uuid4()),
        "product": "Tomatoes",
        "unit": "kg",
        "quantity": "25.500",
        "expected_price_paise": 4500,
        "harvest_start": "2026-12-08",
        "harvest_end": "2026-12-10",
    }


def test_offer_is_owned_private_and_retries_are_idempotent(actors, offer):
    owner, owner_user = actors["owner"]
    other, other_user = actors["other"]
    resident, _ = actors["resident"]
    response = owner.post(OFFERS, {**offer, "supplier_id": other_user.supplierprofile.pk}, format="json")
    assert response.status_code == 201
    created = response.json()
    assert created["state"] == "submitted"
    assert created["expected_price_paise"] == 4500
    assert other.get(OFFERS).json() == []
    assert other.get(f"{OFFERS}{created['id']}/").status_code == 404
    assert resident.get(OFFERS).status_code == 403
    assert owner.get(STAFF).status_code == 403

    replay = owner.post(OFFERS, offer, format="json")
    assert replay.status_code == 200
    assert replay.json()["id"] == created["id"]
    assert owner.post(OFFERS, {**offer, "quantity": "26"}, format="json").status_code == 409
    assert other.post(OFFERS, offer, format="json").status_code == 201
    assert len(owner.get(OFFERS).json()) == 1
    assert "no-store" in owner.get(OFFERS)["Cache-Control"]
    from suppliers.models import SupplyOffer
    assert SupplyOffer.objects.get(pk=created["id"]).supplier_id == owner_user.supplierprofile.pk


@pytest.mark.parametrize("changes", [
    {"quantity": "0"}, {"quantity": "2.0001"}, {"expected_price_paise": 0},
    {"expected_price_paise": "0.05"}, {"unit": "crate"}, {"harvest_end": "2026-12-07"},
])
def test_invalid_offer_is_rejected(actors, offer, changes):
    owner, _ = actors["owner"]
    assert owner.post(OFFERS, {**offer, **changes}, format="json").status_code == 400


def test_status_changes_apply_to_existing_session(actors, offer):
    owner, user = actors["owner"]
    buyer, _ = actors["buyer"]
    supplier = user.supplierprofile
    supplier.status = SupplierProfile.Status.PENDING
    supplier.save(update_fields=["status"])
    assert owner.post(OFFERS, offer, format="json").status_code == 403
    staff_url = f"/api/v1/staff/supplier-profiles/{supplier.pk}/"
    assert buyer.post(staff_url + "approve/", {"reason": "Ready"}, format="json").status_code == 200
    created = owner.post(OFFERS, offer, format="json")
    assert created.status_code == 201
    assert buyer.post(staff_url + "suspend/", {"reason": "Hold"}, format="json").status_code == 200
    assert owner.post(OFFERS, {**offer, "submission_key": str(uuid4())}, format="json").status_code == 403
    detail = f"{OFFERS}{created.json()['id']}/"
    assert owner.patch(detail, {"quantity": "30"}, format="json").status_code == 403
    assert owner.get(detail).status_code == 200


def test_staff_review_and_amendment_are_locked_by_state(actors, offer):
    owner, user = actors["owner"]
    other, _ = actors["other"]
    buyer, buyer_user = actors["buyer"]
    staff, _ = actors["staff"]
    resident, _ = actors["resident"]
    created = owner.post(OFFERS, offer, format="json")
    assert created.status_code == 201
    offer_id = created.json()["id"]
    detail = f"{OFFERS}{offer_id}/"
    review = f"{STAFF}{offer_id}/review/"
    payload = {"state": "reviewed", "reason": "Confirmed for Week 3"}
    assert other.patch(detail, {"quantity": "30"}, format="json").status_code == 404
    assert owner.patch(detail, {"harvest_end": "2026-12-07"}, format="json").status_code == 400
    amended = owner.patch(detail, {"quantity": "30"}, format="json")
    assert amended.status_code == 200
    assert amended.json()["quantity"] == "30.000"
    assert owner.post(OFFERS, offer, format="json").status_code == 200
    for unauthorized in (owner, staff, resident):
        assert unauthorized.get(STAFF).status_code == 403
        assert unauthorized.post(review, payload, format="json").status_code == 403
    rows = buyer.get(STAFF, {"state": "submitted", "supplier_id": user.supplierprofile.pk}).json()
    assert [row["id"] for row in rows] == [offer_id]
    assert buyer.post(review, {"state": "reviewed", "reason": ""}, format="json").status_code == 400
    result = buyer.post(review, payload, format="json")
    assert result.status_code == 200
    assert result.json()["reviewed_by_id"] == buyer_user.pk
    assert result.json()["reviewed_at"]
    assert owner.get(detail).json()["review_reason"] == payload["reason"]
    assert buyer.post(review, payload, format="json").status_code == 409
    assert owner.patch(detail, {"quantity": "31"}, format="json").status_code == 409


def test_staff_can_decline_a_submitted_offer(actors, offer):
    owner, _ = actors["owner"]
    buyer, _ = actors["buyer"]
    created = owner.post(OFFERS, offer, format="json")
    assert created.status_code == 201
    offer_id = created.json()["id"]
    response = buyer.post(
        f"{STAFF}{offer_id}/review/", {"state": "declined", "reason": "Outside pickup window"}, format="json"
    )
    assert response.status_code == 200
    assert owner.get(f"{OFFERS}{offer_id}/").json()["state"] == "declined"
