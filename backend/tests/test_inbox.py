import pytest

from accounts.models import ApartmentMembership
from test_checkout import payload, placement, post, shop
from test_fulfillment import _pack_and_assign, qualified_order
from test_logistics import driver_user, issued, on_van
from test_payments import campaign_order, payment_url, staged_order
from test_procurement import actor, pilot


pytestmark = pytest.mark.django_db
INBOX = "/api/v1/notifications/inbox/"


def test_inbox_is_private_scoped_and_snapshot_bounded(shop, settings):
    from notifications.inbox_service import publish_notice

    settings.IN_APP_NOTIFICATIONS = True
    people, window, pack, _ = shop
    resident = people["resident"]
    client = actor(resident)
    order_id = post(client, placement(client, payload(window, pack))).json()["id"]
    from orders.models import Order
    order = Order.objects.get(pk=order_id)
    publish_notice("campaign_qualified", order)
    publish_notice("campaign_qualified", order)
    page = client.get(INBOX).json()
    assert len(page["items"]) == page["unread_count"] == 1
    original = page["snapshot_id"]
    publish_notice("order_dispatched", order)
    assert client.post(INBOX + "read-all/", {"through_id": original, "filter": "all"}, format="json").json()["unread_count"] == 1
    assert actor(people["procurement"]).post(f"{INBOX}{original}/read/").status_code == 404
    ApartmentMembership.objects.filter(user=resident, apartment=order.apartment).update(active=False)
    assert client.get(INBOX + "summary/").json()["unread_count"] == 0
    assert client.post(f"{INBOX}{original}/read/").status_code == 404


def test_inbox_flag_and_preference(pilot, settings):
    people, _ = pilot
    client = actor(people["resident"])
    settings.IN_APP_NOTIFICATIONS = False
    assert client.get(INBOX + "summary/").status_code == 404
    settings.IN_APP_NOTIFICATIONS = True
    path = INBOX + "preferences/"
    assert client.get(path).json() == {"routine_enabled": True}
    assert client.put(path, {"routine_enabled": "false"}, format="json").status_code == 400
    assert client.put(path, {"routine_enabled": False}, format="json").json() == {"routine_enabled": False}
    assert client.get(path).json() == {"routine_enabled": False}


def test_dispatch_replay_publishes_only_driver_if_resident_opts_out(settings, qualified_order):
    from fulfillment.services import dispatch_order
    from notifications.models import InboxNotice, InboxPreference

    settings.IN_APP_NOTIFICATIONS = True
    people, order, _ = qualified_order
    InboxPreference.objects.create(user=people["resident"], routine_enabled=False)
    _pack_and_assign(people, order, 2)
    dispatch_order(order.pk, people["warehouse"])
    dispatch_order(order.pk, people["warehouse"])
    assert list(InboxNotice.objects.filter(target_kind="resident_order").values_list("event", "workspace", "recipient_id")) == [
        ("delivery_dispatched", "driver", people["driver-assigned"].pk),
    ]


def test_simulated_payment_replay_and_private_copy(campaign_order, settings):
    from notifications.models import InboxNotice

    settings.IN_APP_NOTIFICATIONS = True
    _, client, order = campaign_order
    url = payment_url(order)
    attempt = client.post(url, {}, format="json").json()["payment"]["id"]
    for _ in range(2):
        assert client.post(url + "simulate/", {"scenario": "capture"}, format="json").status_code == 200
    notice = InboxNotice.objects.get(event="payment_confirmed", target_id=order.pk)
    assert notice.title == "Simulated payment confirmed"
    listing = client.get(INBOX)
    assert "no-store" in listing["Cache-Control"]
    assert attempt not in listing.content.decode()
    assert "occurrence_key" not in listing.json()["items"][0]


def test_verified_collection_and_incident_recipients(on_van, settings):
    from uuid import uuid4
    from fulfillment.services import confirm_drop_off
    from logistics.services import report_incident
    from notifications.models import InboxNotice

    settings.IN_APP_NOTIFICATIONS = True
    people, order = on_van
    for _ in range(2):
        confirm_drop_off(order.pk, people["driver-assigned"])
    assert set(InboxNotice.objects.filter(event="collection_ready").values_list("recipient_id", "workspace")) == {
        (people["resident"].pk, "resident"), (people["coordinator"].pk, "coordinator"),
    }
    key = uuid4()
    for _ in range(2):
        report_incident(people["driver-assigned"], key, "delay", "Private driver description", delay_minutes=12)
    notice = InboxNotice.objects.get(event="delivery_incident")
    assert notice.recipient_id == people["procurement"].pk
    assert "Private driver description" not in notice.message


