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
