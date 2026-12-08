from django.conf import settings
from django.db.models import Count, Min, Q
from django.utils import timezone
from redis import Redis, RedisError

from campaigns.models import Campaign
from config.celery import app
from fulfillment.models import Fulfillment
from fulfillment.services import eligible_for_warehouse
from notifications.models import Notification
from orders.models import Order
from payments.models import PaymentAttempt, ProviderEvent, Refund, SimulatedIntent

from .models import WorkerHeartbeat


WORKER_TASKS = ("campaign_cutoffs", "payment_reconciliation", "notification_outbox")


def mark_heartbeat(task):
    WorkerHeartbeat.objects.update_or_create(task=task, defaults={"last_completed_at": timezone.now()})


def broker_reachable():
    try:
        with Redis.from_url(app.conf.broker_url, socket_connect_timeout=1, socket_timeout=1, retry_on_timeout=False) as client:
            return bool(client.ping())
    except (RedisError, OSError, ValueError):
        return False


def operations_snapshot(*, broker_ok):
    now = timezone.now()

    def age(value):
        return max(0, int((now - value).total_seconds())) if value else None

    def backlog(queryset, field):
        totals = queryset.aggregate(count=Count("pk"), oldest=Min(field))
        return {"count": totals["count"], "oldest_age_seconds": age(totals["oldest"])}

    heartbeats = dict(WorkerHeartbeat.objects.values_list("task", "last_completed_at"))
    workers = {task: age(heartbeats.get(task)) for task in WORKER_TASKS}
    overdue_orders = Order.objects.filter(ends_at__lt=now)
    ready_to_pick = eligible_for_warehouse(overdue_orders).filter(fulfillment__isnull=True)
    stalled = overdue_orders.filter(
        Q(pk__in=ready_to_pick.values("pk"))
        | Q(fulfillment__state__in=(Fulfillment.State.PICKED, Fulfillment.State.PACKED, Fulfillment.State.DISPATCHED))
    )
    backlog_signals = {
        "overdue_cutoffs": backlog(Campaign.objects.filter(state="open", cutoff_at__lte=now), "cutoff_at"),
        "unreconciled_captures": backlog(SimulatedIntent.objects.filter(status="captured").exclude(
            payment__status=PaymentAttempt.Status.CAPTURED,
        ), "updated_at"),
        "payment_events_in_exception": backlog(ProviderEvent.objects.filter(
            status="exception", resolved_at__isnull=True,
        ), "observed_at"),
        "pending_refunds": backlog(Refund.objects.filter(status="pending"), "created_at"),
        "refunds_in_exception": backlog(Refund.objects.filter(status="exception"), "created_at"),
        "stuck_fulfillment": backlog(stalled, "ends_at"),
        "pending_notifications": backlog(Notification.objects.filter(
            status="pending", next_attempt_at__lte=now,
        ), "next_attempt_at"),
        "failed_notifications": backlog(Notification.objects.filter(status="exception"), "next_attempt_at"),
    }
    alerts = []
    if not broker_ok:
        alerts.append("broker_unavailable")
    if any(delay is None or delay >= settings.WORKER_STALE_SECONDS for delay in workers.values()):
        alerts.append("worker_stale")
    immediate = {"payment_events_in_exception", "refunds_in_exception", "failed_notifications"}
    for name, signal in backlog_signals.items():
        if signal["count"] and (
            name in immediate or signal["oldest_age_seconds"] >= settings.OPERATIONS_BACKLOG_SECONDS
        ):
            alerts.append(name)
    return {
        "broker_reachable": broker_ok, "worker_ages_seconds": workers, "backlogs": backlog_signals,
        "checkout_paused": settings.CHECKOUT_PAUSED, "alerts": alerts,
    }
