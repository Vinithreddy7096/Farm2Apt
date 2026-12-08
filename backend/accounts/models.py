from django.contrib.auth.models import AbstractUser
from django.conf import settings
from django.db import models


class User(AbstractUser):
    auth0_sub = models.CharField(max_length=255, unique=True, null=True, blank=True)


class Apartment(models.Model):
    name = models.CharField(max_length=160)
    pilot_approved = models.BooleanField(default=False)
    locality = models.CharField(max_length=120, blank=True)
    city = models.CharField(max_length=60, blank=True)
    pin_code = models.CharField(max_length=6, blank=True)
    towers = models.JSONField(default=list, blank=True)
    # Shown as "launching soon" on the public availability checker until pilot approval.
    launch_listed = models.BooleanField(default=False)


class ApartmentMembership(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    apartment = models.ForeignKey(Apartment, on_delete=models.CASCADE)
    active = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "apartment"], name="unique_membership")
        ]


class CoordinatorAssignment(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    apartment = models.ForeignKey(Apartment, on_delete=models.CASCADE)
    active = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "apartment"], name="unique_assignment")
        ]


class SupplierProfile(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        SUSPENDED = "suspended", "Suspended"

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    active = models.BooleanField(default=True)
    status = models.CharField(max_length=9, choices=Status, default=Status.PENDING)
