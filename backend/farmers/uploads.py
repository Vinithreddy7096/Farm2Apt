"""Checks for farmer uploads. The server decides the file type from its bytes, never from the client."""

import hashlib
import re

from django.conf import settings
from rest_framework.exceptions import ValidationError

SIGNATURES = (
    (b"\xff\xd8\xff", "image/jpeg", ".jpg"),
    (b"\x89PNG\r\n\x1a\n", "image/png", ".png"),
    (b"%PDF-", "application/pdf", ".pdf"),
)


def sniff(head):
    for magic, content_type, extension in SIGNATURES:
        if head.startswith(magic):
            return content_type, extension
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp", ".webp"
    return None


def clean_name(raw, extension):
    stem = re.sub(r"[^A-Za-z0-9._ -]+", "", (raw or "").rsplit("/", 1)[-1].rsplit("\\", 1)[-1]).strip(" .")
    stem = stem.rsplit(".", 1)[0][:100] or "upload"
    return stem + extension


def read_upload(upload, *, images_only=False):
    """Return (name, content_type, bytes, sha256) for an accepted upload or raise a field error."""
    if upload is None:
        raise ValidationError({"file": "Choose a photo or PDF to upload."})
    limit = settings.SUPPLIER_UPLOAD_MAX_BYTES
    if upload.size > limit:
        raise ValidationError({"file": f"Files must be {limit // (1024 * 1024)} MB or smaller."})
    data = upload.read(limit + 1)
    if not data or len(data) > limit:
        raise ValidationError({"file": "Upload a file that is not empty and within the size limit."})
    kind = sniff(data[:16])
    if kind is None or (images_only and not kind[0].startswith("image/")):
        allowed = "JPG, PNG or WebP photo" if images_only else "JPG, PNG or WebP photo or a PDF"
        raise ValidationError({"file": f"Upload a {allowed}."})
    content_type, extension = kind
    return clean_name(upload.name, extension), content_type, data, hashlib.sha256(data).hexdigest()
