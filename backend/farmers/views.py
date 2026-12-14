from django.db.models import Count, Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from accounts.access import staff_roles
from accounts.models import SupplierProfile
from payments.views import IsFinance
from suppliers.access import own_profile

from . import services
from .models import PayoutAccount, SupplierDocument, SupplierTicket
from .serializers import (
    ApplicationFields, ApplyInput, DocumentInput, DocumentSerializer, FarmSerializer, MessageInput,
    PayoutAccountInput, PayoutAccountSerializer, PayoutAccountUpdate, PayoutReview, StaffMessageInput,
    StaffPayoutAccountSerializer, TicketInput, application_data, ticket_data,
)


class SupplierStaff(BasePermission):
    """Procurement reviews applications and answers farmers; finance checks bank details and payments."""

    def has_permission(self, request, view):
        return bool(staff_roles(request.user) & {"procurement", "finance"})


class ApplyThrottle(SimpleRateThrottle):
    """Limits how often one account can start a farmer application."""

    scope = "supplier_apply"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": request.user.pk or self.get_ident(request)}


def file_response(document):
    response = HttpResponse(bytes(document.data), content_type=document.content_type)
    response["Content-Disposition"] = f'inline; filename="{document.name}"'
    response["X-Content-Type-Options"] = "nosniff"
    response["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"
    response["Cross-Origin-Resource-Policy"] = "same-origin"
    return response


# Farmer endpoints

@never_cache
@api_view(["POST"])
@throttle_classes([ApplyThrottle])
def apply(request):
    data = ApplyInput(data=request.data)
    data.is_valid(raise_exception=True)
    profile, created = services.apply(request.user, data.validated_data["supplier_type"])
    return Response(application_data(profile, services.application_for(profile)), status=201 if created else 200)


@never_cache
@api_view(["GET", "PATCH"])
def application(request):
    profile = own_profile(request.user)
    if request.method == "PATCH":
        values = ApplicationFields(data=request.data, partial=True)
        values.is_valid(raise_exception=True)
        services.update_application(profile, values.validated_data)
        profile.refresh_from_db()
    return Response(application_data(profile, services.application_for(profile, create=False)))


@never_cache
@api_view(["POST"])
def submit(request):
    profile, current = services.submit_application(own_profile(request.user))
    return Response(application_data(profile, current))


def _farms(profile):
    return profile.farms.filter(active=True).prefetch_related("photos")


@never_cache
@api_view(["GET", "POST"])
def farms(request):
    profile = own_profile(request.user)
    if request.method == "POST":
        values = FarmSerializer(data=request.data)
        values.is_valid(raise_exception=True)
        farm = services.save_farm(profile, dict(values.validated_data))
        return Response(FarmSerializer(_farms(profile).get(pk=farm.pk)).data, status=201)
    return Response(FarmSerializer(_farms(profile), many=True).data)


@never_cache
@api_view(["PATCH", "DELETE"])
def farm(request, pk):
    profile = own_profile(request.user)
    if request.method == "DELETE":
        services.remove_farm(profile, pk)
        return Response(status=204)
    current = services.own_farm(profile, pk)
    values = FarmSerializer(current, data=request.data, partial=True)
    values.is_valid(raise_exception=True)
    changes = dict(values.validated_data)
    if request.data.get("is_primary") is True:
        changes["is_primary"] = True
    services.save_farm(profile, changes, current)
    return Response(FarmSerializer(_farms(profile).get(pk=pk)).data)


@never_cache
@api_view(["GET", "POST"])
def documents(request):
    profile = own_profile(request.user)
    if request.method == "POST":
        fields = DocumentInput(data=request.data)
        fields.is_valid(raise_exception=True)
        document = services.upload_document(profile, request.user, upload=request.FILES.get("file"), **fields.validated_data)
        return Response(DocumentSerializer(document).data, status=201)
    rows = profile.documents.defer("data")
    kind = request.query_params.get("kind")
    if kind:
        rows = rows.filter(kind=kind)
    return Response(DocumentSerializer(rows, many=True).data)


@never_cache
@api_view(["DELETE"])
def document(request, pk):
    services.delete_document(own_profile(request.user), pk)
    return Response(status=204)


@never_cache
@api_view(["GET"])
def document_file(request, pk):
    return file_response(get_object_or_404(own_profile(request.user).documents, pk=pk))


@never_cache
@api_view(["GET", "POST"])
def payout_accounts(request):
    profile = own_profile(request.user)
    if request.method == "POST":
        values = PayoutAccountInput(data=request.data)
        values.is_valid(raise_exception=True)
        account = services.add_payout_account(profile, values.validated_data)
        return Response(PayoutAccountSerializer(account).data, status=201)
    return Response(PayoutAccountSerializer(profile.payout_accounts.filter(active=True), many=True).data)


@never_cache
@api_view(["PATCH", "DELETE"])
def payout_account(request, pk):
    profile = own_profile(request.user)
    if request.method == "DELETE":
        services.remove_payout_account(profile, pk)
        return Response(status=204)
    values = PayoutAccountUpdate(data=request.data)
    values.is_valid(raise_exception=True)
    return Response(PayoutAccountSerializer(services.update_payout_account(profile, pk, values.validated_data)).data)


def _tickets(queryset):
    return queryset.select_related("supplier__user").prefetch_related("messages", "attachments")


@never_cache
@api_view(["GET", "POST"])
def tickets(request):
    profile = own_profile(request.user)
    if request.method == "POST":
        data = TicketInput(data=request.data)
        data.is_valid(raise_exception=True)
        ticket, created = services.open_ticket(profile, request.user, **data.validated_data)
        return Response(ticket_data(_tickets(profile.tickets).get(pk=ticket.pk)), status=201 if created else 200)
    return Response([ticket_data(ticket) for ticket in _tickets(profile.tickets.all())])


@never_cache
@api_view(["POST"])
def ticket_messages(request, pk):
    profile = own_profile(request.user)
    data = MessageInput(data=request.data)
    data.is_valid(raise_exception=True)
    services.post_message(pk, request.user, data.validated_data["body"], supplier=profile)
    return Response(ticket_data(_tickets(profile.tickets).get(pk=pk)))


# Staff endpoints

@never_cache
@api_view(["GET"])
@permission_classes([SupplierStaff])
def staff_application(request, pk):
    profile = get_object_or_404(SupplierProfile.objects.filter(active=True).select_related("user"), pk=pk)
    data = application_data(profile, services.application_for(profile, create=False))
    data.update(
        username=profile.user.username,
        farms=FarmSerializer(_farms(profile), many=True).data,
        documents=DocumentSerializer(profile.documents.defer("data"), many=True).data,
        payout_accounts=StaffPayoutAccountSerializer(
            profile.payout_accounts.filter(active=True).select_related("supplier__user"), many=True,
        ).data,
        history=[
            {"from_status": change.from_status, "to_status": change.to_status, "reason": change.reason,
             "created_at": change.created_at}
            for change in profile.status_changes.order_by("pk")
        ],
    )
    return Response(data)


@never_cache
@api_view(["GET"])
@permission_classes([SupplierStaff])
def staff_document_file(request, pk):
    return file_response(get_object_or_404(SupplierDocument.objects.filter(supplier__active=True), pk=pk))


@never_cache
@api_view(["GET"])
@permission_classes([SupplierStaff])
def staff_payout_accounts(request):
    rows = PayoutAccount.objects.filter(active=True, supplier__active=True).select_related("supplier__user")
    status = request.query_params.get("status")
    if status:
        rows = rows.filter(status=status)
    return Response(StaffPayoutAccountSerializer(rows.order_by("status", "-pk"), many=True).data)


@never_cache
@api_view(["POST"])
@permission_classes([IsFinance])
def review_payout_account(request, pk):
    data = PayoutReview(data=request.data)
    data.is_valid(raise_exception=True)
    account = services.review_payout_account(request.user, pk, **data.validated_data)
    return Response(StaffPayoutAccountSerializer(account).data)


@never_cache
@api_view(["GET"])
@permission_classes([SupplierStaff])
def staff_tickets(request):
    rows = _tickets(SupplierTicket.objects.filter(supplier__active=True))
    status = request.query_params.get("status")
    if status:
        rows = rows.filter(status=status)
    return Response([ticket_data(ticket, staff=True) for ticket in rows])


@never_cache
@api_view(["POST"])
@permission_classes([SupplierStaff])
def staff_ticket_messages(request, pk):
    data = StaffMessageInput(data=request.data)
    data.is_valid(raise_exception=True)
    services.post_message(pk, request.user, data.validated_data["body"], status=data.validated_data.get("status"))
    return Response(ticket_data(_tickets(SupplierTicket.objects).get(pk=pk), staff=True))


@never_cache
@api_view(["GET"])
@permission_classes([SupplierStaff])
def staff_supplier_summary(request):
    """Counts for the staff queues, so procurement and finance see what is waiting."""
    pending_applications = SupplierProfile.objects.filter(
        active=True, status=SupplierProfile.Status.PENDING, application__submitted_at__isnull=False,
    ).count()
    counts = SupplierTicket.objects.filter(supplier__active=True).aggregate(
        open=Count("pk", filter=~Q(status=SupplierTicket.Status.RESOLVED)),
    )
    return Response({
        "applications_waiting": pending_applications,
        "payout_accounts_waiting": PayoutAccount.objects.filter(active=True, status=PayoutAccount.Status.PENDING).count(),
        "open_tickets": counts["open"],
    })
