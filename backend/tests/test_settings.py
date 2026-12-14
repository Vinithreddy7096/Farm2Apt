import pytest
import os
import subprocess
import sys


def test_missing_app_env_requires_deployment_configuration():
    environment = os.environ.copy()
    environment.pop("APP_ENV", None)
    environment.pop("DJANGO_SECRET_KEY", None)
    result = subprocess.run(
        [sys.executable, "manage.py", "check"],
        env=environment,
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    assert result.returncode != 0
    assert "Set a strong secret key and explicit allowed hosts." in result.stderr


def _deployed_flags(app_env, **overrides):
    """Load settings in a deployed-style environment and report the sandbox integration flags."""
    environment = {key: value for key, value in os.environ.items() if not key.startswith(("SANDBOX_", "SIMULATED_"))}
    environment.update({
        "APP_ENV": app_env,
        "DJANGO_SECRET_KEY": "s" * 64,
        "DJANGO_ALLOWED_HOSTS": "staging.example.test",
        "DATABASE_URL": "postgresql://farm:x@db.example.test/farm?sslmode=verify-full&sslrootcert=/tmp/ca.pem",
        **overrides,
    })
    script = (
        "import django; from django.conf import settings; django.setup(); "
        "print(settings.PAYMENT_SIMULATION_ENABLED, settings.NOTIFICATION_SIMULATION_ENABLED)"
    )
    return subprocess.run(
        [sys.executable, "-c", script], env={**environment, "DJANGO_SETTINGS_MODULE": "config.settings"},
        capture_output=True, text=True, timeout=20, check=False,
    )


def test_staging_sandbox_integrations_are_explicitly_opted_in():
    result = _deployed_flags("staging", SANDBOX_INTEGRATIONS_ENABLED="1", SIMULATED_PAYMENT_WEBHOOK_SECRET="w" * 32)
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == ["True", "True"]
    off = _deployed_flags("staging")
    assert off.returncode == 0, off.stderr
    assert off.stdout.split() == ["False", "False"]


def test_production_never_enables_sandbox_integrations():
    result = _deployed_flags("production", SANDBOX_INTEGRATIONS_ENABLED="1", SIMULATED_PAYMENT_WEBHOOK_SECRET="w" * 32)
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == ["False", "False"]


def test_staging_sandbox_requires_a_dedicated_webhook_secret():
    result = _deployed_flags("staging", SANDBOX_INTEGRATIONS_ENABLED="1", SIMULATED_PAYMENT_WEBHOOK_SECRET="short")
    assert result.returncode != 0
    assert "SIMULATED_PAYMENT_WEBHOOK_SECRET" in result.stderr


@pytest.mark.parametrize(("app_env", "key", "webhook", "message"), [
    ("staging", "rzp_live_abc123", "w" * 32, "Only production may use Razorpay live keys."),
    ("production", "rzp_test_abc123", "w" * 32, "Production must not use Razorpay test keys."),
    ("staging", "rzp_test_abc123", "short", "RAZORPAY_WEBHOOK_SECRET of at least 16"),
])
def test_razorpay_keys_match_the_environment(app_env, key, webhook, message):
    result = _deployed_flags(app_env, RAZORPAY_KEY_ID=key, RAZORPAY_KEY_SECRET="secret", RAZORPAY_WEBHOOK_SECRET=webhook)
    assert result.returncode != 0
    assert message in result.stderr


def test_razorpay_test_keys_load_in_staging():
    result = _deployed_flags("staging", RAZORPAY_KEY_ID="rzp_test_abc123", RAZORPAY_KEY_SECRET="secret",
                             RAZORPAY_WEBHOOK_SECRET="w" * 32)
    assert result.returncode == 0, result.stderr
