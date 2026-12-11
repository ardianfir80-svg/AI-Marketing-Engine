import hashlib
import hmac
import json
import time

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_integration_handshake_accepts_valid_hmac(monkeypatch):
    secret = "test-only-secret-with-at-least-32-characters"
    monkeypatch.setenv("INTEGRATION_SECRET_MULTI_POS_PRO", secret)
    monkeypatch.setenv("SERVICE_ID", "ai-marketing-engine")
    timestamp = str(int(time.time()))
    body = json.dumps({"protocol_version": 1}, separators=(",", ":")).encode()
    signature = hmac.new(
        secret.encode(), timestamp.encode() + b"." + body, hashlib.sha256
    ).hexdigest()

    response = client.post(
        "/api/v1/integration/handshake",
        content=body,
        headers={
            "content-type": "application/json",
            "x-service-id": "multi-pos-pro",
            "x-timestamp": timestamp,
            "x-signature": signature,
        },
    )

    assert response.status_code == 200
    assert response.json()["accepted"] is True
    assert response.json()["peer"] == "multi-pos-pro"


def test_integration_handshake_rejects_invalid_signature(monkeypatch):
    monkeypatch.setenv(
        "INTEGRATION_SECRET_MULTI_POS_PRO",
        "test-only-secret-with-at-least-32-characters",
    )
    response = client.post(
        "/api/v1/integration/handshake",
        json={"protocol_version": 1},
        headers={
            "x-service-id": "multi-pos-pro",
            "x-timestamp": str(int(time.time())),
            "x-signature": "0" * 64,
        },
    )
    assert response.status_code == 401
