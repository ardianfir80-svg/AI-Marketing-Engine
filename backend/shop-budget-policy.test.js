import test from "node:test";
import assert from "node:assert/strict";
import { evaluateShopBudget } from "./shop-budget-policy.js";

const base = {
  shopId: "123456789",
  authorizedDailyCap: 300000,
  availableBalance: 400000,
  reservePercent: 10,
  spendToday: 50000,
  requestedDailyBudget: 250000
};

test("allows a budget within this shop's cap and protected balance", () => {
  const result = evaluateShopBudget(base);
  assert.equal(result.allowed, true);
  assert.deepEqual(result.blockers, []);
  assert.equal(result.safeDailyLimit, 300000);
  assert.equal(result.remainingSpend, 250000);
});

test("blocks a budget above the shop's authorized cap", () => {
  const result = evaluateShopBudget({ ...base, requestedDailyBudget: 300001 });
  assert.equal(result.allowed, false);
  assert.ok(result.blockers.includes("ABOVE_AUTHORIZED_CAP"));
});

test("protects the configured balance reserve", () => {
  const result = evaluateShopBudget({ ...base, availableBalance: 200000, requestedDailyBudget: 190001 });
  assert.equal(result.allowed, false);
  assert.ok(result.blockers.includes("INSUFFICIENT_BALANCE_AFTER_RESERVE"));
});

test("does not pool balances or caps across shop IDs", () => {
  const first = evaluateShopBudget({ ...base, shopId: "111", authorizedDailyCap: 100000 });
  const second = evaluateShopBudget({ ...base, shopId: "222", authorizedDailyCap: 500000 });
  assert.equal(first.safeDailyLimit, 100000);
  assert.equal(second.safeDailyLimit, 360000);
  assert.notEqual(first.shopId, second.shopId);
});

test("blocks new budget when today's safe spend limit is exhausted", () => {
  const result = evaluateShopBudget({ ...base, spendToday: 300000 });
  assert.equal(result.allowed, false);
  assert.ok(result.blockers.includes("DAILY_SPEND_LIMIT_REACHED"));
});

test("rejects invalid shop IDs and reserve percentages", () => {
  assert.throws(() => evaluateShopBudget({ ...base, shopId: "shop-a" }), /shopId/);
  assert.throws(() => evaluateShopBudget({ ...base, reservePercent: 101 }), /reservePercent/);
});
