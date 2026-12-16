"""Closed set of inbox events. Messages interpolate only authorized integer references."""

EVENTS = {
    "payment_confirmed": ("resident_order", ("resident",), "Payment confirmed", "Payment confirmed for order #{id}."),
    "campaign_qualified": ("resident_order", ("resident",), "Group order confirmed", "Group order minimum met for order #{id}."),
    "campaign_missed": ("resident_order", ("resident",), "Group order minimum not met", "Check order #{id} for refund status."),
    "campaign_cancelled": ("resident_order", ("resident",), "Group order cancelled", "Check order #{id} for status."),
    "payment_incomplete": ("resident_order", ("resident",), "Payment incomplete", "Payment was incomplete at cutoff for order #{id}."),
    "order_dispatched": ("resident_order", ("resident",), "Order dispatched", "Order #{id} has left the warehouse."),
    "delivery_dispatched": ("resident_order", ("driver",), "Delivery assigned", "Delivery #{id} is ready on your route."),
    "collection_ready": ("resident_order", ("resident", "coordinator"), "Ready for collection", "Order #{id} is ready for verified collection."),
    "delivered": ("resident_order", ("resident",), "Collection completed", "Order #{id} has been handed over."),
    "handoff_failed": ("resident_order", ("resident",), "Handoff unsuccessful", "Check order #{id} for the next steps."),
    "refund_confirmed": ("resident_order", ("resident",), "Refund confirmed", "Refund confirmed for order #{id}."),
    "purchase_order_issued": ("purchase_order", ("farmer",), "New purchase order", "Review purchase order #{id} from Farm2Apt."),
    "pickup_assigned": ("farm_pickup", ("driver", "farmer"), "Farm pickup assigned", "A pickup is assigned for Farm2Apt purchase order #{id}."),
    "hub_dropoff": ("farm_pickup", ("warehouse",), "Hub drop-off recorded", "Review the inbound pickup for purchase order #{id}."),
    "delivery_incident": ("delivery_incident", ("procurement",), "Delivery incident", "Review delivery incident #{id}."),
    "settlement_approved": ("settlement", ("finance",), "Payout awaiting review", "Settlement #{id} is approved and awaiting recorded payout."),
    "payout_recorded": ("settlement", ("farmer",), "Payout recorded", "Farm2Apt recorded payout for settlement #{id}."),
    "join_request_received": ("join_request", ("apartment_operator",), "New join request", "Review community join request #{id}."),
}
TARGET_MODELS = {
    "resident_order": "orders.Order", "purchase_order": "procurement.PurchaseOrder",
    "farm_pickup": "logistics.FarmPickup", "delivery_incident": "logistics.DeliveryIncident",
    "settlement": "settlements.Settlement", "join_request": "communities.JoinRequest",
}
