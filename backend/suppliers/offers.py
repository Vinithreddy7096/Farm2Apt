import hashlib
import json

from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from .access import IsProcurement, own_profile, require_approved
from .models import SupplyOffer
from .serializers import OfferFields, OfferFilters, OfferReview, OfferSerializer, OfferSubmission, StaffOfferSerializer


@never_cache
@api_view(["GET", "POST"])
def supplier_offers(request):
    if request.method == "GET":
        supplier = own_profile(request.user)
        return Response(OfferSerializer(supplier.offers.all(), many=True).data)
    return submit_offer(request)


@transaction.atomic
def submit_offer(request):
    supplier = own_profile(request.user, lock=True)
    require_approved(supplier)
    submission = OfferSubmission(data=request.data)
    submission.is_valid(raise_exception=True)
    fields = dict(submission.validated_data)
    key = fields.pop("submission_key")
    canonical = json.dumps(fields, cls=DjangoJSONEncoder, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(canonical.encode()).hexdigest()
    existing = supplier.offers.filter(submission_key=key).first()
    if existing is not None:
        if existing.submission_digest != digest:
            return Response({"detail": "This submission key already belongs to a different offer."}, status=409)
        return Response(OfferSerializer(existing).data)
    offer = submission.save(supplier=supplier, submission_digest=digest)
    return Response(OfferSerializer(offer).data, status=201)


@never_cache
@api_view(["GET", "PATCH"])
def supplier_offer(request, pk):
    if request.method == "GET":
        supplier = own_profile(request.user)
        return Response(OfferSerializer(get_object_or_404(supplier.offers, pk=pk)).data)
    return amend_offer(request, pk)


@transaction.atomic
def amend_offer(request, pk):
    supplier = own_profile(request.user, lock=True)
    require_approved(supplier)
    offer = get_object_or_404(supplier.offers.select_for_update(), pk=pk)
    if offer.state != SupplyOffer.State.SUBMITTED:
        return Response({"detail": "Only submitted offers can be amended."}, status=409)
    amendment = OfferFields(offer, data=request.data, partial=True)
    amendment.is_valid(raise_exception=True)
    amendment.save()
    return Response(OfferSerializer(offer).data)


@never_cache
@api_view(["GET"])
@permission_classes([IsProcurement])
def staff_offers(request):
    filters = OfferFilters(data=request.query_params)
    filters.is_valid(raise_exception=True)
    offers = SupplyOffer.objects.filter(supplier__active=True, **filters.validated_data)
    return Response(StaffOfferSerializer(offers.select_related("supplier__user"), many=True).data)


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
@transaction.atomic
def review_offer(request, pk):
    review = OfferReview(data=request.data)
    review.is_valid(raise_exception=True)
    offer = get_object_or_404(
        SupplyOffer.objects.filter(supplier__active=True).select_for_update(of=("self",)), pk=pk
    )
    if offer.state != SupplyOffer.State.SUBMITTED:
        return Response({"detail": "This offer has already been reviewed."}, status=409)
    offer.state = review.validated_data["state"]
    offer.review_reason = review.validated_data["reason"]
    offer.reviewed_by = request.user
    offer.reviewed_at = timezone.now()
    offer.save(update_fields=["state", "review_reason", "reviewed_by", "reviewed_at", "updated_at"])
    return Response(StaffOfferSerializer(offer).data)
