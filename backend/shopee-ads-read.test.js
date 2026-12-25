import test from "node:test";
import assert from "node:assert/strict";
import { aggregateCpcDailyPerformance, evaluateShopeeCpcPolicy, validateAdsDateRange } from "./shopee-ads-read.js";

const fixedNow = new Date("2026-12-25T12:00:00Z");

test("accepts a valid multi-day Shopee Ads date range", () => {
  assert.deepEqual(validateAdsDateRange("24-12-2026", "25-12-2026", fixedNow), {
    start_date: "24-12-2026",
    end_date: "25-12-2026"
  });
});

test("rejects same-day, future, too-old and overlong date ranges", () => {
  assert.throws(() => validateAdsDateRange("25-12-2026", "25-12-2026", fixedNow), /earlier than/);
  assert.throws(() => validateAdsDateRange("24-12-2026", "26-12-2026", fixedNow), /future/);
  assert.throws(() => validateAdsDateRange("24-05-2026", "25-12-2026", fixedNow), /6 months/);
  assert.throws(() => validateAdsDateRange("01-11-2026", "02-12-2026", fixedNow), /31 days/);
});

test("rejects malformed and impossible dates", () => {
  assert.throws(() => validateAdsDateRange("2026-12-24", "25-12-2026", fixedNow), /DD-MM-YYYY/);
  assert.throws(() => validateAdsDateRange("31-02-2026", "31-03-2026", fixedNow), /valid calendar date/);
});

test("aggregates daily CPC metrics without mixing store data", () => {
  const result = aggregateCpcDailyPerformance({
    error: "",
    response: [
      { expense: 10000, direct_order: 2, broad_order: 3, direct_item_sold: 2, broad_item_sold: 4, direct_gmv: 50000, broad_gmv: 30000, impression: 1000, clicks: 50 },
      { expense: 5000, direct_order: 1, broad_order: 0, direct_item_sold: 1, broad_item_sold: 0, direct_gmv: 20000, broad_gmv: 0, impression: 500, clicks: 20 }
    ]
  });
  assert.equal(result.expense, 15000);
  assert.equal(result.orders, 6);
  assert.equal(result.itemsSold, 7);
  assert.equal(result.gmv, 100000);
  assert.equal(result.actualRoas, 100000 / 15000);
  assert.equal(result.ctr, 70 / 1500);
  assert.equal(result.costPerOrder, 2500);
  assert.equal(result.currency, "IDR");
});

test("fails closed on malformed Shopee Ads response or negative metrics", () => {
  assert.throws(() => aggregateCpcDailyPerformance({ error: "error_auth" }), /Shopee Ads error/);
  assert.throws(() => aggregateCpcDailyPerformance({ response: "invalid" }), /must be an array/);
  assert.throws(() => aggregateCpcDailyPerformance({ response: [{ expense: -1 }] }), /non-negative/);
});

test("creates an AI proposal using CPC metrics and same-shop profit inputs", () => {
  const result = evaluateShopeeCpcPolicy({
    performance: { expense: 10000, orders: 12, actualRoas: 20 },
    balance: 300000,
    dailyCap: 300000,
    reservePercent: 5,
    currentDailyBudget: 100000,
    targetRoas: 17,
    breakEvenRoas: 10,
    grossProfitBeforeAds: 90000
  });
  assert.equal(result.action, "BOOST");
  assert.equal(result.executionAllowed, false);
  assert.equal(result.proposedDailyBudget, 110000);
});

test("does not create a decision if same-shop margin input is missing", () => {
  assert.throws(() => evaluateShopeeCpcPolicy({
    performance: { expense: 10000, orders: 12, actualRoas: 20 },
    balance: 300000,
    dailyCap: 300000,
    currentDailyBudget: 100000,
    targetRoas: 17,
    breakEvenRoas: 10
  }), /grossProfitBeforeAds/);
});
