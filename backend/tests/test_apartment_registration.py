from uuid import uuid4

import pytest
from django.contrib.auth.models import Group
from rest_framework.test import APIClient

from accounts.models import User
from test_procurement import actor


pytestmark = pytest.mark.django_db
PUBLIC = "/api/v1/apartment-registrations/"
STAFF = "/api/v1/staff/apartment-registrations/"


@pytest.fixture(autouse=True)
def fresh_throttle():
    from django.core.cache import cache

    cache.clear()
    yield
    cache.clear()


def registration(**overrides):
    return {
        "request_key": str(uuid4()),
        "society_name": "Prestige Lakeside Habitat",
        "city": "Bengaluru",
        "pin_code": "560066",
        "total_flats": 350,
        "contact_name": "Rajesh Kulkarni",
        "mobile_number": "9876543210",
        "email": "rwa@lakeside.example",
        "delivery_days": ["tue", "fri"],
        **overrides,
    }


def operator(name="operator"):
    user = User.objects.create_user(name, is_staff=True)
    user.groups.add(Group.objects.get_or_create(name="apartment_operator")[0])
    return user


def test_anyone_can_register_an_apartment_once_per_request_key():
    from communities.models import ApartmentRegistration

    client = APIClient(enforce_csrf_checks=True)
    body = registration()
    created = client.post(PUBLIC, body, format="json")
    assert created.status_code == 201, created.data
    # The public response confirms the request without echoing contact details.
    assert created.json() == {"id": created.json()["id"], "society_name": "Prestige Lakeside Habitat", "status": "new"}
    replay = client.post(PUBLIC, body, format="json")
    assert replay.status_code == 200
    assert replay.json() == created.json()
    stored = ApartmentRegistration.objects.get()
    assert (stored.mobile_number, stored.delivery_days, stored.status) == ("9876543210", ["tue", "fri"], "new")
    conflict = client.post(PUBLIC, {**body, "total_flats": 400}, format="json")
    assert conflict.status_code == 409
    assert ApartmentRegistration.objects.count() == 1


@pytest.mark.parametrize(("field", "value"), [
    ("society_name", ""),
    ("city", "Atlantis"),
    ("pin_code", "56006"),
    ("pin_code", "0600661"),
    ("total_flats", 9),
    ("contact_name", " "),
    ("mobile_number", "5876543210"),
    ("mobile_number", "98765"),
    ("email", "not-an-email"),
    ("delivery_days", ["tue"]),
    ("delivery_days", ["tue", "tue"]),
    ("delivery_days", ["tue", "funday"]),
])
def test_registration_rejects_invalid_details(field, value):
    from communities.models import ApartmentRegistration

    response = APIClient().post(PUBLIC, registration(**{field: value}), format="json")
    assert response.status_code == 400
    assert field in response.json()
    assert ApartmentRegistration.objects.count() == 0


def test_registration_normalizes_spacing_and_day_order():
    from communities.models import ApartmentRegistration

    body = registration(mobile_number="98765 43210", delivery_days=["fri", "mon", "tue"], society_name="  Green Acres  ")
    assert APIClient().post(PUBLIC, body, format="json").status_code == 201
    stored = ApartmentRegistration.objects.get()
    assert (stored.mobile_number, stored.delivery_days, stored.society_name) == ("9876543210", ["mon", "tue", "fri"], "Green Acres")


def test_only_apartment_operations_reviews_registrations():
    APIClient().post(PUBLIC, registration(), format="json")
    assert APIClient().get(STAFF).status_code == 403
    resident = User.objects.create_user("resident-only")
    assert actor(resident).get(STAFF).status_code == 403
    procurement = User.objects.create_user("buyer", is_staff=True)
    procurement.groups.add(Group.objects.get_or_create(name="procurement")[0])
    assert actor(procurement).get(STAFF).status_code == 403

    listed = actor(operator()).get(STAFF)
    assert listed.status_code == 200
    [entry] = listed.json()["registrations"]
    assert entry["contact_name"] == "Rajesh Kulkarni"
    assert entry["mobile_number"] == "9876543210"
    assert entry["status"] == "new"


def test_operations_records_follow_up_with_actor_and_note():
    from communities.models import ApartmentRegistration

    APIClient().post(PUBLIC, registration(), format="json")
    pk = ApartmentRegistration.objects.get().pk
    staff = operator()
    path = f"{STAFF}{pk}/"
    assert actor(staff).patch(path, {"status": "contacted"}, format="json").status_code == 400  # A note is required.
    updated = actor(staff).patch(path, {"status": "contacted", "note": "Walkthrough booked for Saturday"}, format="json")
    assert updated.status_code == 200, updated.data
    assert (updated.json()["status"], updated.json()["note"]) == ("contacted", "Walkthrough booked for Saturday")
    stored = ApartmentRegistration.objects.get()
    assert stored.handled_by == staff and stored.handled_at is not None
    assert actor(staff).patch(path, {"status": "archived", "note": "x"}, format="json").status_code == 400
    assert actor(operator("other")).patch(f"{STAFF}999999/", {"status": "contacted", "note": "x"}, format="json").status_code == 404


def test_public_registration_is_rate_limited(settings):
    from django.core.cache import cache

    cache.clear()
    client = APIClient()
    statuses = [client.post(PUBLIC, registration(), format="json").status_code for _ in range(11)]
    assert statuses[:10] == [201] * 10
    assert statuses[10] == 429
    cache.clear()
