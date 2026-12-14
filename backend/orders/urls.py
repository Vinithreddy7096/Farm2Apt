from django.urls import path

from . import views


urlpatterns = [
    path("checkout/quote/", views.quote),
    path("checkout/", views.checkout),
    path("orders/", views.orders),
    path("orders/<int:pk>/", views.order_detail),
    path("orders/<int:pk>/collection-credential/", views.collection_credential),
    path("orders/<int:pk>/cancel/", views.resident_cancel),
    path("staff/resident-orders/", views.staff_orders),
    path("staff/resident-orders/<int:pk>/cancel/", views.cancel),
]
