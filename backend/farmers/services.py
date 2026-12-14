from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError

from accounts.models import SupplierProfile
from suppliers.models import SupplierStatusChange, SupplyOffer

from .models import Farm, FarmerApplication, PayoutAccount, SupplierDocument, SupplierTicket, TicketMessage
from .uploads import read_upload

Status = SupplierProfile.Status
MAX_FARMS = 10
MAX_PAYOUT_ACCOUNTS = 3
MAX_OPEN_TICKETS = 20
LIMITS = {"certificate": 3, "farm_photo": 6, "produce_photo": 4, "evidence": 4}
IMAGES_ONLY = frozenset({"farm_photo", "produce_photo"})
MIN_FARM_PHOTOS = 2


class Conflict(APIException):
    status_code = 409
    default_code = "conflict"


def application_for(profile, *, create=True):
    if not create:
        # Reading must not start an application: that would hold up approving a pre-onboarding profile.
        return FarmerApplication.objects.filter(supplier=profile).first() or FarmerApplication(supplier=profile)
    application, _ = FarmerApplication.objects.get_or_create(supplier=profile)
    return application


def editable(profile, application):
    """The farmer can change their application until they submit it, and again if procurement returns it."""
    return profile.status == Status.RETURNED or (profile.status == Status.PENDING and application.submitted_at is None)


def maintainable(profile, application):
    """Farms, photos and bank accounts can also change after approval; they are reviewed separately."""
    return editable(profile, application) or profile.status == Status.APPROVED


def require_editable(profile, application, message="Your application is under review and cannot be changed now."):
    if not editable(profile, application):
        raise Conflict(message)


def require_maintainable(profile, application):
    if not maintainable(profile, application):
        raise Conflict("Your account cannot be changed right now. Contact support.")


def missing_items(profile, application):
    """What still stops the farmer from submitting, as stable keys the app turns into a checklist."""
    missing = []
    for field in ("full_name", "mobile", "village", "district", "pin_code"):
        if not getattr(application, field):
            missing.append(field)
    if application.supplier_type == FarmerApplication.SupplierType.FPO and not application.fpo_name:
        missing.append("fpo_name")
    kinds = set(profile.documents.values_list("kind", flat=True))
    for kind in ("identity_front", "identity_back", "land_record", "bank_proof"):
        if kind not in kinds:
            missing.append(kind)
    farms = list(profile.farms.filter(active=True))
    if not farms:
        missing.append("farm")
    else:
        if not any(farm.latitude is not None for farm in farms):
            missing.append("location")
        if not any(farm.crops for farm in farms):
            missing.append("crops")
    if profile.documents.filter(kind="farm_photo", farm__active=True).count() < MIN_FARM_PHOTOS:
        missing.append("farm_photos")
    if not profile.payout_accounts.filter(active=True).exists():
        missing.append("payout_account")
    return missing


@transaction.atomic
def apply(user, supplier_type):
    profile = SupplierProfile.objects.select_for_update().filter(user=user).first()
    if profile is not None:
        if not profile.active:
            raise PermissionDenied("This supplier account is closed. Contact support.")
        return profile, False
    profile = SupplierProfile.objects.create(user=user)
    FarmerApplication.objects.create(supplier=profile, supplier_type=supplier_type)
    return profile, True


@transaction.atomic
def update_application(profile, values):
    application = FarmerApplication.objects.select_for_update().get_or_create(supplier=profile)[0]
    from .serializers import PREFERENCE_FIELDS

    if not set(values) <= PREFERENCE_FIELDS:
        require_editable(profile, application, "Your details are locked while the application is reviewed. Contact support to change them.")
    for key, value in values.items():
        setattr(application, key, value)
    application.full_clean(exclude=["supplier"])
    application.save()
    return application


@transaction.atomic
def submit_application(profile):
    profile = SupplierProfile.objects.select_for_update().get(pk=profile.pk)
    application = FarmerApplication.objects.select_for_update().get_or_create(supplier=profile)[0]
    if profile.status == Status.PENDING and application.submitted_at is not None:
        return profile, application
    require_editable(profile, application, "This application has already been reviewed.")
    missing = missing_items(profile, application)
    if missing:
        raise ValidationError({"missing": missing, "detail": "Complete every step before submitting."})
    if profile.status == Status.RETURNED:
        SupplierStatusChange.objects.create(
            supplier=profile, actor=profile.user, from_status=profile.status, to_status=Status.PENDING,
            reason="Farmer resubmitted the application.",
        )
        profile.status = Status.PENDING
        profile.save(update_fields=["status"])
    application.submitted_at = timezone.now()
    application.save(update_fields=["submitted_at", "updated_at"])
    return profile, application


def own_farm(profile, pk, *, lock=False):
    farms = profile.farms.filter(active=True)
    if lock:
        farms = farms.select_for_update()
    return get_object_or_404(farms, pk=pk)


