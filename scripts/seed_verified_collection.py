"""Create one disposable local fixture for the verified collection browser rehearsal."""
import os
import sys
from pathlib import Path
from urllib.parse import urlsplit

import django

database = urlsplit(os.environ.get("DATABASE_URL", ""))
if (
    os.getenv("APP_ENV") != "development"
    or database.hostname not in {"localhost", "127.0.0.1"}
    or database.path != "/collection_browser"
    or os.getenv("VERIFIED_COLLECTION") != "1"
    or not os.getenv("SEED_PASSWORD")
):
    raise SystemExit("Use the isolated collection_browser database and local rehearsal settings.")

backend = Path(__file__).resolve().parents[1] / "backend"
sys.path[:0] = [str(backend), str(backend / "tests")]
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from accounts.models import User
from django.db import transaction
from test_checkout import shop
from test_fulfillment import _pack_and_assign, _stage, qualified_order
from test_procurement import pilot

with transaction.atomic():
    if User.objects.exists():
        raise SystemExit("The rehearsal database must be empty.")
    people, order, _ = qualified_order.__wrapped__(shop.__wrapped__(pilot.__wrapped__()))
    order.handover = "lobby"
    order.save(update_fields=["handover"])
    warehouse = _pack_and_assign(people, order, 2)
    if _stage(warehouse, order, "dispatch").status_code != 200:
        raise SystemExit("Could not dispatch the rehearsal order.")
    for user in people.values():
        user.set_password(os.environ["SEED_PASSWORD"])
        user.save(update_fields=["password"])
print(f"COLLECTION_ORDER_ID={order.pk}")
