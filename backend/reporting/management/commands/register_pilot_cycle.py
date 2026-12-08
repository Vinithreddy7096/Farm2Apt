from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import IntegrityError, transaction

from campaigns.models import Campaign
from procurement.models import Receipt
from reporting.models import CycleReceipt, PilotCycle


class Command(BaseCommand):
    help = "Register an isolated synthetic reporting cycle and its receipt sources."

    def add_arguments(self, parser):
        parser.add_argument("campaign_id", type=int)
        parser.add_argument("label")
        parser.add_argument("--receipt", type=int, action="append", default=[])
        for cost in ("packing-paise", "payment-paise", "delivery-paise", "complaints"):
            parser.add_argument("--" + cost, type=int)

    def handle(self, *args, **options):
        if not settings.PAYMENT_SIMULATION_ENABLED:
            raise CommandError("Synthetic cycles require sandbox payments.")
        label = options["label"].strip()
        if not label or len(label) > 120:
            raise CommandError("Enter a label of 1 to 120 characters.")
        fields = {name: options[name] for name in ("packing_paise", "payment_paise", "delivery_paise", "complaints")}
        if any(value is not None and value < 0 for value in fields.values()):
            raise CommandError("Costs and complaint counts must be nonnegative.")
        receipt_ids = set(options["receipt"])
        try:
            with transaction.atomic():
                campaign = Campaign.objects.select_for_update().get(pk=options["campaign_id"])
                if Receipt.objects.filter(pk__in=receipt_ids).count() != len(receipt_ids):
                    raise CommandError("A receipt does not exist.")
                cycle, created = PilotCycle.objects.get_or_create(
                    campaign=campaign, defaults={"label": label, "kind": PilotCycle.Kind.SYNTHETIC, **fields},
                )
                if not created and (
                    cycle.kind != PilotCycle.Kind.SYNTHETIC or cycle.label != label
                    or any(getattr(cycle, name) != value for name, value in fields.items())
                    or set(cycle.receipts.values_list("receipt_id", flat=True)) != receipt_ids
                ):
                    raise CommandError("A different reporting configuration already exists for this campaign.")
                if created:
                    CycleReceipt.objects.bulk_create([
                        CycleReceipt(cycle=cycle, receipt_id=receipt_id) for receipt_id in sorted(receipt_ids)
                    ])
        except Campaign.DoesNotExist as exc:
            raise CommandError("Campaign does not exist.") from exc
        except IntegrityError as exc:
            raise CommandError("A receipt is already assigned to another cycle, or a value exceeds storage limits.") from exc
        self.stdout.write(f"Synthetic reporting cycle {cycle.pk}")
