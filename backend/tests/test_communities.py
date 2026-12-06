from datetime import timedelta

import pytest
from django.contrib.auth.models import Group
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Apartment, ApartmentMembership, CoordinatorAssignment, User

STAFF = "/api/v1/staff/communities/"
RESIDENT = "/api/v1/communities/"
COORDINATOR = "/api/v1/coordinator/communities/"


def actor(user):
    client = APIClient(enforce_csrf_checks=True)
    client.force_login(user)
    client.get("/api/v1/auth/csrf/")
    client.credentials(HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value)
    return client


@pytest.fixture
def communities():
    institute = Apartment.objects.create(name="Gulmohar Residency")
    court = Apartment.objects.create(name="Neem Court")
    resident = User.objects.create_user("resident-one")
    other_resident = User.objects.create_user("resident-two")
    coordinator = User.objects.create_user("coordinator-one")
    operator = User.objects.create_user("operator", is_staff=True)
    operator.groups.add(Group.objects.create(name="apartment_operator"))
    ApartmentMembership.objects.create(user=resident, apartment=institute)
    ApartmentMembership.objects.create(user=resident, apartment=court, active=False)
    ApartmentMembership.objects.create(user=other_resident, apartment=court)
    CoordinatorAssignment.objects.create(user=coordinator, apartment=institute)
    return institute, court, resident, other_resident, coordinator, operator


def approve(operator, apartment):
    response = operator.patch(f"{STAFF}{apartment.id}/", {"pilot_approved": True}, format="json")
    assert response.status_code == 200, response.json()
    assert response.json()["pilot_approved"]


def slot(operator, apartment, *, active=True):
    starts_at = timezone.now() + timedelta(days=1)
    response = operator.post(
        f"{STAFF}{apartment.id}/delivery-windows/",
        {
            "starts_at": starts_at.isoformat(),
            "ends_at": (starts_at + timedelta(hours=1)).isoformat(),
            "delivery_fee_paise": 2500,
            "active": active,
        },
        format="json",
    )
    assert response.status_code == 201, response.json()
    return response.json()


@pytest.mark.django_db
def test_staff_approval_and_resident_scoping(communities):
    institute, court, resident, other_resident, coordinator, operator = communities
    buyer, other_buyer, admin = actor(resident), actor(other_resident), actor(operator)

    assert buyer.get(RESIDENT).json() == {"communities": []}
    assert buyer.get(f"{RESIDENT}{institute.id}/delivery-windows/").status_code == 404
    assert buyer.patch(f"{STAFF}{institute.id}/", {"pilot_approved": True}, format="json").status_code == 403
    assert actor(coordinator).get(f"{RESIDENT}{institute.id}/delivery-windows/").status_code == 404

    for apartment in (institute, court):
        approve(admin, apartment)
        slot(admin, apartment)
    assert buyer.get(RESIDENT).json() == {"communities": [{"id": institute.id, "name": institute.name}]}
    assert other_buyer.get(RESIDENT).json() == {"communities": [{"id": court.id, "name": court.name}]}
    assert buyer.get(f"{RESIDENT}{court.id}/delivery-windows/").status_code == 404
    assert other_buyer.get(f"{RESIDENT}{institute.id}/delivery-windows/").status_code == 404

    public_window, = buyer.get(f"{RESIDENT}{institute.id}/delivery-windows/").json()["windows"]
    assert set(public_window) == {"id", "starts_at", "ends_at", "delivery_fee_paise"}
    assert public_window["delivery_fee_paise"] == 2500


@pytest.mark.django_db
def test_only_open_future_windows_are_bookable(communities):
    institute, _, resident, _, _, operator = communities
    admin, buyer = actor(operator), actor(resident)
    approve(admin, institute)

    from communities.models import DeliveryWindow

    starts_at = timezone.now() - timedelta(hours=1)
    DeliveryWindow.objects.create(
        apartment=institute, starts_at=starts_at, ends_at=starts_at + timedelta(hours=2),
    )
    slot(admin, institute, active=False)
    upcoming = slot(admin, institute)
    url = f"{RESIDENT}{institute.id}/delivery-windows/"
    assert [window["id"] for window in buyer.get(url).json()["windows"]] == [upcoming["id"]]
    response = admin.patch(
        f"{STAFF}{institute.id}/delivery-windows/{upcoming['id']}/", {"active": False}, format="json",
    )
    assert response.status_code == 200
    assert buyer.get(url).json() == {"windows": []}


@pytest.mark.django_db
def test_coordinator_assignment_stays_separate_from_membership(communities):
    institute, court, resident, _, coordinator, operator = communities
    admin, handoff = actor(operator), actor(coordinator)
    ApartmentMembership.objects.create(user=coordinator, apartment=court)
    for apartment in (institute, court):
        approve(admin, apartment)
        slot(admin, apartment)
    view, = handoff.get(COORDINATOR).json()["communities"]
    assert view["id"] == institute.id
    assert view["name"] == institute.name
    assert set(view["windows"][0]) == {"id", "starts_at", "ends_at"}

    assignment_url = f"{STAFF}{court.id}/coordinators/"
    assert actor(resident).post(assignment_url, {"username": coordinator.username}, format="json").status_code == 403
    assert admin.post(assignment_url, {"username": coordinator.username}, format="json").status_code == 200
    assert {community["id"] for community in handoff.get(COORDINATOR).json()["communities"]} == {
        institute.id, court.id,
    }
    response = admin.post(assignment_url, {"username": coordinator.username, "active": False}, format="json")
    assert response.status_code == 200
    assert [item["id"] for item in handoff.get(COORDINATOR).json()["communities"]] == [institute.id]


@pytest.mark.django_db
def test_staff_can_register_and_enroll_existing_account(communities):
    _, _, resident, _, _, operator = communities
    admin = actor(operator)
    response = admin.post(STAFF, {"name": "Banyan Enclave"}, format="json")
    assert response.status_code == 201
    apartment = response.json()
    assert apartment["pilot_approved"] is False
    url = f"{STAFF}{apartment['id']}/memberships/"
    assert admin.post(url, {"username": "missing-account"}, format="json").status_code == 400
    for _ in range(2):
        assert admin.post(url, {"username": resident.username}, format="json").status_code == 200
    assert ApartmentMembership.objects.filter(apartment_id=apartment["id"], user=resident).count() == 1
    detail = admin.get(f"{STAFF}{apartment['id']}/").json()
    assert detail["memberships"] == [{"username": resident.username, "active": True}]


@pytest.mark.django_db
def test_window_edit_cannot_move_to_other_apartment_or_use_invalid_times(communities):
    institute, court, _, _, _, operator = communities
    admin = actor(operator)
    window = slot(admin, institute)
    correct = f"{STAFF}{institute.id}/delivery-windows/{window['id']}/"
    other = f"{STAFF}{court.id}/delivery-windows/{window['id']}/"
    assert admin.patch(other, {"active": False}, format="json").status_code == 404
    assert admin.patch(correct, {"ends_at": window["starts_at"]}, format="json").status_code == 400
    assert admin.patch(correct, {"delivery_fee_paise": -1}, format="json").status_code == 400
    assert admin.patch(correct, {"starts_at": "2020-01-01T09:00:00+05:30"}, format="json").status_code == 400
    assert admin.patch(correct, {"starts_at": "2035-01-01T09:00:00"}, format="json").status_code == 400
    assert admin.patch(correct, {"starts_at": 123}, format="json").status_code == 400
