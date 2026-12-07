import pytest

from test_checkout import payload, placement, post, shop
from test_procurement import actor, pilot


pytestmark = pytest.mark.django_db


def test_notification_preferences_are_private(shop):
    resident = actor(shop[0]["resident"])
    response = resident.get("/api/v1/notifications/preferences/")
    assert response.status_code == 200
    assert response.json() == {"enabled": False}
    assert resident.put("/api/v1/notifications/preferences/", {"enabled": True}, format="json").json() == {"enabled": True}
    assert resident.get("/api/v1/staff/notification-deliveries/").status_code == 403


def test_durable_notifications_follow_consent_and_do_not_send_twice(shop, monkeypatch):
    from django.db import transaction
    from django.utils import timezone
    from notifications import services
    from notifications.models import Notification
    from orders.models import Order

    people, window, pack, _ = shop
    resident = actor(people["resident"])
    placed = post(resident, placement(resident, payload(window, pack))).json()
    order = Order.objects.get(pk=placed["id"])
    assert services.queue_order_update(order, "payment_confirmed") is None
    resident.put("/api/v1/notifications/preferences/", {"enabled": True}, format="json")
    with transaction.atomic():
        services.queue_order_update(order, "campaign_missed")
        transaction.set_rollback(True)
    assert not Notification.objects.exists()
    record = services.queue_order_update(order, "payment_confirmed")
    assert services.queue_order_update(order, "payment_confirmed").pk == record.pk
    assert "₹" not in record.message and "supplier" not in record.message.lower()
    sent = []
    def deliver(item):
        sent.append(item.pk)
        if len(sent) == 1:
            raise OSError("Simulated supervised delivery failure")
    monkeypatch.setattr(services, "deliver_sandbox", deliver)
    services.sweep_notifications()
    record.refresh_from_db()
    assert record.status == "pending" and record.attempts == 1
    Notification.objects.filter(pk=record.pk).update(next_attempt_at=timezone.now())
    services.sweep_notifications()
    services.sweep_notifications()
    assert sent == [record.pk, record.pk]
    record.refresh_from_db()
    assert record.status == "sent" and record.attempts == 2
    response = actor(people["procurement"]).get("/api/v1/staff/notification-deliveries/")
    assert response.json()["notifications"][0]["status"] == "sent"
