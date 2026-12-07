from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("inventory", "0002_stocklot_restricted_at")]

    operations = [
        migrations.AlterField(
            model_name="reservation",
            name="state",
            field=models.CharField(
                choices=[
                    ("active", "Active"), ("released", "Released"),
                    ("consumed", "Consumed"), ("partial", "Partially consumed"),
                ],
                default="active",
                max_length=8,
            ),
        ),
    ]
