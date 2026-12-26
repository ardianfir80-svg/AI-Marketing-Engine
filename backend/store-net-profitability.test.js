import test from "node:test";
import assert from "node:assert/strict";
import { buildStoreNetProfitability, buildMultiStoreNetProfitability } from "./store-net-profitability.js";

const budget = {
  balance: 500000,
  dailyCap: 300000,
  reservePercent: 10,
  spendToday: 50000,
  currentDailyBudget: 200000,
  targetRoas: 5
};

test("calculates net store profit while preserving attributed ROAS separately", () => {
  const report = buildStoreNetProfitability({
    shopId: "123",
    sales: { revenue: 1000000, cogsKnown: 370000, units: 10, missingHppLines: 0, hppCoverageComplete: true },
    ads: { spend: 50000, attributedGmv: 300000, actualRoas: 6, orders: 12 },
    fees: { marketplaceFeePercent: 10, otherCosts: 10000, settlementVerified: true },
    budget
  });
  assert.equal(report.profitability.profitAfterAds, 470000);
  assert.equal(report.ads.actualRoas, 6);
  assert.equal(report.ads.blendedStoreRoas, 20);
  assert.equal(report.recommendation.executionAllowed, false);
  assert.equal(report.feeDataStatus, "SETTLEMENT_VERIFIED");
});

test("forces HOLD when any completed sales line has missing HPP", () => {
  const report = buildStoreNetProfitability({
    shopId: "123",
    sales: { revenue: 1000000, cogsKnown: 300000, units: 10, missingHppLines: 2, hppCoverageComplete: false },
    ads: { spend: 50000, attributedGmv: 300000, actualRoas: 6, orders: 12 },
    budget
  });
  assert.equal(report.profitability, null);
  assert.equal(report.recommendation.action, "HOLD");
  assert.ok(report.recommendation.executionBlockers.includes("INCOMPLETE_HPP_DATA"));
});

test("isolates multiple stores and rejects duplicate shop IDs", () => {
  const reports = buildMultiStoreNetProfitability([
    { shopId: "1", sales: { revenue: 100000, cogsKnown: 40000, hppCoverageComplete: true }, ads: { spend: 1000, actualRoas: 3, orders: 2 }, budget },
    { shopId: "2", sales: { revenue: 200000, cogsKnown: 90000, hppCoverageComplete: true }, ads: { spend: 2000, actualRoas: 4, orders: 3 }, budget: { ...budget, dailyCap: 50000 } }
  ]);
  assert.equal(reports[0].shopId, "1");
  assert.equal(reports[1].shopId, "2");
  assert.equal(reports[0].recommendation.spendLimit, 300000);
  assert.equal(reports[1].recommendation.spendLimit, 50000);
  assert.throws(() => buildMultiStoreNetProfitability([
    { shopId: "1" }, { shopId: "1" }
  ]), /duplicate shopId/);
});

test("rejects malformed or negative financial input", () => {
  assert.throws(() => buildStoreNetProfitability({ shopId: "x" }), /shopId/);
  assert.throws(() => buildStoreNetProfitability({
    shopId: "1",
    sales: { revenue: -1, cogsKnown: 0, hppCoverageComplete: true },
    ads: {},
    budget
  }), /sales.revenue/);
});


test("holds budget recommendations while marketplace fees are only estimates", () => {
  const report = buildStoreNetProfitability({
    shopId: "123",
    sales: { revenue: 1000000, cogsKnown: 370000, units: 10, missingHppLines: 0, hppCoverageComplete: true },
    ads: { spend: 50000, attributedGmv: 300000, actualRoas: 6, orders: 12 },
    fees: { marketplaceFeePercent: 10, otherCosts: 10000, settlementVerified: false },
    budget
  });
  assert.equal(report.feeDataStatus, "ESTIMATED_NOT_SETTLED");
  assert.equal(report.recommendation.action, "HOLD");
  assert.ok(report.recommendation.executionBlockers.includes("MARKETPLACE_FEES_NOT_SETTLED"));
  assert.equal(report.recommendation.executionAllowed, false);
});
