# AI Developer Instructions — AI-Marketing-Engine

## Product scope
- Initial marketplace integration is Shopee only, including Shopee Ads/GMV Max and ROAS. Do not add TikTok Shop, Facebook, Google Ads, or other marketplace integrations to the initial navigation/scope unless the user explicitly requests it.
- Core goal: optimize advertising spend for profitable sales, with user-authorized spending limits and clear explanations for boost/hold/reduce decisions.
- Preserve the existing Android + Web architecture and the backend boundary for Shopee credentials and API calls.
- Do not claim live Shopee Ads functionality until the official API scope, credentials, permissions, and live API tests are confirmed.

## Platform and build
- Android: validate the APK build, package ID, and signature.
- Web: run application smoke tests and verify deployment preview.
- Backend: run syntax checks, regression tests, API tests, and database migration checks.
- Use the existing Vercel/Neon deployment configuration; do not move secrets into the frontend or APK.
- A Vercel deployment marked READY confirms deployment status, not that Shopee OAuth or Ads API is fully operational.

## Coding workflow
1. Inspect README, Android app, web assets, backend, tests, migrations, and current deployment branch.
2. Keep UI, API, and data-model changes consistent.
3. Add regression tests for offline behavior, account recovery, synchronization, store isolation, campaign decisions, budget caps, and ROAS calculations.
4. Run all relevant tests and build the Android artifact before reporting completion.
5. Report exact branch, commit, workflow run, deployment URL/status, test output, and remaining live-integration blockers.

## Security
- Partner keys, access tokens, refresh tokens, APP_API_KEY, and encryption keys must remain server-side and in secret storage.
- Never commit secrets, expose tokens in logs, or include credentials in APK/frontend bundles.
- Keep token encryption and OAuth state validation intact.
- Never make real ad-budget changes or live campaign actions without the user's explicit authorization.
