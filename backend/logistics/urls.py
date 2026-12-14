from django.urls import path

from . import views

urlpatterns = [
    path("driver/tasks/", views.tasks),
    path("driver/profile/", views.profile),
    path("driver/pickups/<int:order_id>/arrive/", views.arrive),
    path("driver/pickups/<int:order_id>/proof/", views.pickup_proof),
    path("driver/pickups/<int:order_id>/photos/", views.pickup_photo),
    path("driver/pickups/<int:order_id>/hub-drop/", views.hub_drop),
    path("driver/manifest/load/", views.load),
    path("driver/communities/<int:apartment_id>/arrive/", views.community_arrive),
    path("driver/communities/<int:apartment_id>/handover/", views.community_handover),
    path("driver/communities/<int:apartment_id>/proof/", views.community_proof),
    path("driver/incidents/", views.incidents),
    path("driver/history/", views.history),
    path("driver/photos/<int:pk>/", views.photo),
    path("coordinator/driver-handovers/", views.coordinator_handovers),
    path("coordinator/driver-handovers/<int:pk>/code/", views.coordinator_code),
    path("staff/drivers/", views.drivers),
    path("staff/purchase-orders/<int:order_id>/driver/", views.assign),
    path("staff/delivery-incidents/", views.staff_incidents),
    path("staff/delivery-incidents/<int:pk>/acknowledge/", views.staff_acknowledge),
]
