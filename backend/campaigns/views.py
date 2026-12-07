from django.utils import timezone
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from communities.access import eligible_apartments
from communities.models import DeliveryWindow
from orders.serializers import Cancellation, timestamp
from suppliers.access import IsProcurement

from .models import Campaign
from .serializers import CampaignCreate, campaign_data
from .services import decide_campaign, open_campaign


@never_cache
@api_view(["GET"])
def resident_campaigns(request):
    available = Campaign.objects.filter(apartment__in=eligible_apartments(request.user))
    queryset = available.exclude(state=Campaign.State.DRAFT).select_related("apartment")
    return Response({"campaigns": [campaign_data(campaign) for campaign in queryset]})


@never_cache
@api_view(["GET", "POST"])
@permission_classes([IsProcurement])
def staff_campaigns(request):
    if request.method == "GET":
        queryset = Campaign.objects.select_related("apartment")
        return Response({"campaigns": [campaign_data(campaign) for campaign in queryset]})
    data = CampaignCreate(data=request.data)
    data.is_valid(raise_exception=True)
    return Response(campaign_data(data.save()), status=201)


@never_cache
@api_view(["GET"])
@permission_classes([IsProcurement])
def staff_windows(request):
    windows = DeliveryWindow.objects.filter(
        apartment__pilot_approved=True, active=True, starts_at__gt=timezone.now(),
    ).select_related("apartment")
    return Response({"windows": [{
        "id": window.pk, "apartment_id": window.apartment_id, "apartment_name": window.apartment.name,
        "starts_at": timestamp(window.starts_at), "ends_at": timestamp(window.ends_at),
    } for window in windows]})


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
def open_view(request, pk):
    return Response(campaign_data(open_campaign(pk)))


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
def close_view(request, pk):
    return Response(campaign_data(decide_campaign(pk, request.user)))


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
def cancel_view(request, pk):
    data = Cancellation(data=request.data)
    data.is_valid(raise_exception=True)
    return Response(campaign_data(decide_campaign(pk, request.user, **data.validated_data)))
