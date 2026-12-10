# Cross-application integration contract

This repository participates in the Ardian application ecosystem using protocol v1.

## Service identities
- `multi-pos-pro`: product, inventory, order and operational source of truth.
- `ai-marketing-engine`: marketing content and campaign workflows.
- `multi-live-studio`: publishing/live workflow orchestration.
- `aplikasi-pertama`: Android client; it must call APIs through authenticated user sessions, never hold server secrets.

## Server-to-server handshake
`POST /api/v1/integration/handshake` accepts a JSON body such as
`{"protocol_version":1}` and requires:
- `X-Service-Id`: caller identity, lowercase kebab-case.
- `X-Timestamp`: Unix seconds, within 60 seconds of server time.
- `X-Signature`: lowercase/uppercase hex HMAC-SHA256 of
  `<timestamp>.<exact raw request body>`, using the receiver's per-caller secret.

Configure a distinct secret on each receiving service as
`INTEGRATION_SECRET_<CALLER_ID_IN_UPPERCASE_WITH_UNDERSCORES>`.
Use at least 32 random characters, store it only in server-side secret storage,
and configure `SERVICE_ID` on each service. Never put these secrets in Android,
web clients, source control, logs, or ChatGPT messages.

The handshake authenticates service identity only. It does not grant data access,
authorize business actions, or move production traffic. Data endpoints must be
added with explicit scopes, ownership rules, audit records, idempotency, and tests
before any cross-service data synchronization is enabled.

## Migration boundary
Existing production Node/Vercel and Cloudflare Worker services remain active.
Python services are integration targets until feature parity, database compatibility,
OAuth regression tests, deployment, and end-to-end authorization are verified.
