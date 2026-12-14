import hashlib
import hmac
import json
import re
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import uuid4

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.response import Response

from orders.models import Order

from .models import CollectionAttemptBudget, CollectionCredential, CollectionReceipt, Fulfillment


@dataclass(frozen=True)
class CollectionError:
    code: str
    detail: str
    status: int = 409
    retry_at: datetime | None = None

    def response(self):
        data = {"code": self.code, "detail": self.detail}
        if self.retry_at:
            data["retry_at"] = self.retry_at.isoformat()
        return Response(data, status=self.status)


def _digest(*parts):
    return hmac.new(
        settings.COLLECTION_SECRET.encode(), json.dumps(parts, separators=(",", ":")).encode(), hashlib.sha256,
    ).hexdigest()


@transaction.atomic
def issue_collection_credential(order_id, actor):
    from .services import _qualified_order

    get_object_or_404(Order, pk=order_id, resident=actor)
    if not settings.VERIFIED_COLLECTION or not settings.COLLECTION_SECRET:
        return CollectionError("collection_unavailable", "Verified collection is unavailable.", 503)
    order = _qualified_order(order_id)
    if order.resident_id != actor.pk:
        return CollectionError("collection_unavailable", "Order not found.", 404)
    fulfillment = Fulfillment.objects.filter(order=order, state=Fulfillment.State.DISPATCHED).first()
    now = timezone.now()
    expires = min(now + timedelta(minutes=30), order.ends_at + timedelta(hours=2))
    if not fulfillment or expires <= now:
        return CollectionError("collection_unavailable", "This order is outside the collection window.")
    recent = fulfillment.credentials.filter(issued_at__gt=now - timedelta(hours=1)).order_by("issued_at")
    if recent.count() >= 3:
        retry = recent.first().issued_at + timedelta(hours=1)
        return CollectionError("issue_limit", "Code limit reached. Try again later or contact support.", 429, retry)
    version = uuid4()
    # Codes from the current collection window may still be displayed by residents.
    prior = list(fulfillment.credentials.filter(expires_at__gt=now).values_list("version", "pin_digest"))
    while True:
        pin = f"{secrets.randbelow(1_000_000):06d}"
        if not any(secrets.compare_digest(digest, _digest("pin", order.pk, previous.hex, pin))
                   for previous, digest in prior):
            break
    token = secrets.token_urlsafe(32)
    fulfillment.credentials.filter(retired_at__isnull=True).update(retired_at=now)
    CollectionCredential.objects.create(
        fulfillment=fulfillment, version=version, issued_at=now, expires_at=expires,
        pin_digest=_digest("pin", order.pk, version.hex, pin),
        qr_digest=_digest("qr", order.pk, version.hex, token),
    )
    return {"pin": pin, "qr_token": token, "expires_at": expires.isoformat()}


def _actor_allowed(actor, now):
    # The user row serializes initial creation and updates across different order locks.
    get_user_model().objects.select_for_update().only("pk").get(pk=actor.pk)
    budget, _ = CollectionAttemptBudget.objects.get_or_create(actor=actor, defaults={"starts_at": now})
    if now >= budget.starts_at + timedelta(minutes=15):
        budget.starts_at = now
        budget.attempts = 0
    if budget.attempts >= 30:
        return False
    budget.attempts += 1
    budget.save(update_fields=["starts_at", "attempts"])
    return True


def verify(fulfillment, actor, method, credential, request_key):
    """Called with the order lock held. Return failures so attempt updates commit."""
    if not settings.COLLECTION_SECRET:
        return CollectionError("collection_unavailable", "Verified collection is unavailable.", 503)
    if not method or not credential or not request_key:
        return CollectionError("credential_required", "Enter a collection PIN or scan the QR code.")
    fingerprint = _digest("receipt", fulfillment.pk, method, credential)
    if fulfillment.state != Fulfillment.State.DISPATCHED:
        receipt = CollectionReceipt.objects.filter(fulfillment=fulfillment, actor=actor, request_key=request_key).first()
        if receipt and secrets.compare_digest(receipt.fingerprint, fingerprint):
            return fulfillment
        return CollectionError("handoff_conflict", "This stop already has a recorded handoff.")
    now = timezone.now()
    if fulfillment.verification_locked_until and fulfillment.verification_locked_until > now:
        return CollectionError("verification_locked", "Too many wrong codes. Try again later.", 429,
                               fulfillment.verification_locked_until)
    if not _actor_allowed(actor, now):
        return CollectionError("actor_throttled", "Too many verification attempts. Try again later.", 429)
    code = fulfillment.credentials.filter(retired_at__isnull=True).first()
    if not code or code.expires_at <= now:
        return CollectionError("credential_expired", "Ask the resident for a new collection code.")
    pattern = r"[0-9]{6}" if method == "pin" else r"[A-Za-z0-9_-]{43}"
    expected = code.pin_digest if method == "pin" else code.qr_digest
    if not re.fullmatch(pattern, credential) or not secrets.compare_digest(
        expected, _digest(method, fulfillment.pk, code.version.hex, credential),
    ):
        if fulfillment.verification_locked_until:
            fulfillment.verification_locked_until = None
            fulfillment.verification_failures = 0
        fulfillment.verification_failures += 1
        if fulfillment.verification_failures >= 5:
            fulfillment.verification_locked_until = now + timedelta(minutes=15)
        fulfillment.save(update_fields=["verification_failures", "verification_locked_until"])
        if fulfillment.verification_locked_until:
            return CollectionError("verification_locked", "Too many wrong codes. Try again later.", 429,
                                   fulfillment.verification_locked_until)
        return CollectionError("invalid_credential", "That collection code did not match.")
    code.retired_at = now
    code.save(update_fields=["retired_at"])
    CollectionReceipt.objects.create(
        fulfillment=fulfillment, actor=actor, request_key=request_key, fingerprint=fingerprint,
    )
    return None
