import { aggregateStoreSales } from "./store-sales-aggregation.js";
import { evaluateStoreProfitability } from "./store-profitability-control.js";

/**
 * Build one profitability and ad-policy report per store.
 *
 * Input is intentionally explicit: the caller must load sales lines, fees,
 * ad metrics and budget for the same shop and reporting period. This module
 * does not fetch marketplace data or execute ad changes.
 */
export function buildStorePerformanceReport(stores) {
  if (!Array.isArray(stores)) throw new TypeError("stores must be an array");
  const seen = new Set();

  return stores.map((store) => {
    if (!store || typeof store !== "object" || Array.isArray(store)) {
      throw new TypeError("each store must be an object");
    }

    const shopId = String(store.shopId ?? "").trim();
    if (!/^\d+$/.test(shopId)) throw new TypeError("shopId must contain digits only");
    if (seen.has(shopId)) throw new TypeError("duplicate shopId");
    seen.add(shopId);

    const sales = aggregateStoreSales(store.salesLines);
    const ads = store.ads ?? {};
    const fees = store.fees ?? {};

    const evaluation = evaluateStoreProfitability({
      shopId,
      storeName: store.storeName,
      orders: store.orders,
      budget: store.budget,
      financials: {
        revenue: sales.revenue,
        cogs: sales.cogs,
        marketplaceFeePercent: fees.marketplaceFeePercent ?? 0,
        marketplaceFixedFees: fees.marketplaceFixedFees ?? 0,
        shippingSubsidy: fees.shippingSubsidy ?? 0,
        otherCosts: fees.otherCosts ?? 0,
        adsSpend: ads.spend ?? 0
      }
    });

    return {
      ...evaluation,
      reporting: {
        periodStart: store.periodStart ?? null,
        periodEnd: store.periodEnd ?? null,
        currency: store.currency ?? "IDR",
        sales
      },
      ads: {
        spend: evaluation.profitability.adsSpend,
        attributedRevenue: ads.attributedRevenue ?? null,
        reportedRoas: ads.reportedRoas ?? null
      }
    };
  });
}
