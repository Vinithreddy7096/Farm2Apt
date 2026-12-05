import pytest
from django.db import OperationalError, connection


@pytest.mark.django_db
def test_health_uses_postgres(client):
    assert connection.vendor == "postgresql"
    response = client.get("/api/v1/health/")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_health_returns_503_on_database_error(client, monkeypatch):
    def unavailable(*args, **kwargs):
        raise OperationalError("private connection details")

    monkeypatch.setattr(connection, "cursor", unavailable)
    response = client.get("/api/v1/health/")
    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}
