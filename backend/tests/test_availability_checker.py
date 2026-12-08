import uuid
from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Apartment, ApartmentMembership, User
from test_join_community import operator
from test_procurement import actor


pytestmark = pytest.mark.django_db
AVAILABILITY = "/api/v1/communities/availability/"
SERVICE = "/api/v1/service-requests/"


@pytest.fixture(autouse=True)
def fresh_throttle():
    from django.core.cache import cache

    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def area():
    from communities.models import DeliveryWindow

    whitefield = Apartment.objects.create(name="Prestige Shantiniketan", pilot_approved=True, locality="Whitefield",
                                          city="Bengaluru", pin_code="560048")
    Apartment.objects.create(name="Central Towers", pilot_approved=True, city="Bengaluru", pin_code="560001")
    Apartment.objects.create(name="Hyderabad Heights", pilot_approved=True, city="Hyderabad", pin_code="500081")
    Apartment.objects.create(name="Paused Court", pilot_approved=False, city="Bengaluru", pin_code="560034")
    soon = Apartment.objects.create(name="Koramangala 4th Block Zone", launch_listed=True, city="Bengaluru",
                                    pin_code="560034", locality="Koramangala")
    ApartmentMembership.objects.create(apartment=whitefield, user=User.objects.create_user("member"))
    # One window next week and one beyond the two-week horizon.
    tuesday = timezone.now() + timedelta(days=7)
    for offset in (0, 30):
        DeliveryWindow.objects.create(apartment=whitefield, starts_at=tuesday + timedelta(days=offset),
                                      ends_at=tuesday + timedelta(days=offset, hours=1))
    return whitefield, soon


def test_pin_search_lists_the_postal_district_with_the_exact_pin_first(area):
    body = APIClient().get(AVAILABILITY, {"q": "560001, Bengaluru"}).json()
    assert [entry["name"] for entry in body["active"]] == ["Central Towers", "Prestige Shantiniketan"]
    assert [entry["name"] for entry in body["upcoming"]] == ["Koramangala 4th Block Zone"]
    live = body["active"][1]
    assert live["active_families"] == 1 and live["next_window"]
    assert len(live["delivery_days"]) == 1
    soon = body["upcoming"][0]
    assert (soon["waitlist_count"], soon["waitlist_target"]) == (0, 25)
    assert set(soon) == {"id", "name", "locality", "city", "pin_code", "waitlist_count", "waitlist_target"}


def test_city_search_and_unlisted_hubs(area):
    body = APIClient().get(AVAILABILITY, {"q": "hyderabad"}).json()
    assert [entry["name"] for entry in body["active"]] == ["Hyderabad Heights"] and body["upcoming"] == []
    everything = APIClient().get(AVAILABILITY).json()
    names = [entry["name"] for entry in everything["active"] + everything["upcoming"]]
    assert "Paused Court" not in names


def test_waitlist_is_public_deduplicated_and_visible_to_operations(area):
    whitefield, soon = area
    path = f"/api/v1/communities/{soon.pk}/launch-waitlist/"
    first = APIClient().post(path, {"contact": "+91 98450 12345"}, format="json")
    assert first.status_code == 201 and first.json() == {"waitlist_count": 1, "waitlist_target": 25}
    assert APIClient().post(path, {"contact": "9845012345"}, format="json").status_code == 200
    assert APIClient().post(path, {"contact": "Ananya@Example.com"}, format="json").json()["waitlist_count"] == 2
    assert APIClient().post(path, {"contact": "12345"}, format="json").status_code == 400
    assert APIClient().post(f"/api/v1/communities/{whitefield.pk}/launch-waitlist/", {"contact": "9845012345"},
                            format="json").status_code == 404
    detail = actor(operator()).get(f"/api/v1/staff/communities/{soon.pk}/").json()
    assert [entry["contact"] for entry in detail["launch_waitlist"]] == ["9845012345", "ananya@example.com"]
    assert detail["launch_listed"] is True


def test_operations_lists_a_hub_as_launching_soon(area):
    whitefield, _ = area
    hub = Apartment.objects.get(name="Paused Court")
    response = actor(operator()).patch(f"/api/v1/staff/communities/{hub.pk}/", {"launch_listed": True}, format="json")
    assert response.status_code == 200 and response.json()["launch_listed"] is True
    names = [entry["name"] for entry in APIClient().get(AVAILABILITY, {"q": "560034"}).json()["upcoming"]]
    assert names == ["Koramangala 4th Block Zone", "Paused Court"]


def service(**overrides):
    return {"request_key": str(uuid.uuid4()), "society_name": "Purva Fountain Square", "pin_code": "560037",
            "city": "Bengaluru", "flats_band": "150-300", "contact_name": "Ravi Kumar", "contact": "+91 98450 12345",
            **overrides}


def test_service_request_files_a_registration_with_phone_or_email():
    from communities.models import ApartmentRegistration

    by_phone = service()
    created = APIClient().post(SERVICE, by_phone, format="json")
    assert created.status_code == 201, created.data
    assert APIClient().post(SERVICE, by_phone, format="json").status_code == 200
    assert APIClient().post(SERVICE, {**by_phone, "society_name": "Other"}, format="json").status_code == 409
    assert APIClient().post(SERVICE, service(contact="ravi@example.com", flats_band="600+"), format="json").status_code == 201
    stored = list(ApartmentRegistration.objects.order_by("id").values_list("mobile_number", "email", "total_flats", "source"))
    assert stored == [("9845012345", "", 150, "availability"), ("", "ravi@example.com", 600, "availability")]
    listed = actor(operator()).get("/api/v1/staff/apartment-registrations/").json()["registrations"]
    assert {entry["source"] for entry in listed} == {"availability"}


@pytest.mark.parametrize(("field", "value"), [
    ("contact", "not a contact"), ("pin_code", "012345"), ("flats_band", "10"), ("city", "Atlantis"), ("society_name", ""),
])
def test_service_request_validation(field, value):
    response = APIClient().post(SERVICE, service(**{field: value}), format="json")
    assert response.status_code == 400 and field in response.json()


def test_service_request_is_throttled():
    for _ in range(10):
        assert APIClient().post(SERVICE, service(), format="json").status_code == 201
    assert APIClient().post(SERVICE, service(), format="json").status_code == 429
