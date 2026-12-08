from datetime import timedelta

import pytest
from django.contrib.auth.models import Group
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Apartment, ApartmentMembership, User
from test_procurement import actor


pytestmark = pytest.mark.django_db
DIRECTORY = "/api/v1/communities/directory/"
REQUESTS = "/api/v1/communities/join-requests/"
STAFF = "/api/v1/staff/join-requests/"


@pytest.fixture
def hubs():
    from communities.models import DeliveryWindow

    lakeside = Apartment.objects.create(
        name="Prestige Shantiniketan", pilot_approved=True, locality="Whitefield", city="Bengaluru",
        pin_code="560048", towers=["Tower A (Lilac)", "Tower B (Orchid)"],
    )
    Apartment.objects.create(name="Brigade Metropolis", pilot_approved=True, locality="Mahadevapura",
                             city="Bengaluru", pin_code="560048")
    Apartment.objects.create(name="Unapproved Towers", pilot_approved=False, city="Bengaluru", pin_code="560048")
    for name in ("member-one", "member-two"):
        ApartmentMembership.objects.create(apartment=lakeside, user=User.objects.create_user(name))
    ApartmentMembership.objects.create(apartment=lakeside, user=User.objects.create_user("former"), active=False)
    start = (timezone.now() + timedelta(days=2)).replace(hour=1, minute=0, second=0, microsecond=0)
    DeliveryWindow.objects.create(apartment=lakeside, starts_at=start, ends_at=start + timedelta(minutes=90))
    return lakeside


def operator(name="operator"):
    user = User.objects.create_user(name, is_staff=True)
    user.groups.add(Group.objects.get_or_create(name="apartment_operator")[0])
    return user


def join(apartment, **overrides):
    return {
        "apartment_id": apartment.pk, "tower": "Tower A (Lilac)", "flat_number": "A-1204",
        "resident_name": "Ananya Sharma", "mobile_number": "98450 12345", **overrides,
    }


def test_public_directory_lists_only_approved_hubs_with_real_counts(hubs):
    listed = APIClient().get(DIRECTORY, {"q": "560048"})
    assert listed.status_code == 200
    names = [entry["name"] for entry in listed.json()["apartments"]]
    assert names == ["Brigade Metropolis", "Prestige Shantiniketan"]
    lakeside = next(entry for entry in listed.json()["apartments"] if entry["id"] == hubs.pk)
    assert lakeside["active_families"] == 2
    assert lakeside["towers"] == ["Tower A (Lilac)", "Tower B (Orchid)"]
    assert (lakeside["locality"], lakeside["city"], lakeside["pin_code"]) == ("Whitefield", "Bengaluru", "560048")
    assert lakeside["next_window"]["starts_at"] and lakeside["next_window"]["ends_at"]
    assert set(lakeside) == {"id", "name", "locality", "city", "pin_code", "towers", "active_families", "next_window"}
    assert [entry["name"] for entry in APIClient().get(DIRECTORY, {"q": "whitefield"}).json()["apartments"]] == ["Prestige Shantiniketan"]
    assert APIClient().get(DIRECTORY, {"q": "Unapproved"}).json()["apartments"] == []


def test_join_request_requires_sign_in_and_is_idempotent(hubs):
    from communities.models import JoinRequest

    assert APIClient().post(REQUESTS, join(hubs), format="json").status_code == 403
    resident = actor(User.objects.create_user("ananya"))
    created = resident.post(REQUESTS, join(hubs), format="json")
    assert created.status_code == 201, created.data
    assert created.json()["status"] == "pending"
    assert created.json()["apartment_name"] == "Prestige Shantiniketan"
    again = resident.post(REQUESTS, join(hubs, flat_number="A-1205"), format="json")
    assert again.status_code == 200
    assert again.json()["id"] == created.json()["id"]
    stored = JoinRequest.objects.get()
    assert (stored.mobile_number, stored.flat_number) == ("9845012345", "A-1205")
    assert [entry["id"] for entry in resident.get(REQUESTS).json()["requests"]] == [stored.pk]


@pytest.mark.parametrize(("field", "value"), [
    ("tower", "Tower Z"),
    ("flat_number", " "),
    ("resident_name", ""),
    ("mobile_number", "12345"),
])
def test_join_request_validation(hubs, field, value):
    response = actor(User.objects.create_user("ananya")).post(REQUESTS, join(hubs, **{field: value}), format="json")
    assert response.status_code == 400
    assert field in response.json()


