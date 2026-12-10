from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_is_public_and_does_not_expose_secrets():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "ai-marketing-engine-python",
    }


def test_readiness_reports_missing_configuration_without_values(monkeypatch):
    for name in (
        "DATABASE_URL",
        "APP_API_KEY",
        "TOKEN_ENCRYPTION_KEY",
        "SHOPEE_PARTNER_ID",
        "SHOPEE_PARTNER_KEY",
        "SHOPEE_REDIRECT_URL",
    ):
        monkeypatch.delenv(name, raising=False)

    response = client.get("/api/v1/readiness")
    assert response.status_code == 503
    body = response.json()
    assert body["status"] == "configuration_required"
    assert "SHOPEE_PARTNER_KEY" in body["missing_settings"]
    assert "value" not in body
