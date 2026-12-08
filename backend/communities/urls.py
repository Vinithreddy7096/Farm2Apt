from django.urls import path

from accounts.models import ApartmentMembership, CoordinatorAssignment

from . import views

urlpatterns = [
    path("apartment-registrations/", views.apartment_registration),
    path("staff/apartment-registrations/", views.staff_registrations),
    path("staff/apartment-registrations/<int:registration_id>/", views.staff_registration),
    path("staff/apartment-registrations/<int:registration_id>/approve/", views.approve_registration),
    path("communities/directory/", views.community_directory),
    path("communities/join-code/", views.join_code),
    path("staff/communities/<int:apartment_id>/join-code/", views.staff_join_code),
    path("communities/availability/", views.community_availability),
    path("communities/<int:apartment_id>/launch-waitlist/", views.launch_waitlist),
    path("service-requests/", views.service_request),
    path("communities/join-requests/", views.join_requests),
    path("staff/join-requests/", views.staff_join_requests),
    path("staff/join-requests/<int:request_id>/decision/", views.staff_join_decision),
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