def test_pickup_reassignment_hides_old_driver_and_hub_notifies_warehouse(issued, settings):
    from logistics.services import arrive_at_farm, assign_pickup, drop_at_hub, record_pickup
    from notifications.models import InboxNotice

    settings.IN_APP_NOTIFICATIONS = True
    people, order = issued
    first = people["driver"]
    second = driver_user("replacement")
    buyer = people["procurement"]
    assign_pickup(buyer, order.pk, first.pk)
    assign_pickup(buyer, order.pk, second.pk)
    assert actor(first).get(INBOX + "summary/").json()["unread_count"] == 0
    assign_pickup(buyer, order.pk, first.pk)
    assert actor(first).get(INBOX + "summary/").json()["unread_count"] == 2
    assert InboxNotice.objects.filter(event="pickup_assigned", recipient=people["farmer"]).count() == 3
    order.supplier_response = "accepted"
    order.save(update_fields=["supplier_response"])
    arrive_at_farm(first, order.pk)
    from decimal import Decimal
    record_pickup(first, order.pk, 1, Decimal("9.6"))
    drop_at_hub(first, order.pk)
    drop_at_hub(first, order.pk)
    assert InboxNotice.objects.get(event="hub_dropoff").recipient_id == people["warehouse"].pk


def test_notice_rollback_and_keyset_pagination(shop, settings):
    from django.db import transaction
    from notifications.inbox_service import publish_notice
    from orders.models import Order

    settings.IN_APP_NOTIFICATIONS = True
    people, window, pack, _ = shop
    client = actor(people["resident"])
    order = Order.objects.get(pk=post(client, placement(client, payload(window, pack))).json()["id"])
    with pytest.raises(RuntimeError), transaction.atomic():
        publish_notice("payment_confirmed", order, occurrence="rollback")
        raise RuntimeError
    assert client.get(INBOX + "summary/").json() == {"unread_count": 0}
    for n in range(26):
        publish_notice("refund_confirmed", order, occurrence=f"fixture:{n}")
    older = client.get(INBOX).json()
    assert len(older["items"]) == 25
    after = client.get(INBOX, {"before_id": older["next_before_id"]}).json()
    assert len(after["items"]) == 1
    assert after["items"][0]["id"] < older["items"][-1]["id"]


def test_settlement_notices_use_committed_state_without_payout_details(issued, settings):
    from notifications.models import InboxNotice
    from settlements.models import Settlement
    from settlements.services import approve, record_payout

    settings.IN_APP_NOTIFICATIONS = True
    people, order = issued
    settlement = Settlement.objects.create(order=order)
    for _ in range(2):
        approve(settlement.pk, people["finance"])
    assert InboxNotice.objects.get(event="settlement_approved").recipient_id == people["finance"].pk
    for _ in range(2):
        record_payout(settlement.pk, people["finance"], "private-reference", "private evidence")
    notice = InboxNotice.objects.get(event="payout_recorded")
    assert notice.recipient_id == people["farmer"].pk
    assert "private" not in notice.message


def test_join_request_notifies_operator_once_without_contact_information(shop, settings):
    from django.contrib.auth.models import Group
    from accounts.models import Apartment, User
    from notifications.models import InboxNotice

    settings.IN_APP_NOTIFICATIONS = True
    people, _, _, _ = shop
    operator = User.objects.create_user("operator", is_staff=True)
    operator.groups.add(Group.objects.create(name="apartment_operator"))
    apartment = Apartment.objects.create(name="Another apartment", pilot_approved=True)
    resident = actor(people["resident"])
    body = {"apartment_id": apartment.pk, "tower": "A", "flat_number": "101",
            "resident_name": "Private name", "mobile_number": "9876543210"}
    assert resident.post("/api/v1/communities/join-requests/", body, format="json").status_code == 201
    assert resident.post("/api/v1/communities/join-requests/", body, format="json").status_code == 200
    notice = InboxNotice.objects.get(event="join_request_received")
    assert notice.recipient_id == operator.pk
    assert "Private name" not in notice.message and "9876543210" not in notice.message


@pytest.mark.django_db(transaction=True)
def test_concurrent_incident_retry_commits_one_notice(issued, settings):
    from uuid import uuid4
    from logistics.services import report_incident
    from notifications.models import InboxNotice
    from test_procurement import run_concurrently

    settings.IN_APP_NOTIFICATIONS = True
    people, _ = issued
    key = uuid4()

    def submit():
        incident, created = report_incident(people["driver"], key, "delay", "Test delay", delay_minutes=5)
        return incident.pk, created

    first, second = run_concurrently(submit, submit)
    assert first[0] == second[0]
    assert sorted((first[1], second[1])) == [False, True]
    assert InboxNotice.objects.filter(event="delivery_incident", target_id=first[0]).count() == 1
