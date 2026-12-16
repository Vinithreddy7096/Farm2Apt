from django.conf import settings
from django.http import Http404
from django.views.decorators.cache import never_cache
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from . import inbox_service
from .models import InboxPreference


class StrictInput(serializers.Serializer):
    def to_internal_value(self, data):
        if not hasattr(data, "keys") or set(data) - self.fields.keys():
            raise serializers.ValidationError("Unexpected input.")
        if hasattr(data, "getlist") and any(len(data.getlist(key)) != 1 for key in data):
            raise serializers.ValidationError("Repeated input.")
        return super().to_internal_value(data)


class ListInput(StrictInput):
    filter = serializers.ChoiceField(choices=["all", "unread"], default="all")
    before_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1, required=False)
    limit = serializers.IntegerField(min_value=1, max_value=50, default=25)


class ReadAllInput(StrictInput):
    through_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1)
    filter = serializers.ChoiceField(choices=["all", "unread"])


class PreferenceInput(StrictInput):
    routine_enabled = serializers.JSONField()

    def validate_routine_enabled(self, value):
        if type(value) is not bool:
            raise serializers.ValidationError("Enter a boolean.")
        return value


def _require_inbox(request):
    if not request.user.is_active:
        raise PermissionDenied()
    if not settings.IN_APP_NOTIFICATIONS:
        raise Http404


def _validated(serializer, data):
    parsed = serializer(data=data)
    parsed.is_valid(raise_exception=True)
    return parsed.validated_data


@never_cache
@api_view(["GET"])
def inbox(request):
    _require_inbox(request)
    return Response(inbox_service.list_inbox(request.user, **_validated(ListInput, request.query_params)))


@never_cache
@api_view(["GET"])
def summary(request):
    _require_inbox(request)
    return Response({"unread_count": inbox_service.unread_count(request.user)})


@never_cache
@api_view(["POST"])
def read(request, pk):
    _require_inbox(request)
    _validated(StrictInput, request.data)
    if not 0 < pk <= 2**63 - 1:
        raise Http404
    notice = inbox_service.mark_read(request.user, pk)
    return Response({"id": notice.pk, "read_at": notice.read_at})


@never_cache
@api_view(["POST"])
def read_all(request):
    _require_inbox(request)
    data = _validated(ReadAllInput, request.data)
    return Response(inbox_service.mark_all_read(request.user, data["through_id"]))


@never_cache
@api_view(["GET", "PUT"])
def preferences(request):
    _require_inbox(request)
    if request.method == "PUT":
        InboxPreference.objects.update_or_create(
            user=request.user, defaults=_validated(PreferenceInput, request.data),
        )
    enabled = not InboxPreference.objects.filter(user=request.user, routine_enabled=False).exists()
    return Response({"routine_enabled": enabled})