@transaction.atomic
def save_farm(profile, values, farm=None):
    profile = SupplierProfile.objects.select_for_update().get(pk=profile.pk)
    require_maintainable(profile, application_for(profile))
    if farm is None:
        if profile.farms.filter(active=True).count() >= MAX_FARMS:
            raise ValidationError({"detail": f"You can register up to {MAX_FARMS} farms."})
        farm = Farm(supplier=profile, is_primary=not profile.farms.filter(active=True, is_primary=True).exists())
        if "area_acres" not in values or "name" not in values:
            raise ValidationError({"name": "Give the farm a name and its area."})
    else:
        farm = own_farm(profile, farm.pk, lock=True)
    primary = values.pop("is_primary", None)
    for key, value in values.items():
        setattr(farm, key, value)
    crops_area = sum(float(entry["acres"]) for entry in farm.crops)
    if crops_area > float(farm.area_acres) + 1e-9:
        raise ValidationError({"crops": "Crop acreage cannot exceed the farm area."})
    farm.save()
    if primary:
        profile.farms.filter(active=True, is_primary=True).exclude(pk=farm.pk).update(is_primary=False)
        farm.is_primary = True
        farm.save(update_fields=["is_primary"])
    return farm


@transaction.atomic
def remove_farm(profile, pk):
    profile = SupplierProfile.objects.select_for_update().get(pk=profile.pk)
    require_maintainable(profile, application_for(profile))
    farm = own_farm(profile, pk, lock=True)
    others = profile.farms.filter(active=True).exclude(pk=farm.pk)
    if not others.exists():
        raise Conflict("Keep at least one farm on your account.")
    farm.active = False
    was_primary = farm.is_primary
    farm.is_primary = False
    farm.save(update_fields=["active", "is_primary"])
    if was_primary:
        replacement = others.order_by("pk").first()
        replacement.is_primary = True
        replacement.save(update_fields=["is_primary"])


@transaction.atomic
def upload_document(profile, user, kind, upload, farm_id=None, offer_id=None, ticket_id=None):
    profile = SupplierProfile.objects.select_for_update().get(pk=profile.pk)
    application = application_for(profile)
    links = {}
    if kind in SupplierDocument.SINGLE:
        require_editable(profile, application, "Identity, land and bank documents are locked after you submit. Contact support to change them.")
    elif kind in SupplierDocument.APPLICATION:
        require_maintainable(profile, application)
    if kind == "farm_photo":
        if not farm_id:
            raise ValidationError({"farm_id": "Choose the farm this photo shows."})
        links["farm"] = own_farm(profile, farm_id)
        existing = profile.documents.filter(kind=kind, farm=links["farm"])
    elif kind == "produce_photo":
        if profile.status != Status.APPROVED:
            raise PermissionDenied("Only approved suppliers can add produce photos.")
        offer = get_object_or_404(profile.offers, pk=offer_id or 0)
        if offer.state not in (SupplyOffer.State.SUBMITTED, SupplyOffer.State.REVIEWED):
            raise Conflict("Photos can only be added to produce that is still listed.")
        links["offer"] = offer
        existing = profile.documents.filter(kind=kind, offer=offer)
    elif kind == "evidence":
        ticket = get_object_or_404(profile.tickets, pk=ticket_id or 0)
        if ticket.status == SupplierTicket.Status.RESOLVED:
            raise Conflict("This request is resolved. Open a new one to add evidence.")
        links["ticket"] = ticket
        existing = profile.documents.filter(kind=kind, ticket=ticket)
    else:
        existing = profile.documents.filter(kind=kind)
    name, content_type, data, digest = read_upload(upload, images_only=kind in IMAGES_ONLY)
    if kind in SupplierDocument.SINGLE:
        existing.delete()
    elif existing.count() >= LIMITS[kind]:
        raise ValidationError({"file": f"You can add up to {LIMITS[kind]} files here. Remove one first."})
    return SupplierDocument.objects.create(
        supplier=profile, kind=kind, name=name, content_type=content_type, size=len(data), sha256=digest,
        data=data, uploaded_by=user, **links,
    )


@transaction.atomic
def delete_document(profile, pk):
    profile = SupplierProfile.objects.select_for_update().get(pk=profile.pk)
    document = get_object_or_404(profile.documents, pk=pk)
    application = application_for(profile)
    if document.kind == "evidence":
        raise Conflict("Evidence stays attached to the request for the audit trail.")
    if document.kind == "produce_photo":
        if document.offer.state != SupplyOffer.State.SUBMITTED:
            raise Conflict("Photos are locked once procurement reviews the produce.")
    elif document.kind == "farm_photo" and profile.status == Status.APPROVED:
        if profile.documents.filter(kind="farm_photo", farm__active=True).count() <= MIN_FARM_PHOTOS:
            raise Conflict(f"Keep at least {MIN_FARM_PHOTOS} farm photos on your account.")
    else:
        require_editable(profile, application, "Documents are locked after you submit. Contact support to change them.")
    document.delete()


