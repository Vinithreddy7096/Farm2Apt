from django.views.decorators.cache import never_cache
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from accounts.access import workspace_roles
from farmers.models import PayoutAccount
from payments.views import IsFinance
from procurement.models import PurchaseOrder

from .models import Settlement
from .services import adjust, approve, record_payout, sync_order, total_paise


class AdjustmentInput(serializers.Serializer):
    amount_paise = serializers.IntegerField(min_value=-10**12, max_value=10**12)
    reason = serializers.CharField(max_length=500)


class PayoutInput(serializers.Serializer):
    reference = serializers.CharField(max_length=160)
    evidence = serializers.CharField(max_length=500, required=False, allow_blank=True)


def projection(row, *, finance, payout_accounts=None):
    total = total_paise(row)
    result = {
        "id": row.pk, "order_id": row.order_id, "product": row.order.product, "unit": row.order.unit,
        "status": row.status, "total_paise": row.approved_total_paise if row.approved_total_paise is not None else total,
        "approved_at": row.approved_at, "paid_at": row.paid_at, "payout_reference": row.payout_reference,
        "created_at": row.created_at, "paid_to": row.paid_to, "rate_paise": row.order.price_paise,
        "order_quantity": str(row.order.quantity), "original_price_paise": row.order.original_price_paise,
        "lines": [
            {"id": line.pk, "receipt_id": line.source.lot.receipt_id, "source_id": line.source_id,
             "acceptance": line.source.action, "quantity": str(line.quantity), "rate_paise": line.rate_paise,
             "amount_paise": line.amount_paise, "rounding": "half_up"}
            for line in row.lines.all()
        ],
        "adjustments": [
            {"amount_paise": entry.amount_paise, "reason": entry.reason, "created_at": entry.created_at,
             **({"authorized_by": entry.authorized_by_id} if finance else {})}
            for entry in row.adjustments.all()
        ],
    }
    if finance:
        account = payout_accounts.get(row.order.supplier_id) if payout_accounts is not None else None
        result.update(supplier_id=row.order.supplier_id, approved_by=row.approved_by_id,
                      paid_by=row.paid_by_id, payout_evidence=row.payout_evidence,
                      variance_paise=total - result["total_paise"],
                      payout_account=account and {
                          "holder_name": account.holder_name, "bank_name": account.bank_name,
                          "account_number": account.account_number, "ifsc": account.ifsc, "upi_id": account.upi_id,
                      })
    return result


def verified_accounts(rows):
    """The verified primary account of each supplier, which finance pays into."""
    suppliers = {row.order.supplier_id for row in rows}
    accounts = PayoutAccount.objects.filter(
        supplier_id__in=suppliers, active=True, is_primary=True, status=PayoutAccount.Status.VERIFIED,
    )
    return {account.supplier_id: account for account in accounts}


def project_rows(rows, *, finance):
    rows = list(rows.select_related("order").prefetch_related("lines__source__lot", "adjustments"))
    accounts = verified_accounts(rows) if finance else None
    return [projection(row, finance=finance, payout_accounts=accounts) for row in rows]


@never_cache
@api_view(["GET"])
@permission_classes([IsFinance])
def queue(request):
    pending = list(PurchaseOrder.objects.filter(
        status="issued", receipts__lot__movements__action__in=("receipt", "quarantine_release"),
        receipts__lot__movements__on_hand_delta__gt=0, receipts__lot__movements__payable_line__isnull=True,
    ).distinct().values("id", "product", "supplier_id"))
    return Response({"pending_orders": pending, "settlements": project_rows(Settlement.objects.all(), finance=True)})


@never_cache
@api_view(["GET"])
def history(request):
    if "farmer" not in workspace_roles(request.user):
        raise PermissionDenied()
    return Response(project_rows(
        Settlement.objects.filter(order__supplier__user=request.user, order__supplier__active=True), finance=False,
    ))


@never_cache
@api_view(["POST"])
@permission_classes([IsFinance])
def sync(request, order_id):
    return Response(project_rows(sync_order(order_id), finance=True))


@never_cache
@api_view(["POST"])
@permission_classes([IsFinance])
def adjustment(request, pk):
    data = AdjustmentInput(data=request.data)
    data.is_valid(raise_exception=True)
    return Response(project_rows(Settlement.objects.filter(pk=adjust(pk, request.user, **data.validated_data).pk), finance=True)[0])


@never_cache
@api_view(["POST"])
@permission_classes([IsFinance])
def approval(request, pk):
    return Response(project_rows(Settlement.objects.filter(pk=approve(pk, request.user).pk), finance=True)[0])


@never_cache
@api_view(["POST"])
@permission_classes([IsFinance])
def payout(request, pk):
    data = PayoutInput(data=request.data)
    data.is_valid(raise_exception=True)
    return Response(project_rows(Settlement.objects.filter(pk=record_payout(pk, request.user, **data.validated_data).pk), finance=True)[0])
