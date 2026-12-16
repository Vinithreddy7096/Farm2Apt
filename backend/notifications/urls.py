from django.conf import settings
from django.urls import path
from django.views.decorators.cache import never_cache
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from suppliers.access import IsProcurement

from . import inbox_views
from .models import Notification, NotificationPreference


class PreferenceInput(serializers.Serializer):
    enabled = serializers.BooleanField()


@never_cache
@api_view(["GET", "PUT"])
def preferences(request):
    if request.method == "PUT":
        if not settings.NOTIFICATION_SIMULATION_ENABLED:
            raise PermissionDenied("Notification preferences are unavailable.")
        data = PreferenceInput(data=request.data)
        data.is_valid(raise_exception=True)
        setting, _ = NotificationPreference.objects.update_or_create(user=request.user, defaults=data.validated_data)
        return Response({"enabled": setting.enabled})
    return Response({"enabled": NotificationPreference.objects.filter(user=request.user, enabled=True).exists()})


@never_cache
@api_view(["GET"])
@permission_classes([IsProcurement])
def deliveries(request):
    queryset = Notification.objects.order_by("-pk")[:100]
    return Response({"notifications": list(queryset.values("id", "order_id", "event", "channel", "status", "attempts", "sent_at"))})


urlpatterns = [
    path("notifications/inbox/", inbox_views.inbox),
    path("notifications/inbox/summary/", inbox_views.summary),
    path("notifications/inbox/<int:pk>/read/", inbox_views.read),
    path("notifications/inbox/read-all/", inbox_views.read_all),
    path("notifications/inbox/preferences/", inbox_views.preferences),
    path("notifications/preferences/", preferences),
    path("staff/notification-deliveries/", deliveries),
]
