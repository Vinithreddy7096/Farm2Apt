from django.urls import path

from . import views

urlpatterns = [
    path("staff/purchase-orders/", views.orders),
    path("staff/purchase-orders/<int:pk>/", views.order_detail),
    path("staff/purchase-orders/<int:pk>/issue/", views.issue),
    path("staff/purchase-orders/<int:pk>/receipts/", views.receipts),
    path("staff/receiving-orders/", views.receiving_orders),
    path("staff/receiving-orders/<int:pk>/", views.receiving_order),
    path("staff/stock-lots/<int:pk>/", views.stock_lot),
    path("staff/stock-lots/<int:pk>/quarantine/", views.quarantine),
]
