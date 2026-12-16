import logging

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import APIException

from notifications.inbox_service import publish_notice
from accounts.models import Apartment, ApartmentMembership
from communities.models import DeliveryWindow
from inventory.models import StockLot

from .models import Campaign, CampaignCancellation


logger = logging.getLogger(__name__)


class CampaignConflict(APIException):
    status_code = 409


def lock_campaign(campaign_id):
    return get_object_or_404(Campaign.objects.select_for_update(), pk=campaign_id)


@transaction.atomic
def open_campaign(campaign_id):
    campaign = lock_campaign(campaign_id)
    if campaign.state == Campaign.State.OPEN:
        return campaign
    if campaign.state != Campaign.State.DRAFT:
        raise CampaignConflict("A decided campaign cannot be opened.")
    if not settings.PAYMENT_SIMULATION_ENABLED:
        # Residents cannot join or pay for a campaign here, so opening one would only block the window.
        raise CampaignConflict("Campaigns cannot open until payments are available in this environment.")
    window = DeliveryWindow.objects.select_for_update(of=("self",)).select_related("apartment").get(pk=campaign.window_id)
    if not (window.active and window.apartment.pilot_approved and timezone.now() < campaign.cutoff_at < window.starts_at):
        raise CampaignConflict("Choose an approved collection window with a future cutoff.")
    if Campaign.objects.filter(window=window, state=Campaign.State.OPEN).exists():
        raise CampaignConflict("That window already has an open campaign.")
    campaign.state = Campaign.State.OPEN
    campaign.save(update_fields=["state"])
    return campaign


def captured_orders(campaign):
    members = ApartmentMembership.objects.filter(apartment_id=campaign.apartment_id, active=True).values("user_id")
    return campaign.orders.filter(
        status="staged", payment__status="captured", payment__eligible_for_qualification=True,
        payment__captured_at__lt=campaign.cutoff_at, resident_id__in=members,
        resident__is_active=True, apartment__pilot_approved=True, window__active=True,
    )


@transaction.atomic
def decide_campaign(campaign_id, actor=None, reason=None):
    from notifications.services import queue_order_update
    from orders.models import OrderLine
    from orders.services import cancel_order
    from payments.models import PaymentAttempt

    campaign = lock_campaign(campaign_id)
    if campaign.state == Campaign.State.QUALIFIED and reason is not None:
        return _cancel_qualified(campaign, actor, reason)
    if campaign.state in (Campaign.State.QUALIFIED, Campaign.State.MISSED, Campaign.State.CANCELLED):
        if reason is not None and campaign.state != Campaign.State.CANCELLED:
            raise CampaignConflict("This campaign already has a cutoff decision.")
        return campaign
    now = timezone.now()
    if reason is None and (campaign.state != Campaign.State.OPEN or now < campaign.cutoff_at):
        raise CampaignConflict("This campaign is not ready for cutoff.")

    # Enrollment and window mutations lock the apartment first.
    Apartment.objects.select_for_update(no_key=True).only("pk").get(pk=campaign.apartment_id)
    DeliveryWindow.objects.select_for_update(no_key=True).only("pk").get(pk=campaign.window_id)
    active_ids = list(campaign.orders.select_for_update().filter(status="staged").order_by("pk").values_list("pk", flat=True))
    list(PaymentAttempt.objects.select_for_update().filter(order_id__in=active_ids).order_by("pk").values_list("pk", flat=True))
    paid_ids = set(captured_orders(campaign).values_list("pk", flat=True))
    qualified = reason is None and len(paid_ids) >= campaign.minimum_orders
    if reason is not None:
        campaign.state = Campaign.State.CANCELLED
        notice = "campaign_cancelled"
        release_reason = reason
    elif qualified:
        campaign.state = Campaign.State.QUALIFIED
        notice = "campaign_qualified"
        release_reason = "Payment was incomplete at cutoff."
    else:
        campaign.state = Campaign.State.MISSED
        notice = "campaign_missed"
        release_reason = "The campaign did not meet its minimum."

    campaign.closed_at = now
    campaign.closed_by = actor
    campaign.captured_at_close = len(paid_ids)
    campaign.decision_reason = "" if qualified else release_reason
    campaign.save(update_fields=["state", "closed_at", "closed_by", "captured_at_close", "decision_reason"])
    accepted_ids = paid_ids if qualified else set()
    if accepted_ids:
        campaign.orders.filter(pk__in=accepted_ids).update(qualified_at=now)
    cancelled_ids = set(active_ids) - accepted_ids
    lot_ids = OrderLine.objects.filter(order_id__in=cancelled_ids).values("reservation__lot_id")
    # Different campaigns can share stock. Acquire every lot for this decision in the same order as checkout.
    list(StockLot.objects.select_for_update().filter(pk__in=lot_ids).order_by("pk").values_list("pk", flat=True))
    for order in campaign.orders.filter(pk__in=active_ids).order_by("pk"):
        if order.pk in cancelled_ids:
            order = cancel_order(order.pk, actor, release_reason)
        event = "payment_incomplete" if qualified and order.pk in cancelled_ids else notice
        queue_order_update(order, event)
        publish_notice(event, order, occurrence=f"order:{order.pk}:campaign:{campaign.pk}")
    return campaign


