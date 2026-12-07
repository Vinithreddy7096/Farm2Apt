import os

from django.conf import settings
from django.contrib.auth.models import Group
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from accounts.access import STAFF_ROLES
from accounts.models import Apartment, ApartmentMembership, CoordinatorAssignment, SupplierProfile, User


class Command(BaseCommand):
    help = "Create synthetic pilot accounts in development or CI."

    @transaction.atomic
    def handle(self, *args, **options):
        if not settings.LOCAL:
            raise CommandError("Fixture seeding is restricted to development and CI.")
        password = os.getenv("SEED_PASSWORD", "")
        if len(password) < 12:
            raise CommandError("Set SEED_PASSWORD to at least 12 characters.")

        def account(username, role=None):
            marker = f"{username}@phase1.invalid"
            user, created = User.objects.get_or_create(
                username=username, defaults={"email": marker, "is_staff": role is not None}
            )
            if not created and user.email != marker:
                raise CommandError(f"Existing account {username} is not a synthetic fixture.")
            if created or not user.check_password(password):
                user.set_password(password)
                user.save(update_fields=["password"])
            if role:
                user.groups.add(Group.objects.get_or_create(name=role)[0])
            return user

        for number in (1, 2):
            suffix = "" if number == 1 else str(number)
            apartment, _ = Apartment.objects.get_or_create(name=f"Synthetic Apartment {number}")
            ApartmentMembership.objects.get_or_create(user=account(f"resident{suffix}"), apartment=apartment)
            SupplierProfile.objects.get_or_create(user=account(f"farmer{suffix}"))
            CoordinatorAssignment.objects.get_or_create(user=account(f"coordinator{suffix}"), apartment=apartment)
        SupplierProfile.objects.get_or_create(
            user=account("farmer-approved"), defaults={"status": SupplierProfile.Status.APPROVED}
        )
        for role in sorted(STAFF_ROLES):
            account(role, role)
        self.stdout.write("Synthetic pilot accounts are ready.")
