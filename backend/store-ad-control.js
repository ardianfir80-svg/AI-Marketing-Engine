import { evaluateAdPolicy } from "./ad-control-policy.js";

/**
 * Evaluate each connected shop independently.
 * No balance, cap, spend, or performance metric is shared between shops.
 */
export function evaluateStorePolicies(stores) {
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

    const policy = evaluateAdPolicy(store.metrics);
    return {
      shopId,
      storeName: String(store.storeName ?? shopId).slice(0, 120),
      action: policy.action,
      proposedDailyBudget: policy.proposedDailyBudget,
      spendLimit: policy.spendLimit,
      remainingToday: policy.remainingToday,
      executionAllowed: false,
      reason: policy.reason
    };
  });
}
