import hashlib
import json

import jwt
from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login, logout
from django.contrib.auth.hashers import make_password
from django.http import Http404, HttpResponse, JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from jwt import PyJWKClient, PyJWKClientError
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .access import STAFF_ROLES, WORKSPACE_ROLES, identity, workspace_roles


class Auth0NotConfigured(Exception):
    pass


def workspace_access_required():
    return JsonResponse({
        "code": "workspace_access_required",
        "detail": "This account does not have access to this workspace.",
    }, status=403)


def verify_auth0_access_token(token):
    domain = settings.AUTH0_DOMAIN
    audience = settings.AUTH0_AUDIENCE
    if not domain or not audience:
        raise Auth0NotConfigured
    issuer = f"https://{domain}/"
    jwks = PyJWKClient(f"{issuer}.well-known/jwks.json")
    signing_key = jwks.get_signing_key_from_jwt(token)
    return jwt.decode(
        token,
        signing_key.key,
        algorithms=["RS256"],
        audience=audience,
        issuer=issuer,
    )


@never_cache
def csrf_failure(request, reason=""):
    return JsonResponse({"detail": "CSRF verification failed."}, status=403)


@never_cache
@require_GET
@ensure_csrf_cookie
def csrf_cookie(request):
    return HttpResponse(status=204)


@never_cache
@require_POST
@csrf_protect
def sign_in(request, workspace=None):
    if workspace is not None and workspace not in WORKSPACE_ROLES:
        raise Http404
    try:
        data = json.loads(request.body) if request.content_type == "application/json" else None
    except (UnicodeError, ValueError):
        data = None
    if isinstance(data, dict):
        username, password = data.get("username"), data.get("password")
        if isinstance(username, str) and isinstance(password, str) and len(username) <= 150:
            user = authenticate(request, username=username, password=password)
            if user is not None:
                if workspace is not None and workspace not in workspace_roles(user):
                    return workspace_access_required()
                login(request, user)
                return HttpResponse(status=204)
    return JsonResponse({"detail": "Invalid username or password."}, status=400)


@never_cache
@require_POST
@csrf_protect
def sign_out(request):
    logout(request)
    return HttpResponse(status=204)


@never_cache
@require_POST
@csrf_protect
def auth0_sign_in(request, workspace=None):
    if workspace is not None and workspace not in WORKSPACE_ROLES:
        raise Http404
    authorization = request.headers.get("Authorization", "")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        return JsonResponse({"detail": "A valid Auth0 access token is required."}, status=401)
    try:
        claims = verify_auth0_access_token(token)
    except Auth0NotConfigured:
        return JsonResponse({"detail": "Auth0 sign-in is not configured."}, status=503)
    except (jwt.PyJWTError, PyJWKClientError):
        return JsonResponse({"detail": "The Auth0 access token is invalid."}, status=401)

    subject = claims.get("sub")
    if not isinstance(subject, str) or not subject or len(subject) > 255:
        return JsonResponse({"detail": "The Auth0 access token has no valid subject."}, status=401)
    users = get_user_model().objects
    if workspace in STAFF_ROLES:
        user = users.filter(auth0_sub=subject).first()
        if user is None:
            return workspace_access_required()
    else:
        email = claims.get("email", "")
        if claims.get("email_verified") is not True or not isinstance(email, str) or len(email) > 254:
            email = ""
        username = "auth0_" + hashlib.sha256(subject.encode("utf-8")).hexdigest()[:32]
        user, _ = users.get_or_create(
            auth0_sub=subject,
            defaults={"username": username, "email": email, "password": make_password(None)},
        )
    if not user.is_active:
        return JsonResponse({"detail": "This account is disabled."}, status=403)
    if workspace is not None and workspace not in workspace_roles(user):
        return workspace_access_required()
    login(request, user, backend="django.contrib.auth.backends.ModelBackend")
    return HttpResponse(status=204)


@never_cache
@api_view(["GET"])
def me(request):
    return Response(identity(request.user))
