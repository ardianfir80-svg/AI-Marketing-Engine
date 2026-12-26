import test from "node:test";
import assert from "node:assert/strict";
import { calculateAdProfitability } from "./ad-profitability.js";

test("calculates marketplace fees, profit and break-even ROAS", () => {
  const result = calculateAdProfitability({
    revenue: 100000,
    cogs: 37000,
    marketplaceFeePercent: 8,
    marketplaceFixedFees: 1000,
    shippingSubsidy: 2000,
    otherCosts: 1000,
    adsSpend: 10000
  });

  assert.equal(result.marketplaceFees, 9000);
  assert.equal(result.totalNonAdsCosts, 49000);
  assert.equal(result.profitBeforeAds, 51000);
  assert.equal(result.profitAfterAds, 41000);
  assert.equal(result.actualRoas, 10);
  assert.equal(result.breakEvenRoas, 1.96);
  assert.equal(result.profitableAfterAds, true);
});

test("returns null break-even ROAS when the product loses money before ads", () => {
  const result = calculateAdProfitability({
    revenue: 50000,
    cogs: 45000,
    marketplaceFeePercent: 10,
    adsSpend: 100
  });

  assert.equal(result.profitBeforeAds, 0);
  assert.equal(result.breakEvenRoas, null);
  assert.equal(result.profitableBeforeAds, false);
  assert.equal(result.profitableAfterAds, false);
});

test("returns null actual ROAS when no ads were spent", () => {
  const result = calculateAdProfitability({
    revenue: 100000,
    cogs: 40000
  });
  assert.equal(result.actualRoas, null);
});

test("rejects invalid costs and fee percentages", () => {
  assert.throws(() => calculateAdProfitability({ revenue: -1, cogs: 0 }), /revenue/);
  assert.throws(() => calculateAdProfitability({ revenue: 100, cogs: 0, marketplaceFeePercent: 101 }), /must not exceed/);
  assert.throws(() => calculateAdProfitability({ revenue: 100, cogs: 0, adsSpend: Infinity }), /adsSpend/);
});
