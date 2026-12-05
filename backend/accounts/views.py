import json

from django.contrib.auth import authenticate, login, logout
from django.http import HttpResponse, JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .access import identity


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
def sign_in(request):
    try:
        data = json.loads(request.body) if request.content_type == "application/json" else None
    except (UnicodeError, ValueError):
        data = None
    if isinstance(data, dict):
        username, password = data.get("username"), data.get("password")
        if isinstance(username, str) and isinstance(password, str) and len(username) <= 150:
            user = authenticate(request, username=username, password=password)
            if user is not None:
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
@api_view(["GET"])
def me(request):
    return Response(identity(request.user))
