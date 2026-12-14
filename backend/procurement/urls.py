from django.urls import path

from . import farmer, views

urlpatterns = [
    path("supplier/purchase-orders/", farmer.orders),
    path("supplier/purchase-orders/<int:pk>/", farmer.order),
    path("supplier/purchase-orders/<int:pk>/respond/", farmer.respond_view),
    path("supplier/purchase-orders/<int:pk>/adjustments/", farmer.adjustment_view),
    path("supplier/purchase-orders/<int:pk>/ready/", farmer.ready_view),
    path("staff/purchase-orders/<int:pk>/pickup/", farmer.pickup_view),
    path("staff/order-adjustments/<int:pk>/resolve/", farmer.resolve_view),
    path("staff/purchase-orders/", views.orders),
    path("staff/purchase-orders/<int:pk>/", views.order_detail),
    path("staff/purchase-orders/<int:pk>/issue/", views.issue),
    path("staff/purchase-orders/<int:pk>/receipts/", views.receipts),
    path("staff/receiving-orders/", views.receiving_orders),
    path("staff/receiving-orders/<int:pk>/", views.receiving_order),
    path("staff/stock-lots/<int:pk>/", views.stock_lot),
    path("staff/stock-lots/<int:pk>/quarantine/", views.quarantine),
]
