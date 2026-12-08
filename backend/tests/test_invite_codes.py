import pytest
from rest_framework.test import APIClient

from accounts.models import JOIN_CODE_ALPHABET, Apartment, User, new_join_code
from test_join_community import REQUESTS, hubs, join, operator  # noqa: F401  (pytest fixture)
from test_procurement import actor

pytestmark = pytest.mark.django_db
LOOKUP = "/api/v1/communities/join-code/"


@pytest.fixture(autouse=True)
def fresh_throttle():
    from django.core.cache import cache

    cache.clear()
    yield
    cache.clear()


def test_every_apartment_gets_a_readable_unique_code(hubs):
    codes = list(Apartment.objects.values_list("join_code", flat=True))
    assert len(set(codes)) == len(codes)
    assert all(len(code) == 8 and set(code) <= set(JOIN_CODE_ALPHABET) for code in codes)
    assert not set("0O1IL") & set(JOIN_CODE_ALPHABET)
    assert len({new_join_code() for _ in range(500)}) == 500


def test_public_lookup_finds_only_approved_apartments(hubs):
    code = hubs.join_code
    found = APIClient().get(LOOKUP, {"code": f" {code[:4].lower()}-{code[4:]} "})
    assert found.status_code == 200, found.json()
    assert found.json()["apartment"]["id"] == hubs.pk
    assert found.json()["apartment"]["towers"] == ["Tower A (Lilac)", "Tower B (Orchid)"]
    assert "join_code" not in found.json()["apartment"]
    hidden = Apartment.objects.get(name="Unapproved Towers")
    assert APIClient().get(LOOKUP, {"code": hidden.join_code}).status_code == 404
    assert APIClient().get(LOOKUP, {"code": "ABCD"}).status_code == 400
    assert APIClient().get(LOOKUP, {"code": "ABCDEFG0"}).status_code == 400  # 0 is never issued


def test_lookups_are_rate_limited(hubs):
    for _ in range(30):
        APIClient().get(LOOKUP, {"code": "ABCDEFGH"})
    assert APIClient().get(LOOKUP, {"code": hubs.join_code}).status_code == 429


def test_operations_reissues_a_code_and_cannot_set_one(hubs):
    staff = actor(operator())
    old = hubs.join_code
    assert staff.get(f"/api/v1/staff/communities/{hubs.pk}/").json()["join_code"] == old
    assert staff.patch(f"/api/v1/staff/communities/{hubs.pk}/", {"join_code": "AAAAAAAA"}, format="json").status_code == 200
    hubs.refresh_from_db()
    assert hubs.join_code == old
    issued = staff.post(f"/api/v1/staff/communities/{hubs.pk}/join-code/")
    assert issued.status_code == 200 and issued.json()["join_code"] != old
    assert APIClient().get(LOOKUP, {"code": old}).status_code == 404
    assert APIClient().get(LOOKUP, {"code": issued.json()["join_code"]}).status_code == 200
    resident = actor(User.objects.create_user("curious"))
    assert resident.post(f"/api/v1/staff/communities/{hubs.pk}/join-code/").status_code == 403


def test_join_request_records_floor_and_residency(hubs):
    resident = actor(User.objects.create_user("ananya"))
    created = resident.post(REQUESTS, join(hubs, floor="12", residency="tenant"), format="json")
    assert created.status_code == 201, created.json()
    assert (created.json()["floor"], created.json()["residency"]) == ("12", "tenant")
    assert resident.post(REQUESTS, join(hubs, residency="landlord"), format="json").status_code == 400
    listed = actor(operator("ops-two")).get("/api/v1/staff/join-requests/").json()["requests"][0]
    assert (listed["floor"], listed["residency"]) == ("12", "tenant")
