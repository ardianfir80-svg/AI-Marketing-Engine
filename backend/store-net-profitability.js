import { calculateAdProfitability } from "./ad-profitability.js";
import { evaluateAdPolicy } from "./ad-control-policy.js";

const nonNegative = (value, field) => {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number) || number < 0) throw new TypeError(`${field} must be non-negative`);
  return number;
};

/**
 * Build a store-level net-profit report using completed order totals and
 * same-period Shopee CPC spend. Ad-attributed ROAS is kept distinct from
 * blended store revenue / ad spend. Missing HPP blocks positive automation.
 */
export function buildStoreNetProfitability(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("input must be an object");
  }
  const shopId = String(input.shopId ?? "").trim();
  if (!/^\d+$/.test(shopId)) throw new TypeError("shopId must contain digits only");

  const sales = input.sales;
  const ads = input.ads;
  const fees = input.fees ?? {};
  const budget = input.budget;
  if (!sales || !ads || !budget) throw new TypeError("sales, ads and budget are required");

  const revenue = nonNegative(sales.revenue, "sales.revenue");
  const cogsKnown = nonNegative(sales.cogsKnown, "sales.cogsKnown");
  const adsSpend = nonNegative(ads.spend, "ads.spend");
  const attributedRoas = nonNegative(ads.actualRoas ?? 0, "ads.actualRoas");
  const adOrders = nonNegative(ads.orders ?? 0, "ads.orders");
  const hppComplete = sales.hppCoverageComplete === true;
  const feesVerified = fees.settlementVerified === true;

  const profitability = hppComplete
    ? calculateAdProfitability({
        revenue,
        cogs: cogsKnown,
        marketplaceFeePercent: fees.marketplaceFeePercent ?? 0,
        marketplaceFixedFees: fees.marketplaceFixedFees ?? 0,
        shippingSubsidy: fees.shippingSubsidy ?? 0,
        otherCosts: fees.otherCosts ?? 0,
        adsSpend
      })
    : null;

  const policy = hppComplete
    ? evaluateAdPolicy({
        ...budget,
        orders: adOrders,
        actualRoas: attributedRoas,
        profitAfterAds: profitability.profitAfterAds,
        breakEvenRoas: profitability.breakEvenRoas ?? 0
      })
    : {
        action: "HOLD",
        proposedDailyBudget: Math.min(nonNegative(budget.currentDailyBudget ?? 0, "budget.currentDailyBudget"),
          nonNegative(budget.dailyCap ?? 0, "budget.dailyCap")),
        spendLimit: Math.floor(Math.min(nonNegative(budget.dailyCap ?? 0, "budget.dailyCap"),
          nonNegative(budget.balance ?? 0, "budget.balance") * (1 - Math.min(100, nonNegative(budget.reservePercent ?? 0, "budget.reservePercent")) / 100))),
        remainingToday: null,
        reason: "HPP belum lengkap; AI tidak boleh menaikkan atau menurunkan anggaran berdasarkan laba yang belum akurat.",
        executionAllowed: false,
        executionBlockers: ["INCOMPLETE_HPP_DATA", "LIVE_EXECUTION_NOT_IMPLEMENTED"]
      };

  const safePolicy = !feesVerified && hppComplete
    ? {
        ...policy,
        action: "HOLD",
        proposedDailyBudget: Math.min(
          nonNegative(budget.currentDailyBudget ?? 0, "budget.currentDailyBudget"),
          nonNegative(budget.dailyCap ?? 0, "budget.dailyCap")
        ),
        reason: "Biaya marketplace belum diverifikasi dari settlement; rekomendasi perubahan anggaran ditahan.",
        executionAllowed: false,
        executionBlockers: [...(policy.executionBlockers || []), "MARKETPLACE_FEES_NOT_SETTLED"]
      }
    : policy;

  return {
    shopId,
    currency: String(input.currency ?? "IDR").toUpperCase(),
    hppCoverageComplete: hppComplete,
    feeDataStatus: feesVerified ? "SETTLEMENT_VERIFIED" : "ESTIMATED_NOT_SETTLED",
    sales: {
      revenue,
      cogsKnown,
      units: nonNegative(sales.units ?? 0, "sales.units"),
      missingHppLines: nonNegative(sales.missingHppLines ?? 0, "sales.missingHppLines")
    },
    ads: {
      spend: adsSpend,
      attributedGmv: nonNegative(ads.attributedGmv ?? 0, "ads.attributedGmv"),
      attributedOrders: adOrders,
      actualRoas: attributedRoas,
      blendedStoreRoas: adsSpend > 0 ? Math.round((revenue / adsSpend) * 100) / 100 : null
    },
    profitability,
    recommendation: {
      action: safePolicy.action,
      proposedDailyBudget: safePolicy.proposedDailyBudget,
      spendLimit: safePolicy.spendLimit,
      remainingToday: safePolicy.remainingToday ?? null,
      reason: safePolicy.reason,
      executionAllowed: false,
      executionBlockers: [...(safePolicy.executionBlockers || []), "LIVE_EXECUTION_NOT_IMPLEMENTED"]
    }
  };
}

/** Build isolated reports; duplicate or malformed shop IDs are rejected. */
export function buildMultiStoreNetProfitability(stores) {
  if (!Array.isArray(stores)) throw new TypeError("stores must be an array");
  const seen = new Set();
  for (const store of stores) {
    if (!store || typeof store !== "object" || Array.isArray(store)) {
      throw new TypeError("each store must be an object");
    }
    const id = String(store.shopId ?? "").trim();
    if (!/^\\d+$/.test(id)) throw new TypeError("shopId must contain digits only");
    if (seen.has(id)) throw new TypeError("duplicate shopId");
    seen.add(id);
  }
  return stores.map(store => buildStoreNetProfitability(store));
}
