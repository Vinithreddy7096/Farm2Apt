from django.urls import include, path

from .health import health

urlpatterns = [
    path("api/v1/health/", health),
    path("api/v1/", include("accounts.urls")),
    path("api/v1/", include("suppliers.urls")),
    path("api/v1/", include("procurement.urls")),
    path("api/v1/", include("catalog.urls")),
    path("api/v1/", include("communities.urls")),
    path("api/v1/", include("orders.urls")),
]
