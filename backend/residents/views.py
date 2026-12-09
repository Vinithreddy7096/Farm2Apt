from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from catalog.models import Product, SellablePack
from communities.access import eligible_apartments
from communities.models import JoinRequest
from orders.serializers import timestamp
from orders.models import Order
from suppliers.access import IsProcurement

from .models import Favorite, SavedBasket, SavedBasketItem, SupportTicket
from .serializers import (
    BasketInput, BasketUpdate, FavoriteInput, TicketInput, TicketResponse, basket_data, ticket_data,
)

MAX_FAVORITES = 200
MAX_BASKETS = 10


def _require_membership(user):
    if not eligible_apartments(user).exists():
        raise PermissionDenied("An active membership in an approved apartment is required.")


def _published_packs(lines):
    ids = [line["pack_id"] for line in lines]
    packs = SellablePack.objects.filter(pk__in=ids, published=True).in_bulk()
    if len(packs) != len(set(ids)):
        raise ValidationError({"items": ["Choose packs that are listed in the shop."]})
    return packs


def _baskets(user):
    return SavedBasket.objects.filter(user=user).select_related("apartment").prefetch_related("items__pack__product")


@never_cache
@api_view(["GET"])
def account(request):
    user = request.user
    approved = {
        entry.apartment_id: entry for entry in JoinRequest.objects.filter(user=user, status=JoinRequest.Status.APPROVED)
        .order_by("apartment_id", "-pk").distinct("apartment_id")
    }
    homes = []
    for apartment in eligible_apartments(user):
        joined = approved.get(apartment.pk)
        homes.append({
            "apartment_id": apartment.pk, "name": apartment.name, "locality": apartment.locality, "city": apartment.city,
            "tower": joined.tower if joined else "", "flat_number": joined.flat_number if joined else "",
        })
    named = next((entry.resident_name for entry in approved.values() if entry.resident_name), "")
    return Response({
        "username": user.username,
        "name": user.get_full_name() or named,
        "email": user.email,
        "member_since": timestamp(user.date_joined),
        "homes": homes,
        "orders": Order.objects.filter(resident=user).count(),
        "favorites": Favorite.objects.filter(user=user).count(),
        "baskets": SavedBasket.objects.filter(user=user).count(),
    })


@never_cache
@api_view(["GET", "POST"])
def favorites(request):
    _require_membership(request.user)
    if request.method == "POST":
        data = FavoriteInput(data=request.data)
        data.is_valid(raise_exception=True)
        product = get_object_or_404(Product.objects.filter(packs__published=True).distinct(), pk=data.validated_data["product_id"])
        if Favorite.objects.filter(user=request.user, product=product).exists():
            return Response({"product_id": product.pk}, status=200)
        if Favorite.objects.filter(user=request.user).count() >= MAX_FAVORITES:
            raise ValidationError({"product_id": [f"You can keep up to {MAX_FAVORITES} favourites."]})
        try:
            with transaction.atomic():
                Favorite.objects.create(user=request.user, product=product)
        except IntegrityError:
            return Response({"product_id": product.pk}, status=200)
        return Response({"product_id": product.pk}, status=201)
    return Response({"favorites": list(Favorite.objects.filter(user=request.user).values_list("product_id", flat=True))})


@never_cache
@api_view(["DELETE"])
def favorite(request, product_id):
    Favorite.objects.filter(user=request.user, product_id=product_id).delete()
    return Response(status=204)


@never_cache
@api_view(["GET", "POST"])
def baskets(request):
    _require_membership(request.user)
    if request.method == "POST":
        data = BasketInput(data=request.data)
        data.is_valid(raise_exception=True)
        fields = data.validated_data
        apartment = eligible_apartments(request.user).filter(pk=fields["apartment_id"]).first()
        if apartment is None:
            raise ValidationError({"apartment_id": ["Choose an apartment where you are an active member."]})
        packs = _published_packs(fields["items"])
        with transaction.atomic():
            if SavedBasket.objects.select_for_update().filter(user=request.user).count() >= MAX_BASKETS:
                raise ValidationError({"name": [f"You can keep up to {MAX_BASKETS} saved baskets."]})
            basket = SavedBasket.objects.create(
                user=request.user, apartment=apartment, name=fields["name"], active=fields["active"],
            )
            SavedBasketItem.objects.bulk_create([
                SavedBasketItem(basket=basket, pack=packs[line["pack_id"]], quantity=line["quantity"]) for line in fields["items"]
            ])
        return Response(basket_data(_baskets(request.user).get(pk=basket.pk)), status=201)
    return Response({"baskets": [basket_data(basket) for basket in _baskets(request.user)]})


