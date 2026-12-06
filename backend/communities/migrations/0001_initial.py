import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True

    dependencies = [("accounts", "0005_apartment_pilot_approved")]

    operations = [
        migrations.CreateModel(
            name="DeliveryWindow",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("starts_at", models.DateTimeField()),
                ("ends_at", models.DateTimeField()),
                ("delivery_fee_paise", models.PositiveIntegerField(default=0)),
                ("active", models.BooleanField(default=True)),
                ("apartment", models.ForeignKey(
                    on_delete=django.db.models.deletion.PROTECT,
                    related_name="delivery_windows",
                    to="accounts.apartment",
                )),
            ],
            options={
                "ordering": ("starts_at", "id"),
                "indexes": [models.Index(fields=["apartment", "starts_at"], name="delivery_apartment_start_idx")],
                "constraints": [models.CheckConstraint(
                    condition=models.Q(ends_at__gt=models.F("starts_at")), name="delivery_window_ends_after_start",
                )],
            },
        ),
    ]
