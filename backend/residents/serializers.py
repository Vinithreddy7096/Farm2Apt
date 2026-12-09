from rest_framework import serializers

from orders.serializers import timestamp

from .models import SupportTicket

MAX_ID = 2**63 - 1


class FavoriteInput(serializers.Serializer):
    product_id = serializers.IntegerField(min_value=1, max_value=MAX_ID)


class BasketLine(serializers.Serializer):
    pack_id = serializers.IntegerField(min_value=1, max_value=MAX_ID)
    quantity = serializers.IntegerField(min_value=1, max_value=20)


class BasketInput(serializers.Serializer):
    name = serializers.CharField(max_length=80, trim_whitespace=True)
    apartment_id = serializers.IntegerField(min_value=1, max_value=MAX_ID)
    active = serializers.BooleanField(default=True)
    items = BasketLine(many=True, allow_empty=False, max_length=20)

    def validate_items(self, items):
        if len({item["pack_id"] for item in items}) != len(items):
            raise serializers.ValidationError("Combine quantities for each pack in a single line.")
        return items


class BasketUpdate(serializers.Serializer):
    name = serializers.CharField(max_length=80, trim_whitespace=True, required=False)
    active = serializers.BooleanField(required=False)
    items = BasketLine(many=True, allow_empty=False, max_length=20, required=False)

    validate_items = BasketInput.validate_items


class TicketInput(serializers.Serializer):
    request_key = serializers.UUIDField()
    category = serializers.ChoiceField(choices=SupportTicket.Category.choices)
    subject = serializers.CharField(max_length=120, trim_whitespace=True)
    description = serializers.CharField(max_length=1000, trim_whitespace=True)
    order_id = serializers.IntegerField(min_value=1, max_value=MAX_ID, required=False)


class TicketResponse(serializers.Serializer):
    status = serializers.ChoiceField(choices=[SupportTicket.Status.IN_REVIEW, SupportTicket.Status.RESOLVED])
    response = serializers.CharField(max_length=1000, trim_whitespace=True)


def basket_data(basket):
    items, total = [], 0
    for item in basket.items.all():
        pack = item.pack
        available = pack.published
        if available:
            total += pack.price_paise * item.quantity
        items.append({
            "pack_id": pack.pk, "quantity": item.quantity, "product_name": pack.product.name,
            "name": pack.name, "price_paise": pack.price_paise, "available": available,
        })
    return {
        "id": basket.pk, "name": basket.name, "active": basket.active,
        "apartment_id": basket.apartment_id, "apartment_name": basket.apartment.name,
        "items": items, "estimated_total_paise": total, "updated_at": timestamp(basket.updated_at),
    }


def ticket_data(ticket, *, staff=False):
    data = {
        "id": ticket.pk, "order_id": ticket.order_id, "category": ticket.category, "subject": ticket.subject,
        "description": ticket.description, "status": ticket.status, "response": ticket.response,
        "created_at": timestamp(ticket.created_at), "updated_at": timestamp(ticket.updated_at),
        "resolved_at": timestamp(ticket.resolved_at),
    }
    if staff:
        data.update(resident_id=ticket.resident_id, resident=ticket.resident.username, responded_by_id=ticket.responded_by_id)
    return data
