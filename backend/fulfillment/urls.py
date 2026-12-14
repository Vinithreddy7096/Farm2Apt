from django.urls import path

from . import views


urlpatterns = [
    path("staff/fulfillment/", views.warehouse_queue),
    path("staff/fulfillment/<int:order_id>/pick/", views.warehouse_action, {"action": "pick"}),
    path("staff/fulfillment/<int:order_id>/pack/", views.warehouse_action, {"action": "pack"}),
    path("staff/fulfillment/<int:order_id>/assign/", views.warehouse_action, {"action": "assign"}),
    path("staff/fulfillment/<int:order_id>/dispatch/", views.warehouse_action, {"action": "dispatch"}),
    path("staff/fulfillment/<int:order_id>/returns/", views.warehouse_action, {"action": "returns"}),
    path("driver/stops/", views.driver_stops),
    path("driver/stops/<int:order_id>/handoff/", views.handoff),
    path("driver/stops/<int:order_id>/drop-off/", views.drop_off),
    path("coordinator/handoffs/<int:order_id>/handoff/", views.coordinator_handoff),
    path("coordinator/handoffs/", views.coordinator_handoffs),
]
