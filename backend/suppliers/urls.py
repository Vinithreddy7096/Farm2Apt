from django.urls import path

from . import offers, views

urlpatterns = [
    path("supplier/profile/", views.profile),
    path("staff/supplier-profiles/", views.staff_profiles),
    path("staff/supplier-profiles/<int:pk>/approve/", views.change_status, {"action": "approve"}),
    path("staff/supplier-profiles/<int:pk>/suspend/", views.change_status, {"action": "suspend"}),
    path("supplier/offers/", offers.supplier_offers),
    path("supplier/offers/<int:pk>/", offers.supplier_offer),
    path("staff/supply-offers/", offers.staff_offers),
    path("staff/supply-offers/<int:pk>/review/", offers.review_offer),
]
