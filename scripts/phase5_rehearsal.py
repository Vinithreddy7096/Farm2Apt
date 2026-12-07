"""Phase 5 rehearsal with sandbox payments and notification delivery.

Runs the policy scenarios through the public API of a running environment:

1. A resident cancels before the campaign cutoff.
2. A self-service cancellation at the cutoff is refused.
3. Procurement cancels a qualified campaign before dispatch.
4. A short shipment is refunded, the handoff fails, the remaining balance is refunded, and warehouse
   records the return quality decision.

The resident opts in to notifications first, and the rehearsal waits for the sandbox outbox to deliver
each expected notice. The environment needs sandbox payments, the Celery worker, and synthetic accounts:
procurement, warehouse, a driver, and a resident with an active membership in an approved apartment that
has two future delivery windows and a published pack with at least three packs available.

Environment variables:
  REHEARSAL_BASE_URL   Site origin, for example https://farm2apt.vercel.app or http://127.0.0.1:5177
  REHEARSAL_PASSWORD   Password shared by the synthetic accounts
  REHEARSAL_PROCUREMENT, REHEARSAL_WAREHOUSE, REHEARSAL_DRIVER, REHEARSAL_RESIDENT
                       Usernames. Default to the local seed names.
  REHEARSAL_CUTOFF_SECONDS  Seconds until the rehearsal cutoff. Defaults to 150.

Usage: python scripts/phase5_rehearsal.py [evidence.json]
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import UTC, datetime, timedelta
from http.cookiejar import CookieJar
from uuid import uuid4

ORIGIN = os.environ["REHEARSAL_BASE_URL"].rstrip("/")
BASE = ORIGIN + "/api/v1/"
PASSWORD = os.environ["REHEARSAL_PASSWORD"]
CUTOFF_SECONDS = int(os.getenv("REHEARSAL_CUTOFF_SECONDS", "150"))
EVIDENCE = {"origin": ORIGIN, "started_at": datetime.now(UTC).isoformat(), "steps": [], "checks": []}


class RehearsalFailure(Exception):
    pass


def record(step, **data):
    EVIDENCE["steps"].append({"step": step, **data})
    print(step, json.dumps(data, default=str), flush=True)


def check(name, passed, **data):
    EVIDENCE["checks"].append({"check": name, "passed": bool(passed), **data})
    print(("PASS " if passed else "FAIL ") + name, json.dumps(data, default=str) if data else "", flush=True)
    if not passed:
        raise RehearsalFailure(name)


class Client:
    def __init__(self, username):
        self.username = username
        self.jar = CookieJar()
        self.http = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.call("GET", "auth/csrf/")
        status, body = self.call("POST", "auth/login/", {"username": username, "password": PASSWORD})
        if status != 204:
            raise RehearsalFailure(f"Sign-in failed for {username}: {status} {body}")

    def token(self):
        return next((cookie.value for cookie in self.jar if cookie.name == "csrftoken"), "")

    def call(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(BASE + path, data=data, method=method, headers={
            "Content-Type": "application/json", "X-CSRFToken": self.token(), "Referer": ORIGIN + "/",
        })
        for attempt in range(3):
            try:
                with self.http.open(request, timeout=60) as response:
                    raw = response.read()
                    return response.status, json.loads(raw) if raw else None
            except urllib.error.HTTPError as error:
                raw = error.read()
                try:
                    return error.code, json.loads(raw)
                except ValueError:
                    return error.code, raw[:200].decode(errors="replace")
            except (urllib.error.URLError, TimeoutError):
                # Hosted services can cold-start. Only idempotent reads are retried.
                if method != "GET" or attempt == 2:
                    raise
                time.sleep(5)

    def get(self, path):
        return self.call("GET", path)

    def post(self, path, body=None):
        return self.call("POST", path, body or {})


def expect(result, status, label):
    code, body = result
    if code != status:
        raise RehearsalFailure(f"{label}: expected {status}, got {code} {body}")
    return body


def poll(read, ready, label, seconds=120):
    deadline = time.monotonic() + seconds
    while True:
        value = read()
        if ready(value):
            return value
        if time.monotonic() > deadline:
            raise RehearsalFailure(f"Timed out waiting for {label}: {value}")
        time.sleep(2)


def choose_scope(staff, resident):
    communities = expect(resident.get("communities/"), 200, "resident communities")["communities"]
    member_of = {community["id"] for community in communities}
    windows = expect(staff.get("staff/campaigns/windows/"), 200, "campaign windows")["windows"]
    busy = {c["window_id"] for c in expect(staff.get("staff/campaigns/"), 200, "campaigns")["campaigns"]
            if c["state"] in ("open", "qualified")}
    cutoff = datetime.now(UTC) + timedelta(seconds=CUTOFF_SECONDS)
    usable = [w for w in windows if w["apartment_id"] in member_of and w["id"] not in busy
              and datetime.fromisoformat(w["starts_at"].replace("Z", "+00:00")) > cutoff + timedelta(minutes=5)]
    if len(usable) < 2:
        raise RehearsalFailure("The resident needs two future delivery windows without an open or qualified campaign.")
    packs = expect(resident.get("catalog/"), 200, "catalog")["packs"]
    pack = next((p for p in packs if p["available_packs"] >= 3), None)
    if pack is None:
        raise RehearsalFailure("Publish a pack with at least three packs available.")
    return usable[0], usable[1], pack


def open_campaign(staff, window, cutoff):
    created = expect(staff.post("staff/campaigns/", {
        "apartment_id": window["apartment_id"], "window_id": window["id"], "minimum_orders": 1,
        "capacity_orders": 5, "cutoff_at": cutoff.isoformat(),
    }), 201, "create campaign")
    return expect(staff.post(f"staff/campaigns/{created['id']}/open/"), 200, "open campaign")


def place_and_pay(resident, window, campaign, pack, quantity):
    body = {"apartment_id": window["apartment_id"], "window_id": window["id"], "campaign_id": campaign["id"],
            "items": [{"pack_id": pack["id"], "quantity": quantity}]}
    quote = expect(resident.post("checkout/quote/", body), 200, "quote")
    order = expect(resident.post("checkout/", {**body, "quote_version": quote["quote_version"],
                                               "request_key": str(uuid4())}), 201, "checkout")
    code, _ = resident.post(f"orders/{order['id']}/payment/")
    if code not in (200, 201):
        raise RehearsalFailure(f"Starting payment failed with {code}")
    paid = expect(resident.post(f"orders/{order['id']}/payment/simulate/", {"scenario": "capture"}), 200, "sandbox capture")
    check(f"order {order['id']} sandbox payment captured", paid["payment"]["status"] == "captured")
    return order


def refunds(resident, order_id):
    return expect(resident.get(f"orders/{order_id}/payment/"), 200, "payment status")["refunds"]


def campaign_state(staff, campaign_id):
    campaigns = expect(staff.get("staff/campaigns/"), 200, "campaigns")["campaigns"]
    return next(c["state"] for c in campaigns if c["id"] == campaign_id)


def main():
    staff = Client(os.getenv("REHEARSAL_PROCUREMENT", "procurement"))
    warehouse = Client(os.getenv("REHEARSAL_WAREHOUSE", "warehouse"))
    driver = Client(os.getenv("REHEARSAL_DRIVER", "driver"))
    resident = Client(os.getenv("REHEARSAL_RESIDENT", "resident"))

    opted_in = expect(resident.call("PUT", "notifications/preferences/", {"enabled": True}), 200, "opt in")
    check("test resident opted in to notifications", opted_in["enabled"] is True)

    window_a, window_b, pack = choose_scope(staff, resident)
    cutoff = datetime.now(UTC).replace(microsecond=0) + timedelta(seconds=CUTOFF_SECONDS)
    campaign_a = open_campaign(staff, window_a, cutoff)
    campaign_b = open_campaign(staff, window_b, cutoff)
    record("campaigns opened", a=campaign_a["id"], b=campaign_b["id"], cutoff=campaign_a["cutoff_at"], pack=pack["id"])
    a1 = place_and_pay(resident, window_a, campaign_a, pack, 1)
    a2 = place_and_pay(resident, window_a, campaign_a, pack, 1)
    b1 = place_and_pay(resident, window_b, campaign_b, pack, 2)
    record("orders placed and paid", a1=a1["id"], a2=a2["id"], b1=b1["id"])

    # 1. Before-cutoff cancellation.
    before = expect(resident.get(f"orders/{a1['id']}/"), 200, "order")
    check("cancellation offered before cutoff", before["cancellation"]["self_service_available"])
    cancelled = expect(resident.post(f"orders/{a1['id']}/cancel/", {"reason": "Rehearsal: travelling"}), 200, "self cancel")
    replay = expect(resident.post(f"orders/{a1['id']}/cancel/", {"reason": "Rehearsal: travelling"}), 200, "self cancel replay")
    check("resident cancelled before cutoff", cancelled["status"] == "cancelled"
          and cancelled["cancellation"]["cancelled_by"] == "resident")
    check("cancellation replay returns the same result", replay == cancelled)
    a1_refunds = poll(lambda: refunds(resident, a1["id"]), lambda r: r and r[0]["status"] == "succeeded", "a1 refund")
    check("before-cutoff cancellation refunded once", [r["amount_paise"] for r in a1_refunds] == [a1["total_paise"]])

    # 2. Self-service at cutoff is refused, even before the sweep decides.
    while datetime.now(UTC) < cutoff:
        time.sleep(0.5)
    code, denied = resident.post(f"orders/{a2['id']}/cancel/", {"reason": "Rehearsal: too late"})
    check("self-service cancellation refused at cutoff", code == 409 and denied.get("code") == "cancellation_closed",
          status=code)
    after = expect(resident.get(f"orders/{a2['id']}/"), 200, "order")
    check("refused order stays active", after["status"] == "staged" and not after["cancellation"]["self_service_available"])

    for campaign in (campaign_a, campaign_b):
        state = poll(lambda c=campaign: campaign_state(staff, c["id"]), lambda s: s != "open", "cutoff sweep", 180)
        check(f"campaign {campaign['id']} qualified by the cutoff sweep", state == "qualified")

    # 3. Qualified campaign cancelled before dispatch.
    result = expect(staff.post(f"staff/campaigns/{campaign_a['id']}/cancel/", {"reason": "Rehearsal: supplier crop failure"}),
                    200, "cancel qualified campaign")
    duplicate = expect(staff.post(f"staff/campaigns/{campaign_a['id']}/cancel/", {"reason": "Rehearsal: supplier crop failure"}),
                       200, "duplicate campaign cancel")
    check("qualified campaign cancelled", result["state"] == duplicate["state"] == "cancelled")
    a2_final = expect(resident.get(f"orders/{a2['id']}/"), 200, "order")
    check("campaign cancellation keeps qualification and labels the order",
          a2_final["status"] == "cancelled" and a2_final["qualified_at"] and a2_final["cancellation"]["cancelled_by"] == "campaign")
    a2_refunds = poll(lambda: refunds(resident, a2["id"]), lambda r: r and r[0]["status"] == "succeeded", "a2 refund")
    check("campaign cancellation refunded once", [r["amount_paise"] for r in a2_refunds] == [a2["total_paise"]])

    # 4. Short shipment, failed handoff, and return decision.
    queue = expect(warehouse.get("staff/fulfillment/"), 200, "fulfillment queue")
    entry = next(o for o in queue["orders"] if o["order_id"] == b1["id"])
    line_id = entry["items"][0]["id"]
    driver_id = next(d["id"] for d in queue["drivers"] if d["username"] == driver.username)
    for action, body in (("pick", {"items": [{"order_line_id": line_id, "quantity": 2}]}),
                         ("pack", {"items": [{"order_line_id": line_id, "quantity": 1}]}),
                         ("assign", {"driver_id": driver_id}), ("dispatch", {})):
        entry = expect(warehouse.post(f"staff/fulfillment/{b1['id']}/{action}/", body), 200, action)
    short = poll(lambda: refunds(resident, b1["id"]), lambda r: r and r[0]["status"] == "succeeded", "short refund")
    check("short-shipment refund settled before handoff", len(short) == 1 and short[0]["amount_paise"] == entry["refund_paise"] > 0)
    for _ in range(2):
        stop = expect(driver.post(f"driver/stops/{b1['id']}/handoff/", {"outcome": "failed", "proof": "Rehearsal: desk closed"}),
                      200, "failed handoff")
    check("driver recorded failed handoff", stop["state"] == "failed")
    settled = poll(lambda: refunds(resident, b1["id"]), lambda r: len(r) == 2 and all(x["status"] == "succeeded" for x in r),
                   "remaining refund")
    check("failed handoff refunded only the remaining balance",
          sum(r["amount_paise"] for r in settled) == b1["total_paise"], refunds=[r["amount_paise"] for r in settled])
    entry = next(o for o in expect(warehouse.get("staff/fulfillment/"), 200, "queue")["orders"] if o["order_id"] == b1["id"])
    check("returned stock awaits a quality decision", entry["items"][0]["return"]["state"] == "awaiting")
    decision = {"order_line_id": line_id, "returned_quantity": 1, "restock_quantity": 1, "reason": "Rehearsal: sealed and chilled"}
    entry = expect(warehouse.post(f"staff/fulfillment/{b1['id']}/returns/", decision), 200, "return decision")
    expect(warehouse.post(f"staff/fulfillment/{b1['id']}/returns/", decision), 200, "return decision replay")
    check("warehouse restocked the accepted return", entry["items"][0]["return"]["state"] == "restocked")

    # Notification delivery for the opted-in resident.
    expected = {
        (a1["id"], "payment_confirmed"), (a2["id"], "payment_confirmed"), (b1["id"], "payment_confirmed"),
        (a2["id"], "campaign_qualified"), (a2["id"], "campaign_cancelled"),
        (b1["id"], "campaign_qualified"), (b1["id"], "handoff_failed"),
    }

    def delivered():
        rows = expect(staff.get("staff/notification-deliveries/"), 200, "deliveries")["notifications"]
        return {(row["order_id"], row["event"]): row["status"] for row in rows if (row["order_id"], row["event"]) in expected}

    statuses = poll(delivered, lambda s: len(s) == len(expected) and set(s.values()) == {"sent"}, "notification delivery", 120)
    check("every expected notice delivered to the opted-in resident", True,
          notices=sorted(f"{order}:{event}" for order, event in statuses))
    record("rehearsal records", campaigns=[campaign_a["id"], campaign_b["id"]], orders=[a1["id"], a2["id"], b1["id"]])


if __name__ == "__main__":
    outcome = 0
    try:
        main()
        EVIDENCE["result"] = "passed"
    except Exception as error:  # Record every failure in the evidence file.
        EVIDENCE["result"] = f"failed: {error}"
        print("REHEARSAL FAILED:", error, flush=True)
        outcome = 1
    EVIDENCE["finished_at"] = datetime.now(UTC).isoformat()
    if len(sys.argv) > 1:
        with open(sys.argv[1], "w", encoding="utf-8") as handle:
            json.dump(EVIDENCE, handle, indent=2, default=str)
    sys.exit(outcome)
