const finiteNonNegative = (value, field) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new TypeError(`${field} must be a finite non-negative number`);
  }
  return number;
};

const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Calculate contribution profit and break-even ROAS from one shop's
 * aggregated sales period. All money inputs must use the same currency.
 *
 * revenue is recognized sales after seller discounts, before marketplace
 * fees. cogs is total cost of goods sold for the same orders. Do not include
 * adsSpend in otherCosts; it is subtracted separately to avoid double counting.
 */
export function calculateAdProfitability(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("input must be an object");
  }

  const revenue = finiteNonNegative(input.revenue, "revenue");
  const cogs = finiteNonNegative(input.cogs, "cogs");
  const marketplaceFeePercent = finiteNonNegative(input.marketplaceFeePercent ?? 0, "marketplaceFeePercent");
  if (marketplaceFeePercent > 100) {
    throw new RangeError("marketplaceFeePercent must not exceed 100");
  }
  const marketplaceFixedFees = finiteNonNegative(input.marketplaceFixedFees ?? 0, "marketplaceFixedFees");
  const shippingSubsidy = finiteNonNegative(input.shippingSubsidy ?? 0, "shippingSubsidy");
  const otherCosts = finiteNonNegative(input.otherCosts ?? 0, "otherCosts");
  const adsSpend = finiteNonNegative(input.adsSpend ?? 0, "adsSpend");

  const percentageFees = revenue * marketplaceFeePercent / 100;
  const marketplaceFees = percentageFees + marketplaceFixedFees;
  const totalNonAdsCosts = cogs + marketplaceFees + shippingSubsidy + otherCosts;
  const profitBeforeAds = revenue - totalNonAdsCosts;
  const profitAfterAds = profitBeforeAds - adsSpend;
  const actualRoas = adsSpend > 0 ? revenue / adsSpend : null;
  const breakEvenRoas = profitBeforeAds > 0 ? revenue / profitBeforeAds : null;

  return {
    revenue: roundMoney(revenue),
    cogs: roundMoney(cogs),
    marketplaceFees: roundMoney(marketplaceFees),
    shippingSubsidy: roundMoney(shippingSubsidy),
    otherCosts: roundMoney(otherCosts),
    adsSpend: roundMoney(adsSpend),
    totalNonAdsCosts: roundMoney(totalNonAdsCosts),
    profitBeforeAds: roundMoney(profitBeforeAds),
    profitAfterAds: roundMoney(profitAfterAds),
    actualRoas: actualRoas === null ? null : roundMoney(actualRoas),
    breakEvenRoas: breakEvenRoas === null ? null : roundMoney(breakEvenRoas),
    profitableBeforeAds: profitBeforeAds > 0,
    profitableAfterAds: profitAfterAds > 0
  };
}
