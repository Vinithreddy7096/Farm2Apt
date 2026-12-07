from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("accounts", "0004_user_auth0_sub")]

    operations = [
        migrations.AddField(
            model_name="apartment",
            name="pilot_approved",
            field=models.BooleanField(default=False),
        ),
    ]
