import test from "node:test";
import assert from "node:assert/strict";
import { aggregateStoreSales, aggregateSalesByShop } from "./store-sales-aggregation.js";

test("aggregates revenue, discounts, quantity and COGS", () => {
  const result = aggregateStoreSales([
    { quantity: 2, unitPrice: 60000, unitCost: 37000, discount: 5000 },
    { quantity: 1, unitPrice: 65000, unitCost: 40000 }
  ]);
  assert.equal(result.lineCount, 2);
  assert.equal(result.quantity, 3);
  assert.equal(result.revenue, 180000);
  assert.equal(result.cogs, 114000);
  assert.equal(result.grossProfitBeforeFeesAndAds, 66000);
  assert.equal(result.averageSellingPrice, 60000);
});

test("keeps each shop's sales and costs separate", () => {
  const result = aggregateSalesByShop([
    { shopId: "100", quantity: 2, unitPrice: 60000, unitCost: 37000 },
    { shopId: "200", quantity: 1, unitPrice: 50000, unitCost: 45000 },
    { shopId: "100", quantity: 1, unitPrice: 70000, unitCost: 40000 }
  ]);
  assert.equal(result["100"].revenue, 190000);
  assert.equal(result["100"].cogs, 114000);
  assert.equal(result["200"].revenue, 50000);
  assert.equal(result["200"].cogs, 45000);
});

test("rejects malformed data and impossible discounts", () => {
  assert.throws(() => aggregateStoreSales({}), /array/);
  assert.throws(() => aggregateStoreSales([{ quantity: -1, unitPrice: 10, unitCost: 5 }]), /quantity/);
  assert.throws(() => aggregateStoreSales([{ quantity: 1, unitPrice: 10, unitCost: 5, discount: 11 }]), /exceeds/);
  assert.throws(() => aggregateSalesByShop([{ shopId: "abc", quantity: 1, unitPrice: 10, unitCost: 5 }]), /digits only/);
});

test("returns zero totals for an empty reporting period", () => {
  const result = aggregateStoreSales([]);
  assert.equal(result.revenue, 0);
  assert.equal(result.cogs, 0);
  assert.equal(result.averageSellingPrice, null);
});
