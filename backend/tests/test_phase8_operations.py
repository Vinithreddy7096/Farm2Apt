from datetime import timedelta
from unittest.mock import patch

import pytest
from django.utils import timezone

from config.celery import notification_outbox, payment_reconciliation
from notifications.models import Notification, NotificationPreference
from notifications.services import queue_order_update
from operations.services import operations_snapshot
from payments.models import Refund, SimulatedRefundReceipt
from payments.services import enqueue_refund
from test_checkout import shop
from test_fulfillment import qualified_order
from test_procurement import actor, pilot


@pytest.mark.django_db
def test_stuck_refund_and_opted_in_notice_recover_without_duplicates(qualified_order):
    people, order, _ = qualified_order
    NotificationPreference.objects.create(user=order.resident, enabled=True)
    notice = queue_order_update(order, "payment_confirmed")
    refund = enqueue_refund(order, "phase8-local-retry", 100, "Synthetic support exercise")
    now = timezone.now()
    Refund.objects.filter(pk=refund.pk).update(created_at=now - timedelta(minutes=6))
    Notification.objects.filter(pk=notice.pk).update(next_attempt_at=now - timedelta(minutes=6))
    before = operations_snapshot(broker_ok=True)
    assert {"pending_refunds", "pending_notifications"}.issubset(before["alerts"])
    with (
        patch("payments.services._send_simulated_refund", side_effect=TimeoutError("Synthetic timeout")),
        patch("notifications.services.deliver_sandbox", side_effect=OSError("Synthetic outage")),
    ):
        payment_reconciliation()
        notification_outbox()
    refund.refresh_from_db()
    notice.refresh_from_db()
    assert (refund.status, refund.attempt_count, notice.status, notice.attempts) == ("pending", 1, "pending", 1)
    Refund.objects.filter(pk=refund.pk).update(next_retry_at=timezone.now())
    Notification.objects.filter(pk=notice.pk).update(next_attempt_at=timezone.now())
    for _ in range(2):
        payment_reconciliation()
        notification_outbox()
    after = operations_snapshot(broker_ok=True)
    assert after["backlogs"]["pending_refunds"]["count"] == 0
    assert after["backlogs"]["pending_notifications"]["count"] == 0
    assert after["worker_ages_seconds"]["payment_reconciliation"] is not None
    assert after["worker_ages_seconds"]["notification_outbox"] is not None
    refund.refresh_from_db()
    notice.refresh_from_db()
    assert (refund.status, notice.status, notice.attempts) == ("succeeded", "sent", 2)
    assert SimulatedRefundReceipt.objects.filter(refund=refund).count() == 1
    report = actor(people["finance"]).get("/api/v1/staff/reconciliation/").json()
    assert report["totals"]["outstanding_refund_paise"] == 0
    assert report["totals"]["refunded_paise"] == 100
