import test from "node:test";
import assert from "node:assert/strict";
import { canExecuteLiveAction, evaluateAdPolicy } from "./ad-control-policy.js";

const healthy = {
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

test("holds when order sample is too small", () => {
  const result = evaluateAdPolicy({ ...healthy, orders: 4 });
  assert.equal(result.action, "HOLD");
  assert.equal(result.executionAllowed, false);
});

test("stops when the safe daily cap is exhausted", () => {
  const result = evaluateAdPolicy({ ...healthy, spendToday: 300000 });
  assert.equal(result.action, "STOP");
  assert.equal(result.proposedDailyBudget, 0);
});

test("reduces budget when profit after ads is negative", () => {
  const result = evaluateAdPolicy({ ...healthy, profitAfterAds: -1 });
  assert.equal(result.action, "REDUCE");
  assert.equal(result.proposedDailyBudget, 80000);
});

test("reduces budget when ROAS is below break-even", () => {
  const result = evaluateAdPolicy({ ...healthy, actualRoas: 8 });
  assert.equal(result.action, "REDUCE");
});

test("boosts by no more than ten percent and never exceeds the safe cap", () => {
  const result = evaluateAdPolicy(healthy);
  assert.equal(result.action, "BOOST");
  assert.equal(result.proposedDailyBudget, 110000);
  assert.ok(result.proposedDailyBudget <= result.spendLimit);
});

test("blocks live execution unless every authorization and safety gate passes", () => {
  const blocked = canExecuteLiveAction({
    mode: "AUTO",
    liveApiReady: false,
    adsPermission: true,
    ownerAutoApproval: true,
    budgetWithinCap: true
  });
  assert.equal(blocked.allowed, false);
  assert.deepEqual(blocked.blockers, ["liveApiReady"]);

  const allowed = canExecuteLiveAction({
    mode: "AUTO",
    liveApiReady: true,
    adsPermission: true,
    ownerAutoApproval: true,
    budgetWithinCap: true
  });
  assert.equal(allowed.allowed, true);
  assert.deepEqual(allowed.blockers, []);
});

test("holds when break-even ROAS is missing", () => {
  const result = evaluateAdPolicy({ ...healthy, breakEvenRoas: 0 });
  assert.equal(result.action, "HOLD");
});

test("caps a boost at the authorized daily limit", () => {
  const result = evaluateAdPolicy({ ...healthy, currentDailyBudget: 280000 });
  assert.equal(result.action, "BOOST");
  assert.equal(result.proposedDailyBudget, 285000);
  assert.ok(result.proposedDailyBudget <= result.spendLimit);
});

test("rejects invalid financial inputs", () => {
  assert.throws(() => evaluateAdPolicy({ ...healthy, balance: -1 }), /balance/);
  assert.throws(() => evaluateAdPolicy({ ...healthy, profitAfterAds: Number.NaN }), /profitAfterAds/);
});