@transaction.atomic
def add_payout_account(profile, values):
    profile = SupplierProfile.objects.select_for_update().get(pk=profile.pk)
    require_maintainable(profile, application_for(profile))
    active = profile.payout_accounts.filter(active=True)
    if active.count() >= MAX_PAYOUT_ACCOUNTS:
        raise ValidationError({"detail": f"You can keep up to {MAX_PAYOUT_ACCOUNTS} bank accounts. Remove one first."})
    if active.filter(account_number=values["account_number"], ifsc=values["ifsc"]).exists():
        raise ValidationError({"account_number": "This bank account is already on your profile."})
    return PayoutAccount.objects.create(supplier=profile, is_primary=not active.filter(is_primary=True).exists(), **values)


@transaction.atomic
def update_payout_account(profile, pk, values):
    profile = SupplierProfile.objects.select_for_update().get(pk=profile.pk)
    application = application_for(profile)
    require_maintainable(profile, application)
    account = get_object_or_404(profile.payout_accounts.filter(active=True).select_for_update(), pk=pk)
    if "upi_id" in values and values["upi_id"] != account.upi_id:
        account.upi_id = values["upi_id"]
        # Any change to where money goes is checked again before it is relied on.
        account.status = PayoutAccount.Status.PENDING
        account.verified_at = None
        account.verified_by = None
        account.review_reason = ""
    if values.get("is_primary") and not account.is_primary:
        if account.status != PayoutAccount.Status.VERIFIED and not editable(profile, application):
            raise Conflict("Only a verified account can become your payout account.")
        profile.payout_accounts.filter(active=True, is_primary=True).update(is_primary=False)
        account.is_primary = True
    account.save()
    return account


@transaction.atomic
def remove_payout_account(profile, pk):
    profile = SupplierProfile.objects.select_for_update().get(pk=profile.pk)
    require_maintainable(profile, application_for(profile))
    account = get_object_or_404(profile.payout_accounts.filter(active=True).select_for_update(), pk=pk)
    if account.is_primary:
        raise Conflict("Choose another payout account before removing this one.")
    account.active = False
    account.save(update_fields=["active", "updated_at"])


@transaction.atomic
def review_payout_account(actor, pk, status, reason):
    account = get_object_or_404(PayoutAccount.objects.filter(active=True).select_for_update(), pk=pk)
    if account.status == status and account.review_reason == reason:
        return account
    if account.status != PayoutAccount.Status.PENDING:
        raise Conflict("This account was already reviewed.")
    account.status = status
    account.review_reason = reason
    account.verified_by = actor
    account.verified_at = timezone.now()
    account.save()
    return account


def paid_to(supplier_id):
    account = PayoutAccount.objects.filter(
        supplier_id=supplier_id, active=True, is_primary=True, status=PayoutAccount.Status.VERIFIED,
    ).first()
    return f"{account.bank_name} · {account.masked_number}" if account else ""


@transaction.atomic
def open_ticket(profile, user, request_key, category, subject, reason, body, order_id=None):
    profile = SupplierProfile.objects.select_for_update().get(pk=profile.pk)
    existing = profile.tickets.filter(request_key=request_key).first()
    if existing is not None:
        return existing, False
    if profile.tickets.exclude(status=SupplierTicket.Status.RESOLVED).count() >= MAX_OPEN_TICKETS:
        raise ValidationError({"detail": "You have many open requests. Wait for a reply before opening another."})
    order = None
    if order_id:
        from procurement.models import PurchaseOrder

        order = get_object_or_404(PurchaseOrder.objects.filter(supplier=profile, status="issued"), pk=order_id)
    try:
        with transaction.atomic():
            ticket = SupplierTicket.objects.create(
                supplier=profile, order=order, request_key=request_key, category=category,
                subject=" ".join(subject.split()), reason=reason.strip(),
            )
    except IntegrityError:
        return profile.tickets.get(request_key=request_key), False
    TicketMessage.objects.create(ticket=ticket, author=user, body=body.strip())
    return ticket, True


@transaction.atomic
def post_message(ticket_id, user, body, *, supplier=None, status=None):
    tickets = SupplierTicket.objects.select_for_update()
    if supplier is not None:
        tickets = tickets.filter(supplier=supplier)
    ticket = get_object_or_404(tickets, pk=ticket_id)
    TicketMessage.objects.create(ticket=ticket, author=user, from_staff=supplier is None, body=body.strip())
    if supplier is not None:
        # A farmer's reply reopens a resolved request.
        status = SupplierTicket.Status.OPEN if ticket.status == SupplierTicket.Status.RESOLVED else ticket.status
    elif status is None:
        status = SupplierTicket.Status.IN_REVIEW if ticket.status == SupplierTicket.Status.OPEN else ticket.status
    ticket.status = status
    ticket.resolved_at = timezone.now() if status == SupplierTicket.Status.RESOLVED else None
    ticket.save(update_fields=["status", "resolved_at", "updated_at"])
    return ticket
