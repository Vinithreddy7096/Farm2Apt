from django.urls import path

from . import views

urlpatterns = [
    path("catalog/", views.resident_catalog),
    path("staff/catalog/", views.staff_catalog),
    path("staff/catalog/products/", views.products),
    path("staff/catalog/products/<int:pk>/", views.product_detail),
    path("staff/catalog/packs/", views.packs),
    path("staff/catalog/packs/<int:pk>/", views.pack_detail),
    path("staff/catalog/lot-mappings/", views.lot_mappings),
]
