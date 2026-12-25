import test from "node:test";
import assert from "node:assert/strict";
import { evaluateStoreProfitability, evaluateStoresProfitability } from "./store-profitability-control.js";

const sample = (shopId, overrides = {}) => ({
  shopId,
  storeName: `Shop ${shopId}`,
  orders: 20,
  budget: {
    balance: 500000,
    dailyCap: 300000,
    reservePercent: 10,
    spendToday: 10000,
    currentDailyBudget: 50000,
    targetRoas: 5
  },
  financials: {
    revenue: 1000000,
    cogs: 370000,
    marketplaceFeePercent: 8,
    marketplaceFixedFees: 10000,
    shippingSubsidy: 10000,
    otherCosts: 10000,
    adsSpend: 50000
  },
  ...overrides
});

test("uses per-shop cost and ad data to produce a profit-aware recommendation", () => {
  const result = evaluateStoreProfitability(sample("12345"));
  assert.equal(result.profitability.profitAfterAds, 470000);
  assert.equal(result.profitability.actualRoas, 20);
  assert.equal(result.profitability.breakEvenRoas, 2.11);
  assert.equal(result.recommendation.action, "BOOST");
  assert.equal(result.recommendation.executionAllowed, false);
});

test("keeps shop balances and profitability isolated", () => {
  const results = evaluateStoresProfitability([
    sample("12345"),
    sample("67890", { financials: { revenue: 100000, cogs: 95000, adsSpend: 20000 } })
  ]);
  assert.equal(results.length, 2);
  assert.equal(results[0].shopId, "12345");
  assert.equal(results[1].shopId, "67890");
  assert.equal(results[0].recommendation.action, "BOOST");
  assert.equal(results[1].recommendation.action, "REDUCE");
  assert.equal(results[0].recommendation.executionAllowed, false);
  assert.equal(results[1].recommendation.executionAllowed, false);
});

test("rejects duplicate and malformed shop IDs", () => {
  assert.throws(() => evaluateStoresProfitability([sample("123"), sample("123")]), /duplicate/);
  assert.throws(() => evaluateStoreProfitability(sample("abc")), /digits only/);
});

test("holds when the financial data has no positive break-even basis", () => {
  const result = evaluateStoreProfitability(sample("555", {
    financials: { revenue: 100000, cogs: 110000, adsSpend: 1000 }
  }));
  assert.equal(result.profitability.breakEvenRoas, null);
  assert.equal(result.recommendation.action, "HOLD");
});
