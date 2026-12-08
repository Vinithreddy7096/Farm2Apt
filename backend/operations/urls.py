from django.urls import path

from . import views


urlpatterns = [
    path("staff/operations-health/", views.health),
    path("staff/resident-orders/<int:pk>/support/", views.support),
]
