# Python backend (migration foundation)

This FastAPI service is the target Python backend for AI Marketing Engine.
The existing Node/Vercel backend is intentionally retained while API parity,
Shopee OAuth regression coverage, database migration compatibility, and
deployment checks are completed. Do not switch production traffic yet.

## Local run
```bash
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload
pytest -q
```

## Endpoints
- `GET /health`: process liveness only.
- `GET /api/v1/readiness`: reports which required environment variable names
  are missing. It never returns secret values.

## Required production configuration
`DATABASE_URL`, `APP_API_KEY`, `TOKEN_ENCRYPTION_KEY`,
`SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY`, and `SHOPEE_REDIRECT_URL`.

Keep all credentials in deployment secret storage. Never commit a real `.env`.
The production cutover is blocked until feature parity and live OAuth tests pass.
