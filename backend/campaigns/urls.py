from django.urls import path

from . import views

urlpatterns = [
    path("campaigns/", views.resident_campaigns),
    path("staff/campaigns/", views.staff_campaigns),
    path("staff/campaigns/windows/", views.staff_windows),
    path("staff/campaigns/<int:pk>/open/", views.open_view),
    path("staff/campaigns/<int:pk>/close/", views.close_view),
    path("staff/campaigns/<int:pk>/cancel/", views.cancel_view),
]
