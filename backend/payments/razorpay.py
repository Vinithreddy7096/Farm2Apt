"""A small Razorpay client: Orders, payments, refunds, and signature checks.

Uses HTTP Basic auth with the key id and secret. Amounts are integer paise in INR.
Docs: razorpay.com/docs/api (orders, payments, refunds) and razorpay.com/docs/webhooks.
"""
import base64
import hashlib
import hmac
import json
import urllib.error
import urllib.request

from django.conf import settings

API = "https://api.razorpay.com/v1/"
TIMEOUT_SECONDS = 10


class GatewayError(Exception):
    """Razorpay could not be reached or refused the request."""


def enabled():
    return bool(getattr(settings, "RAZORPAY_ENABLED", False))


def _request(method, path, body=None, headers=None):
    credentials = base64.b64encode(f"{settings.RAZORPAY_KEY_ID}:{settings.RAZORPAY_KEY_SECRET}".encode()).decode()
    request = urllib.request.Request(
        API + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": "Basic " + credentials, "Content-Type": "application/json", **(headers or {})},
    )
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            return json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as error:
        try:
            detail = json.loads(error.read() or b"{}").get("error", {}).get("description", "")
        except ValueError:
            detail = ""
        raise GatewayError(f"Razorpay returned {error.code}{': ' + detail if detail else ''}") from None
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        raise GatewayError(f"Razorpay could not be reached ({type(error).__name__}).") from None


def create_order(amount_paise, receipt, notes):
    return _request("POST", "orders", {"amount": amount_paise, "currency": "INR", "receipt": receipt, "notes": notes})


def order_payments(order_id):
    return _request("GET", f"orders/{order_id}/payments").get("items", [])


def fetch_payment(payment_id):
    return _request("GET", f"payments/{payment_id}")


def payment_refunds(payment_id):
    return _request("GET", f"payments/{payment_id}/refunds").get("items", [])


def create_refund(payment_id, amount_paise, receipt, notes):
    # The idempotency header makes a retried request return the same refund instead of a second one.
    return _request(
        "POST", f"payments/{payment_id}/refund",
        {"amount": amount_paise, "receipt": receipt, "notes": notes},
        headers={"X-Refund-Idempotency": receipt},
    )


def _signature(secret, message):
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def valid_checkout_signature(order_id, payment_id, signature):
    """Checkout signs "order_id|payment_id" with the key secret. The order id must be our own record's."""
    if not (order_id and payment_id and signature and signature.isascii()):
        return False
    expected = _signature(settings.RAZORPAY_KEY_SECRET, f"{order_id}|{payment_id}".encode())
    return hmac.compare_digest(expected, signature)


def valid_webhook_signature(body, signature):
    """Webhooks sign the raw request body with the webhook secret."""
    if not (settings.RAZORPAY_WEBHOOK_SECRET and signature and signature.isascii()):
        return False
    return hmac.compare_digest(_signature(settings.RAZORPAY_WEBHOOK_SECRET, body), signature)
