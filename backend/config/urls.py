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
    path("api/v1/", include("campaigns.urls")),
    path("api/v1/", include("payments.urls")),
    path("api/v1/", include("notifications.urls")),
    path("api/v1/", include("fulfillment.urls")),
    path("api/v1/", include("settlements.urls")),
    path("api/v1/", include("reporting.urls")),
    path("api/v1/", include("operations.urls")),
    path("api/v1/", include("residents.urls")),
    path("api/v1/", include("farmers.urls")),
    path("api/v1/", include("logistics.urls")),
]
