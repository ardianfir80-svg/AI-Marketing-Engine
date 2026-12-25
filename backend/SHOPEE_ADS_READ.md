# Shopee Ads read-only integration

The backend exposes two authenticated, read-only endpoints. Both require the app API key as a Bearer token and a shop that has completed Shopee OAuth.

- `GET /api/shopee/ads/balance?shop_id=<shop_id>` reads the shop's Shopee Ads credit balance.
- `GET /api/shopee/ads/daily-performance?shop_id=<shop_id>&start_date=DD-MM-YYYY&end_date=DD-MM-YYYY` reads shop-level CPC daily performance and returns both Shopee's daily rows and a normalized summary.

The daily performance endpoint enforces Shopee's documented date rules: start and end must differ, end cannot be in the future, start must be within the last six months, and a request cannot exceed 31 inclusive days. Same-day reporting requires the hourly performance API and is intentionally not accepted by this endpoint.

The normalized summary aggregates CPC spend, direct and broad orders/items/GMV, impressions and clicks. It derives aggregate ROAS as total GMV divided by total expense, CTR as clicks divided by impressions, and cost per order as expense divided by orders. CPC reporting does not include GMS campaign performance.

The pure AI policy adapter requires gross profit before ads from the same shop's order, cost-of-goods and fee records. If that margin input is absent, it refuses to produce a decision. Proposals always keep `executionAllowed: false`; no endpoint in this integration mutates Shopee campaigns, bids or budgets.

Each shop must be evaluated with its own balance, cap, reserve, spend, sales and margin. Never pool credit or budgets across shops.
