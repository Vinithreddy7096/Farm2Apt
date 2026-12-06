from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0003_supplierprofile_status"),
    ]

    operations = [
        migrations.AddField(
            model_name="user",
            name="auth0_sub",
            field=models.CharField(blank=True, max_length=255, null=True, unique=True),
        ),
    ]