@never_cache
@api_view(["PATCH", "DELETE"])
def basket(request, pk):
    owned = get_object_or_404(SavedBasket, user=request.user, pk=pk)
    if request.method == "DELETE":
        owned.delete()
        return Response(status=204)
    data = BasketUpdate(data=request.data)
    data.is_valid(raise_exception=True)
    fields = data.validated_data
    with transaction.atomic():
        for name in ("name", "active"):
            if name in fields:
                setattr(owned, name, fields[name])
        if "items" in fields:
            packs = _published_packs(fields["items"])
            owned.items.all().delete()
            SavedBasketItem.objects.bulk_create([
                SavedBasketItem(basket=owned, pack=packs[line["pack_id"]], quantity=line["quantity"]) for line in fields["items"]
            ])
        owned.save()
    return Response(basket_data(_baskets(request.user).get(pk=owned.pk)))


@never_cache
@api_view(["GET", "POST"])
def tickets(request):
    if request.method == "POST":
        data = TicketInput(data=request.data)
        data.is_valid(raise_exception=True)
        fields = data.validated_data
        order = None
        if "order_id" in fields:
            order = Order.objects.filter(resident=request.user, pk=fields["order_id"]).first()
            if order is None:
                raise ValidationError({"order_id": ["Choose one of your own orders."]})
        else:
            _require_membership(request.user)
        defaults = {
            "category": fields["category"], "subject": fields["subject"],
            "description": fields["description"], "order": order,
        }
        try:
            with transaction.atomic():
                ticket, created = SupportTicket.objects.get_or_create(
                    resident=request.user, request_key=fields["request_key"], defaults=defaults,
                )
        except IntegrityError:
            ticket, created = SupportTicket.objects.get(resident=request.user, request_key=fields["request_key"]), False
        if not created and (ticket.category, ticket.subject, ticket.description, ticket.order_id) != (
            fields["category"], fields["subject"], fields["description"], order.pk if order else None,
        ):
            return Response({"detail": "This request key belongs to a different support request."}, status=409)
        return Response(ticket_data(ticket), status=201 if created else 200)
    owned = SupportTicket.objects.filter(resident=request.user)
    return Response({"tickets": [ticket_data(ticket) for ticket in owned]})


@never_cache
@api_view(["GET"])
@permission_classes([IsProcurement])
def staff_tickets(request):
    queryset = SupportTicket.objects.select_related("resident")
    status = request.query_params.get("status")
    if status:
        if status not in SupportTicket.Status.values:
            raise ValidationError({"status": ["Unknown status."]})
        queryset = queryset.filter(status=status)
    return Response({"tickets": [ticket_data(ticket, staff=True) for ticket in queryset[:200]]})


@never_cache
@api_view(["POST"])
@permission_classes([IsProcurement])
def respond(request, pk):
    data = TicketResponse(data=request.data)
    data.is_valid(raise_exception=True)
    fields = data.validated_data
    with transaction.atomic():
        ticket = get_object_or_404(SupportTicket.objects.select_for_update(), pk=pk)
        if ticket.status == SupportTicket.Status.RESOLVED:
            return Response({"detail": "This request is already resolved."}, status=409)
        ticket.status = fields["status"]
        ticket.response = fields["response"]
        ticket.responded_by = request.user
        if ticket.status == SupportTicket.Status.RESOLVED:
            ticket.resolved_at = timezone.now()
        ticket.save()
    return Response(ticket_data(SupportTicket.objects.select_related("resident").get(pk=pk), staff=True))
