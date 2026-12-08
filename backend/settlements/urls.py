from django.urls import path

from . import views


urlpatterns = [
    path("staff/settlements/", views.queue),
    path("staff/settlements/purchase-orders/<int:order_id>/sync/", views.sync),
    path("staff/settlements/<int:pk>/adjust/", views.adjustment),
    path("staff/settlements/<int:pk>/approve/", views.approval),
    path("staff/settlements/<int:pk>/payout/", views.payout),
    path("supplier/settlements/", views.history),
]
