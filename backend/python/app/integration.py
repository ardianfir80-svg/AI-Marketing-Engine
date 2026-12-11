from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import time

from fastapi import APIRouter, HTTPException, Request

router = APIRouter(prefix="/api/v1/integration", tags=["service-integration"])
_SERVICE_ID = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$")


@router.post("/handshake")
async def handshake(request: Request):
    """Authenticate a server-to-server handshake using a per-caller HMAC secret."""
    caller = request.headers.get("x-service-id", "")
    timestamp = request.headers.get("x-timestamp", "")
    signature = request.headers.get("x-signature", "")

    if not _SERVICE_ID.fullmatch(caller):
        raise HTTPException(status_code=401, detail="Invalid service identity")
    try:
        sent_at = int(timestamp)
    except (TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid request timestamp")
    if abs(int(time.time()) - sent_at) > 60:
        raise HTTPException(status_code=401, detail="Request timestamp expired")

    secret_name = "INTEGRATION_SECRET_" + caller.upper().replace("-", "_")
    secret = os.getenv(secret_name, "")
    if len(secret) < 32:
        raise HTTPException(status_code=503, detail="Caller integration secret is not configured")

    body = await request.body()
    if len(body) > 16_384:
        raise HTTPException(status_code=413, detail="Handshake payload too large")
    signed = timestamp.encode("ascii") + b"." + body
    expected = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature.lower()):
        raise HTTPException(status_code=401, detail="Invalid request signature")

    try:
        payload = json.loads(body or b"{}")
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise HTTPException(status_code=400, detail="Invalid JSON payload")
    if not isinstance(payload, dict) or payload.get("protocol_version") != 1:
        raise HTTPException(status_code=400, detail="Unsupported integration protocol")

    return {
        "accepted": True,
        "protocol_version": 1,
        "service": os.getenv("SERVICE_ID", "service"),
        "peer": caller,
        "message": "Authenticated handshake successful",
    }
