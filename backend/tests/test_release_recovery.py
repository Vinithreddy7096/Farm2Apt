import os
import subprocess
import sys
from statistics import median
from time import perf_counter
from urllib.parse import urlsplit, urlunsplit
from uuid import uuid4

import pytest
from django.db import connection
from django.utils import timezone

from accounts.models import ApartmentMembership, User
from inventory.models import Reservation
from inventory.services import reconcile_lot
from orders.models import OrderLine
from payments.models import SimulatedRefundReceipt
from payments.services import enqueue_refund, sweep_payments
from test_checkout import payload, placement, post, shop
from test_fulfillment import qualified_order
from test_procurement import actor, pilot, run_concurrently


@pytest.mark.django_db(transaction=True)
def test_interrupted_refund_worker_recovers_before_and_after_provider_commit(qualified_order):
    _, order, _ = qualified_order
    refund = enqueue_refund(order, "synthetic-worker-restart", 100, "Synthetic restart exercise")
    url = urlsplit(os.environ["DATABASE_URL"])
    database_url = urlunsplit(url._replace(path="/" + connection.settings_dict["NAME"]))
    worker = """
import os, sys
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
import django
django.setup()
from django.db import transaction
from payments.models import Refund
from payments.services import _send_simulated_refund
refund = Refund.objects.get(pk=sys.argv[1])
if sys.argv[2] == "before":
    with transaction.atomic():
        _send_simulated_refund(refund)
        os._exit(73)
_send_simulated_refund(refund)
os._exit(73)
"""
    for phase, receipt_count in (("before", 0), ("after", 1)):
        child = subprocess.run(
            [sys.executable, "-c", worker, str(refund.pk), phase],
            env={**os.environ, "DATABASE_URL": database_url}, timeout=15, check=False,
        )
        assert child.returncode == 73
        assert SimulatedRefundReceipt.objects.filter(refund=refund).count() == receipt_count
        refund.refresh_from_db()
        assert refund.status == "pending"

    for _ in range(2):
        sweep_payments()
    refund.refresh_from_db()
    assert refund.status == "succeeded"
    assert SimulatedRefundReceipt.objects.filter(refund=refund).count() == 1


@pytest.mark.django_db(transaction=True)
def test_approved_checkout_contention_profile(shop, settings):
    assert settings.LOCAL and connection.settings_dict["NAME"].startswith("test_")
    _, window, pack, lot_id = shop
    users = [User.objects.create_user(f"phase7-load-{index}") for index in range(12)]
    ApartmentMembership.objects.bulk_create([
        ApartmentMembership(user=user, apartment=window.apartment) for user in users
    ])
    operations = []
    for user in users:
        submitted = placement(actor(user), payload(window, pack))

        def submit(resident=user, body=submitted):
            client = actor(resident)
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()")
                sessions = cursor.fetchone()[0]
            before = perf_counter()
            result = post(client, body)
            return result.status_code, result.json(), perf_counter() - before, sessions

        operations.append(submit)
    before = perf_counter()
    results = run_concurrently(*operations)
    elapsed = perf_counter() - before
    statuses = sorted(status for status, _, _, _ in results)
    assert statuses == [201, 201] + [409] * 10
    assert all(body["code"] == "stock_unavailable" for status, body, _, _ in results if status == 409)
    winning_orders = [body["id"] for status, body, _, _ in results if status == 201]
    winning_reservations = set(OrderLine.objects.filter(
        order_id__in=winning_orders,
    ).values_list("reservation_id", flat=True))
    assert len(winning_reservations) == 2
    assert winning_reservations == set(Reservation.objects.filter(
        lot_id=lot_id, state=Reservation.State.ACTIVE,
    ).values_list("pk", flat=True))
    assert reconcile_lot(lot_id)["reserved"] == 4
    durations = sorted(round(seconds * 1000, 1) for _, _, seconds, _ in results)
    print({"attempts": len(results), "accepted": 2, "contention_conflicts": 10,
           "elapsed_seconds": round(elapsed, 3), "p50_ms": round(median(durations), 1),
           "max_ms": durations[-1], "max_sampled_db_sessions": max(sessions for _, _, _, sessions in results),
           "attempts_per_second": round(len(results) / elapsed, 1)})
