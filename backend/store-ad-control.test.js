import test from "node:test";
import assert from "node:assert/strict";
import { evaluateStorePolicies } from "./store-ad-control.js";

const metrics = {
  balance: 300000,
  dailyCap: 300000,
  reservePercent: 5,
  spendToday: 50000,
  currentDailyBudget: 100000,
  orders: 12,
  profitAfterAds: 80000,
  actualRoas: 20,
  targetRoas: 17,
  breakEvenRoas: 10
};

test("evaluates each shop independently and preserves its own identity", () => {
  const results = evaluateStorePolicies([
    { shopId: "1001", storeName: "Toko A", metrics },
    { shopId: "2002", storeName: "Toko B", metrics: { ...metrics, balance: 0 } }
  ]);
  assert.equal(results.length, 2);
  assert.equal(results[0].shopId, "1001");
  assert.equal(results[0].action, "BOOST");
  assert.equal(results[1].shopId, "2002");
  assert.equal(results[1].action, "STOP");
  assert.equal(results[0].executionAllowed, false);
  assert.equal(results[1].executionAllowed, false);
});

test("does not allow one shop's unused budget to affect another shop", () => {
  const results = evaluateStorePolicies([
    { shopId: "1001", metrics },
    { shopId: "2002", metrics: { ...metrics, balance: 1000, dailyCap: 1000 } }
  ]);
  assert.ok(results[1].spendLimit < results[0].spendLimit);
  assert.ok(results[1].proposedDailyBudget <= results[1].spendLimit);
});

test("rejects duplicate or malformed shop identifiers", () => {
  assert.throws(() => evaluateStorePolicies([
    { shopId: "1001", metrics },
    { shopId: "1001", metrics }
  ]), /duplicate shopId/);
  assert.throws(() => evaluateStorePolicies([{ shopId: "shop-a", metrics }]), /shopId/);
});

test("rejects non-array input", () => {
  assert.throws(() => evaluateStorePolicies({}), /array/);
});