def test_join_request_needs_an_approved_hub_and_rejects_existing_members(hubs):
    unapproved = Apartment.objects.get(name="Unapproved Towers")
    resident = actor(User.objects.create_user("ananya"))
    assert resident.post(REQUESTS, join(unapproved, tower="Main"), format="json").status_code == 404
    member = actor(User.objects.get(username="member-one"))
    response = member.post(REQUESTS, join(hubs), format="json")
    assert response.status_code == 409


def test_free_text_tower_when_the_hub_lists_none(hubs):
    brigade = Apartment.objects.get(name="Brigade Metropolis")
    resident = actor(User.objects.create_user("ananya"))
    assert resident.post(REQUESTS, join(brigade, tower="Block 7"), format="json").status_code == 201
    assert resident.post(REQUESTS, join(brigade, tower="  "), format="json").status_code == 400


def test_operations_approval_creates_the_membership_once(hubs):
    from communities.models import JoinRequest

    user = User.objects.create_user("ananya")
    actor(user).post(REQUESTS, join(hubs), format="json")
    pending = JoinRequest.objects.get()
    for role_client in (APIClient(), actor(user)):
        assert role_client.get(STAFF).status_code == 403
    staff = operator()
    listed = actor(staff).get(STAFF).json()["requests"]
    assert [(entry["resident_name"], entry["username"], entry["status"]) for entry in listed] == [("Ananya Sharma", "ananya", "pending")]

    path = f"{STAFF}{pending.pk}/decision/"
    assert actor(staff).post(path, {"decision": "approve"}, format="json").status_code == 400  # A note is required.
    for _ in range(2):
        decided = actor(staff).post(path, {"decision": "approve", "note": "Flat verified with the RWA"}, format="json")
        assert decided.status_code == 200, decided.data
    assert decided.json()["status"] == "approved"
    assert ApartmentMembership.objects.filter(user=user, apartment=hubs, active=True).count() == 1
    assert actor(staff).post(path, {"decision": "decline", "note": "Changed"}, format="json").status_code == 409
    assert actor(user).get("/api/v1/communities/").json()["communities"] == [{"id": hubs.pk, "name": hubs.name}]


def test_declined_request_does_not_enroll_and_reactivates_former_member_on_approval(hubs):
    from communities.models import JoinRequest

    staff = operator()
    declined_user = User.objects.create_user("declined")
    actor(declined_user).post(REQUESTS, join(hubs), format="json")
    request = JoinRequest.objects.get(user=declined_user)
    response = actor(staff).post(f"{STAFF}{request.pk}/decision/", {"decision": "decline", "note": "Not a resident"}, format="json")
    assert response.json()["status"] == "declined"
    assert not ApartmentMembership.objects.filter(user=declined_user).exists()
    # A declined resident can try again with a fresh request.
    assert actor(declined_user).post(REQUESTS, join(hubs), format="json").status_code == 201

    former = User.objects.get(username="former")
    actor(former).post(REQUESTS, join(hubs), format="json")
    request = JoinRequest.objects.get(user=former)
    actor(staff).post(f"{STAFF}{request.pk}/decision/", {"decision": "approve", "note": "Moved back in"}, format="json")
    assert ApartmentMembership.objects.get(user=former, apartment=hubs).active is True


def test_operations_edits_hub_location_and_towers(hubs):
    staff = actor(operator())
    response = staff.patch(f"/api/v1/staff/communities/{hubs.pk}/", {
        "locality": "Whitefield Main Road", "pin_code": "560066", "towers": ["Tower A", "Tower B", "Tower B"],
    }, format="json")
    assert response.status_code == 400
    response = staff.patch(f"/api/v1/staff/communities/{hubs.pk}/", {
        "locality": "Whitefield Main Road", "pin_code": "560066", "towers": ["Tower A", "Tower B"],
    }, format="json")
    assert response.status_code == 200, response.data
    assert (response.json()["pin_code"], response.json()["towers"]) == ("560066", ["Tower A", "Tower B"])
    assert staff.patch(f"/api/v1/staff/communities/{hubs.pk}/", {"pin_code": "12"}, format="json").status_code == 400
