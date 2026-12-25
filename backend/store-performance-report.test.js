import test from "node:test";
import assert from "node:assert/strict";
import { buildStorePerformanceReport } from "./store-performance-report.js";

const budget = {
  shopId: "101",
  authorizedDailyCap: 300000,
  availableBalance: 500000,
  reservePercent: 10,
  spendToday: 50000,
  requestedDailyBudget: 250000
};

test("combines sales, HPP, marketplace costs and ads for each shop", () => {
  const [report] = buildStorePerformanceReport([{
    shopId: "101",
    storeName: "Toko Satu",
    periodStart: "2026-12-01",
    periodEnd: "2026-12-25",
    currency: "IDR",
    salesLines: [
      { quantity: 10, unitPrice: 60000, unitCost: 37000 },
      { quantity: 5, unitPrice: 65000, unitCost: 40000, discount: 5000 }
    ],
    fees: { marketplaceFeePercent: 10, otherCosts: 10000 },
    ads: { spend: 50000, attributedRevenue: 300000, reportedRoas: 6 },
    orders: 12,
    budget
  }]);

  assert.equal(report.reporting.sales.revenue, 895000);
  assert.equal(report.reporting.sales.cogs, 570000);
  assert.equal(report.profitability.marketplaceFees, 89500);
  assert.equal(report.profitability.profitAfterAds, 175500);
  assert.equal(report.ads.spend, 50000);
  assert.equal(report.recommendation.executionAllowed, false);
});

test("keeps reports and budgets separate for multiple shops", () => {
  const reports = buildStorePerformanceReport([
    {
      shopId: "101",
      salesLines: [{ quantity: 2, unitPrice: 60000, unitCost: 37000 }],
      ads: { spend: 10000 },
      orders: 5,
      budget
    },
    {
      shopId: "202",
      salesLines: [{ quantity: 1, unitPrice: 50000, unitCost: 42000 }],
      ads: { spend: 2000 },
      orders: 2,
      budget: { ...budget, shopId: "202", authorizedDailyCap: 50000, availableBalance: 30000 }
    }
  ]);

  assert.equal(reports[0].shopId, "101");
  assert.equal(reports[0].profitability.revenue, 120000);
  assert.equal(reports[1].shopId, "202");
  assert.equal(reports[1].profitability.revenue, 50000);
  assert.equal(reports[1].recommendation.spendLimit, 27000);
});

test("rejects duplicate shops and missing sales arrays", () => {
  assert.throws(() => buildStorePerformanceReport([]), undefined);
  assert.throws(() => buildStorePerformanceReport([
    { shopId: "101", salesLines: [], orders: 0, budget },
    { shopId: "101", salesLines: [], orders: 0, budget }
  ]), /duplicate shopId/);
  assert.throws(() => buildStorePerformanceReport([
    { shopId: "101", orders: 0, budget }
  ]), /lines must be an array/);
});
