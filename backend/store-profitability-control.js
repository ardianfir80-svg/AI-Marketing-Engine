import { calculateAdProfitability } from "./ad-profitability.js";
import { evaluateAdPolicy } from "./ad-control-policy.js";

/**
 * Build a recommendation for one shop from that shop's sales, cost and ads
 * aggregates. The caller must provide a consistent date range and currency.
 * This remains recommendation-only; executionAllowed is always false.
 */
export function evaluateStoreProfitability(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("input must be an object");
  }

  const shopId = String(input.shopId ?? "").trim();
  if (!/^\d+$/.test(shopId)) throw new TypeError("shopId must contain digits only");

  const profitability = calculateAdProfitability(input.financials);
  const policy = evaluateAdPolicy({
    ...input.budget,
    orders: input.orders,
    actualRoas: profitability.actualRoas ?? 0,
    profitAfterAds: profitability.profitAfterAds,
    breakEvenRoas: profitability.breakEvenRoas ?? 0
  });

  return {
    shopId,
    storeName: String(input.storeName ?? shopId).slice(0, 120),
    profitability,
    recommendation: {
      action: policy.action,
      proposedDailyBudget: policy.proposedDailyBudget,
      spendLimit: policy.spendLimit,
      remainingToday: policy.remainingToday,
      reason: policy.reason,
      executionAllowed: false,
      executionBlockers: ["LIVE_EXECUTION_NOT_IMPLEMENTED", ...policy.executionBlockers]
    }
  };
}

/** Evaluate multiple stores without ever pooling their financials or budgets. */
export function evaluateStoresProfitability(stores) {
  if (!Array.isArray(stores)) throw new TypeError("stores must be an array");
  const seen = new Set();
  return stores.map((store) => {
    if (!store || typeof store !== "object" || Array.isArray(store)) {
      throw new TypeError("each store must be an object");
    }
    const id = String(store.shopId ?? "").trim();
    if (!/^\d+$/.test(id)) throw new TypeError("shopId must contain digits only");
    if (seen.has(id)) throw new TypeError("duplicate shopId");
    seen.add(id);
    return evaluateStoreProfitability(store);
  });
}
