from datetime import UTC

from django.utils import timezone
from rest_framework import serializers

from communities.models import DeliveryWindow
from orders.serializers import timestamp

from .models import Campaign
from .services import captured_orders


class CampaignCreate(serializers.ModelSerializer):
    apartment_id = serializers.IntegerField(min_value=1)
    window_id = serializers.IntegerField(min_value=1)
    cutoff_at = serializers.DateTimeField(default_timezone=UTC)
    minimum_orders = serializers.IntegerField(min_value=1, max_value=10000)
    capacity_orders = serializers.IntegerField(min_value=1, max_value=10000)

    class Meta:
        model = Campaign
        fields = ("apartment_id", "window_id", "minimum_orders", "capacity_orders", "cutoff_at")

    def validate(self, data):
        window = DeliveryWindow.objects.filter(pk=data["window_id"], apartment_id=data["apartment_id"]).first()
        if not window:
            raise serializers.ValidationError({"window_id": "Choose a window in this apartment."})
        if not timezone.now() < data["cutoff_at"] < window.starts_at:
            raise serializers.ValidationError({"cutoff_at": "Set a future cutoff before the collection window starts."})
        if data["minimum_orders"] > data["capacity_orders"]:
            raise serializers.ValidationError({"capacity_orders": "Capacity must be at least the minimum."})
        return data


def campaign_terms(campaign):
    return {
        "id": campaign.pk,
        "minimum_orders": campaign.minimum_orders,
        "capacity_orders": campaign.capacity_orders,
        "cutoff_at": timestamp(campaign.cutoff_at),
    }


def campaign_data(campaign):
    return {
        **campaign_terms(campaign),
        "apartment_id": campaign.apartment_id,
        "apartment_name": campaign.apartment.name,
        "window_id": campaign.window_id,
        "state": campaign.state,
        "active_commitments": campaign.orders.filter(status="staged").count(),
        "captured_orders": (
            campaign.captured_at_close if campaign.captured_at_close is not None else captured_orders(campaign).count()
        ),
        "closed_at": timestamp(campaign.closed_at),
    }
