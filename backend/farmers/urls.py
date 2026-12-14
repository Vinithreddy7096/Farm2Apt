from django.urls import path

from . import views

urlpatterns = [
    path("supplier/apply/", views.apply),
    path("supplier/application/", views.application),
    path("supplier/application/submit/", views.submit),
    path("supplier/farms/", views.farms),
    path("supplier/farms/<int:pk>/", views.farm),
    path("supplier/documents/", views.documents),
    path("supplier/documents/<int:pk>/", views.document),
    path("supplier/documents/<int:pk>/file/", views.document_file),
    path("supplier/payout-accounts/", views.payout_accounts),
    path("supplier/payout-accounts/<int:pk>/", views.payout_account),
    path("supplier/tickets/", views.tickets),
    path("supplier/tickets/<int:pk>/messages/", views.ticket_messages),
    path("staff/supplier-profiles/<int:pk>/application/", views.staff_application),
    path("staff/supplier-documents/<int:pk>/file/", views.staff_document_file),
    path("staff/payout-accounts/", views.staff_payout_accounts),
    path("staff/payout-accounts/<int:pk>/review/", views.review_payout_account),
    path("staff/supplier-tickets/", views.staff_tickets),
    path("staff/supplier-tickets/<int:pk>/messages/", views.staff_ticket_messages),
    path("staff/supplier-summary/", views.staff_supplier_summary),
]
