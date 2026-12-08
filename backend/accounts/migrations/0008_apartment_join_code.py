import accounts.models
from django.db import migrations, models


def issue_codes(apps, schema_editor):
    # Each existing apartment gets its own code; a model default would give them all the same one.
    Apartment = apps.get_model("accounts", "Apartment")
    used = set()
    for apartment in Apartment.objects.only("pk").iterator():
        code = accounts.models.new_join_code()
        while code in used:
            code = accounts.models.new_join_code()
        used.add(code)
        Apartment.objects.filter(pk=apartment.pk).update(join_code=code)


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0007_launch_waitlist"),
    ]

    operations = [
        migrations.AddField(
            model_name="apartment",
            name="join_code",
            field=models.CharField(max_length=8, null=True),
        ),
        migrations.RunPython(issue_codes, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="apartment",
            name="join_code",
            field=models.CharField(default=accounts.models.new_join_code, max_length=8, unique=True),
        ),
    ]
