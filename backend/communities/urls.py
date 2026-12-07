from django.urls import path

from accounts.models import ApartmentMembership, CoordinatorAssignment

from . import views

urlpatterns = [
    path("communities/", views.resident_communities),
    path("communities/<int:apartment_id>/delivery-windows/", views.resident_windows),
    path("coordinator/communities/", views.coordinator_communities),
    path("staff/communities/", views.staff_communities),
    path("staff/communities/<int:apartment_id>/", views.staff_community),
    path(
        "staff/communities/<int:apartment_id>/memberships/",
        views.staff_membership, {"relationship": ApartmentMembership},
    ),
    path(
        "staff/communities/<int:apartment_id>/coordinators/",
        views.staff_membership, {"relationship": CoordinatorAssignment},
    ),
    path("staff/communities/<int:apartment_id>/delivery-windows/", views.staff_window_create),
    path("staff/communities/<int:apartment_id>/delivery-windows/<int:window_id>/", views.staff_window_edit),
]
