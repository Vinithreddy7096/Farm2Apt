import pytest
from django.contrib.auth.models import Group
from rest_framework.test import APIClient

from accounts.models import SupplierProfile

pytestmark = pytest.mark.django_db
PROFILE = "/api/v1/supplier/profile/"
STAFF = "/api/v1/staff/supplier-profiles/"


@pytest.fixture
def identities(django_user_model):
    people = {
        name: django_user_model.objects.create_user(name, is_staff=name in {"buyer", "staff"})
        for name in ("farmer", "other", "resident", "buyer", "staff")
    }
    people["buyer"].groups.add(Group.objects.create(name="procurement"))
    return people


@pytest.fixture
def profiles(identities):
    return tuple(SupplierProfile.objects.create(user=identities[name]) for name in ("farmer", "other"))


def client_for(user):
    api = APIClient(enforce_csrf_checks=True)
    api.force_login(user)
    return api


def action(api, profile, verb, reason):
    api.get("/api/v1/auth/csrf/")
    return api.post(
        f"{STAFF}{profile.pk}/{verb}/",
        {"reason": reason},
        format="json",
        HTTP_X_CSRFTOKEN=api.cookies["csrftoken"].value,
    )


def test_farmer_profile_is_own_and_not_cached(identities, profiles):
    farmer = client_for(identities["farmer"])
    response = farmer.get(PROFILE, {"supplier_id": profiles[1].pk})
    assert response.status_code == 200
    assert response.json() == {"id": profiles[0].pk, "status": "pending"}
    assert "no-store" in response["Cache-Control"]
    assert farmer.get(STAFF).status_code == 403
    assert action(farmer, profiles[1], "approve", "Unauthorized").status_code == 403


def test_resident_and_unprivileged_staff_denied(identities, profiles):
    for role in ("resident", "staff"):
        api = client_for(identities[role])
        assert api.get(PROFILE).status_code == 403
        assert api.get(STAFF).status_code == 403
        assert action(api, profiles[0], "approve", "Unauthorized").status_code == 403


def test_procurement_can_approve_suspend_and_audit(identities, profiles):
    from suppliers.models import SupplierStatusChange

    farmer = client_for(identities["farmer"])
    buyer = client_for(identities["buyer"])
    profile = profiles[0]

    assert buyer.post(f"{STAFF}{profile.pk}/approve/", {"reason": "Verified"}).status_code == 403
    assert action(buyer, profile, "suspend", "Invalid transition").status_code == 409
    assert action(buyer, profile, "approve", "").status_code == 400
    assert action(buyer, profile, "approve", "Verified").status_code == 200
    assert farmer.get(PROFILE).json()["status"] == "approved"
    assert action(buyer, profile, "approve", "Repeated").status_code == 409
    assert action(buyer, profile, "suspend", "On hold").status_code == 200
    assert farmer.get(PROFILE).json()["status"] == "suspended"
    assert farmer.get("/api/v1/me/").json()["roles"] == ["farmer"]

    events = list(SupplierStatusChange.objects.filter(supplier=profile).order_by("pk"))
    assert [(e.from_status, e.to_status, e.reason) for e in events] == [
        ("pending", "approved", "Verified"), ("approved", "suspended", "On hold")
    ]
    assert all(e.actor_id == identities["buyer"].pk and e.created_at for e in events)
    result = buyer.get(STAFF, {"status": "suspended"})
    assert result.status_code == 200
    assert [item["id"] for item in result.json()] == [profile.pk]
