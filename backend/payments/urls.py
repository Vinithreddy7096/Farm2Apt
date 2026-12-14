from django.urls import path

from . import views


urlpatterns = [
    path("orders/<int:order_id>/payment/", views.order_payment),
    path("orders/<int:order_id>/payment/simulate/", views.simulate_payment),
    path("orders/<int:order_id>/payment/razorpay/", views.razorpay_confirm),
    path("payments/razorpay/webhook/", views.razorpay_webhook),
    path("payments/sandbox/events/", views.sandbox_webhook),
    path("staff/reconciliation/", views.finance_reconciliation),
    path("staff/reconciliation/refunds/<int:refund_id>/resolve/", views.resolve_refund_exception),
    path("staff/reconciliation/events/<int:event_id>/resolve/", views.resolve_provider_exception),
]
