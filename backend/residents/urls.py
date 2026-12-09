from django.urls import path

from . import views


urlpatterns = [
    path("account/", views.account),
    path("favorites/", views.favorites),
    path("favorites/<int:product_id>/", views.favorite),
    path("baskets/", views.baskets),
    path("baskets/<int:pk>/", views.basket),
    path("support/tickets/", views.tickets),
    path("staff/support-tickets/", views.staff_tickets),
    path("staff/support-tickets/<int:pk>/respond/", views.respond),
]
