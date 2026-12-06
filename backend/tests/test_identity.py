import time
from unittest.mock import patch

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from django.contrib.auth.models import Group
from django.test import override_settings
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


def test_auth0_sign_in_creates_unassigned_account_without_linking_email(api, people, scopes):
    existing = people["farmer"]
    existing.email = "farmer@example.test"
    existing.save(update_fields=["email"])
    claims = {
        "sub": "auth0|new-account",
        "email": "farmer@example.test",
        "email_verified": True,
    }
    token = csrf(api)
    with patch("accounts.views.verify_auth0_access_token", return_value=claims):
        response = api.post(
            "/api/v1/auth/auth0/",
            HTTP_AUTHORIZATION="Bearer test-access-token",
            HTTP_X_CSRFTOKEN=token,
        )
        assert response.status_code == 204
        account_model = type(existing)
        account = account_model.objects.get(auth0_sub=claims["sub"])
        assert account.pk != existing.pk
        assert account.email == claims["email"]
        assert not account.has_usable_password()
        assert api.get("/api/v1/me/").json() == {
            "id": account.pk, "roles": [],
            "scopes": {"apartment_ids": [], "supplier_ids": []},
        }

        assert api.post(
            "/api/v1/auth/auth0/",
            HTTP_AUTHORIZATION="Bearer test-access-token",
            HTTP_X_CSRFTOKEN=csrf(api),
        ).status_code == 204
        assert account_model.objects.filter(auth0_sub=claims["sub"]).count() == 1
    assert existing.auth0_sub is None


def test_auth0_access_token_requires_expected_audience_and_issuer():
    from accounts.views import verify_auth0_access_token

    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    claims = {
        "sub": "auth0|test-account",
        "iss": "https://tenant.example.test/",
        "aud": "https://farm.example.test/api",
        "exp": int(time.time()) + 60,
    }
    valid_token = jwt.encode(claims, private_key, algorithm="RS256", headers={"kid": "test-key"})
    wrong_audience = jwt.encode(
        {**claims, "aud": "https://other.example.test/api"},
        private_key,
        algorithm="RS256",
        headers={"kid": "test-key"},
    )
    wrong_issuer = jwt.encode(
        {**claims, "iss": "https://other.example.test/"},
        private_key,
        algorithm="RS256",
        headers={"kid": "test-key"},
    )
    with override_settings(AUTH0_DOMAIN="tenant.example.test", AUTH0_AUDIENCE=claims["aud"]):
        with patch("accounts.views.PyJWKClient") as jwks:
            jwks.return_value.get_signing_key_from_jwt.return_value.key = private_key.public_key()
            assert verify_auth0_access_token(valid_token)["sub"] == claims["sub"]
            with pytest.raises(jwt.InvalidAudienceError):
                verify_auth0_access_token(wrong_audience)
            with pytest.raises(jwt.InvalidIssuerError):
                verify_auth0_access_token(wrong_issuer)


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