def sweep_campaigns(batch=100):
    due = list(Campaign.objects.filter(state=Campaign.State.OPEN, cutoff_at__lte=timezone.now())
               .order_by("cutoff_at", "pk").values_list("pk", flat=True)[:batch])
    decided = 0
    for campaign_id in due:
        # One failing campaign must not hold back every later cutoff.
        try:
            decide_campaign(campaign_id)
        except Exception as exc:
            logger.error("Campaign %s cutoff failed (%s)", campaign_id, type(exc).__name__)
        else:
            decided += 1
    return decided


def _cancel_qualified(campaign, actor, reason):
    """Cancel a qualified campaign before anything leaves the hub. The caller holds the campaign lock."""
    from fulfillment.models import Fulfillment
    from notifications.services import queue_order_update
    from orders.models import OrderLine
    from orders.services import cancel_order
    from payments.models import PaymentAttempt

    # Dispatch locks the campaign first too, so this check and dispatch cannot interleave.
    dispatched = (Fulfillment.State.DISPATCHED, Fulfillment.State.DELIVERED, Fulfillment.State.FAILED)
    if Fulfillment.objects.filter(order__campaign=campaign, state__in=dispatched).exists():
        raise CampaignConflict("An order in this campaign has dispatched. Handle the remaining orders individually.")

    Apartment.objects.select_for_update(no_key=True).only("pk").get(pk=campaign.apartment_id)
    DeliveryWindow.objects.select_for_update(no_key=True).only("pk").get(pk=campaign.window_id)
    active_ids = list(campaign.orders.select_for_update().filter(status="staged").order_by("pk").values_list("pk", flat=True))
    list(PaymentAttempt.objects.select_for_update().filter(order_id__in=active_ids).order_by("pk").values_list("pk", flat=True))
    lot_ids = OrderLine.objects.filter(order_id__in=active_ids).values("reservation__lot_id")
    list(StockLot.objects.select_for_update().filter(pk__in=lot_ids).order_by("pk").values_list("pk", flat=True))

    # The qualification fields stay on the campaign. This row records what the cancellation replaced.
    CampaignCancellation.objects.create(
        campaign=campaign, prior_state=campaign.state, prior_closed_at=campaign.closed_at,
        prior_closed_by=campaign.closed_by, prior_captured_at_close=campaign.captured_at_close,
        actor=actor, reason=reason,
    )
    campaign.state = Campaign.State.CANCELLED
    campaign.decision_reason = reason
    campaign.save(update_fields=["state", "decision_reason"])
    for order_id in active_ids:
        # Cancelling refunds the captured balance and releases unused reservations once.
        order = cancel_order(order_id, actor, reason)
        # Notifications are an outbox written in this transaction and delivered after commit.
        queue_order_update(order, "campaign_cancelled")
        publish_notice("campaign_cancelled", order, occurrence=f"order:{order.pk}:campaign:{campaign.pk}")
    return campaign
