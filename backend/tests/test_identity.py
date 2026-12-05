import pytest
from django.contrib.auth.models import Group
from django.urls import path
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.test import APIClient

from config.urls import urlpatterns as api_urls

pytestmark = pytest.mark.django_db
PASSWORD = "identity-tests-only"


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def scoped_view(request, kind, pk):
    from accounts.access import can_access_apartment, can_access_supplier

    policy = {"supplier": can_access_supplier, "apartment": can_access_apartment}[kind]
    return Response(status=204 if policy(request.user, pk) else 403)


urlpatterns = [*api_urls, path("scope/<str:kind>/<int:pk>/", scoped_view)]


@pytest.fixture(autouse=True)
def test_routes(settings):
    settings.ROOT_URLCONF = __name__


@pytest.fixture
def api():
    return APIClient(enforce_csrf_checks=True)


@pytest.fixture
def people(django_user_model):
    return {role: django_user_model.objects.create_user(role, password=PASSWORD)
            for role in ("farmer", "resident", "other", "staff")}


@pytest.fixture
def scopes(people):
    from accounts.models import Apartment, ApartmentMembership, SupplierProfile

    first = Apartment.objects.create(name="First")
    second = Apartment.objects.create(name="Second")
    ApartmentMembership.objects.create(user=people["resident"], apartment=first)
    supplier = SupplierProfile.objects.create(user=people["farmer"])
    other = SupplierProfile.objects.create(user=people["other"])
    return first, second, supplier, other


def csrf(api):
    assert api.get("/api/v1/auth/csrf/").status_code == 204
    return api.cookies["csrftoken"].value


def test_login_requires_csrf(api, people):
    url = "/api/v1/auth/login/"
    credentials = {"username": "farmer", "password": PASSWORD}
    rejected = api.post(url, credentials, format="json")
    assert rejected.status_code == 403
    assert "no-store" in rejected["Cache-Control"]
    token = csrf(api)
    assert api.post(url, {**credentials, "password": "wrong"}, format="json",
                    HTTP_X_CSRFTOKEN=token).status_code == 400
    assert api.post(url, credentials, format="json", HTTP_X_CSRFTOKEN=token).status_code == 204


def test_logout_invalidates_session(api, people):
    assert api.get("/api/v1/me/").status_code == 403
    token = csrf(api)
    assert api.post("/api/v1/auth/login/", {"username": "farmer", "password": PASSWORD},
                    format="json", HTTP_X_CSRFTOKEN=token).status_code == 204
    assert api.get("/api/v1/me/").status_code == 200
    assert api.post("/api/v1/auth/logout/").status_code == 403
    assert api.post("/api/v1/auth/logout/", HTTP_X_CSRFTOKEN=csrf(api)).status_code == 204
    assert api.get("/api/v1/me/").status_code == 403


def test_me_exposes_only_own_scopes(api, people, scopes):
    first, _, supplier, _ = scopes
    api.force_login(people["farmer"])
    response = api.get("/api/v1/me/")
    assert response.json() == {
        "id": people["farmer"].pk, "roles": ["farmer"],
        "scopes": {"apartment_ids": [], "supplier_ids": [supplier.pk]},
    }
    assert "no-store" in response["Cache-Control"]
    api.force_login(people["resident"])
    assert api.get("/api/v1/me/").json()["scopes"] == {
        "apartment_ids": [first.pk], "supplier_ids": [],
    }


def test_farmer_cannot_view_other_supplier(api, people, scopes):
    _, _, supplier, other = scopes
    api.force_login(people["farmer"])
    assert api.get(f"/scope/supplier/{supplier.pk}/").status_code == 204
    assert api.get(f"/scope/supplier/{other.pk}/").status_code == 403


def test_resident_cannot_view_supplier(api, people, scopes):
    api.force_login(people["resident"])
    assert api.get(f"/scope/supplier/{scopes[2].pk}/").status_code == 403


def test_other_apartment_denied(api, people, scopes):
    first, second, _, _ = scopes
    api.force_login(people["resident"])
    assert api.get(f"/scope/apartment/{first.pk}/").status_code == 204
    assert api.get(f"/scope/apartment/{second.pk}/").status_code == 403


def test_disabled_membership_denied(api, people, scopes):
    from accounts.models import ApartmentMembership, CoordinatorAssignment
    first, second, _, _ = scopes
    user = people["resident"]
    api.force_login(user)
    ApartmentMembership.objects.filter(user=user).update(active=False)
    assignment = CoordinatorAssignment.objects.create(user=user, apartment=second)
    assert api.get(f"/scope/apartment/{first.pk}/").status_code == 403
    assert api.get(f"/scope/apartment/{second.pk}/").status_code == 204
    assignment.active = False
    assignment.save(update_fields=["active"])
    assert api.get(f"/scope/apartment/{second.pk}/").status_code == 403


def test_staff_permissions_are_explicit(api, people, scopes):
    first, _, supplier, _ = scopes
    staff = people["staff"]
    staff.is_staff = True
    staff.save(update_fields=["is_staff"])
    api.force_login(staff)
    assert api.get(f"/scope/supplier/{supplier.pk}/").status_code == 403
    staff.groups.add(Group.objects.create(name="procurement"))
    assert api.get(f"/scope/supplier/{supplier.pk}/").status_code == 204
    assert api.get(f"/scope/apartment/{first.pk}/").status_code == 403
    staff.groups.add(Group.objects.create(name="apartment_operator"))
    assert api.get(f"/scope/apartment/{first.pk}/").status_code == 204
    staff.is_active = False
    staff.save(update_fields=["is_active"])
    assert api.get(f"/scope/supplier/{supplier.pk}/").status_code == 403
