from __future__ import annotations

import os
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from app.integration import router as integration_router

app = FastAPI(
    title="AI Marketing Engine Python API",
    version="0.1.0",
    docs_url="/api/docs",
    redoc_url=None,
)

REQUIRED_SETTINGS = (
    "DATABASE_URL",
    "APP_API_KEY",
    "TOKEN_ENCRYPTION_KEY",
    "SHOPEE_PARTNER_ID",
    "SHOPEE_PARTNER_KEY",
    "SHOPEE_REDIRECT_URL",
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "ai-marketing-engine-python"}


@app.get("/api/v1/readiness")
def readiness():
    missing = [name for name in REQUIRED_SETTINGS if not os.getenv(name)]
    payload = {
        "status": "ready" if not missing else "configuration_required",
        "service": "ai-marketing-engine-python",
        "missing_settings": missing,
    }
    return JSONResponse(status_code=200 if not missing else 503, content=payload)


app.include_router(integration_router)
