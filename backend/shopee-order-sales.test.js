import test from "node:test";
import assert from "node:assert/strict";
import { summarizeShopeeOrders } from "./shopee-order-sales.js";

test("matches completed order item variants to shop-specific HPP", () => {
  const result = summarizeShopeeOrders([
    {
      order_sn: "ORDER-1",
      order_status: "COMPLETED",
      currency: "IDR",
      create_time: 1798000000,
      item_list: [
        { item_id: 10, model_id: 100, model_sku: "SANDAL-BLK-38", model_quantity_purchased: 2, model_discounted_price: 60000 },
        { item_id: 10, model_id: 101, model_sku: "SANDAL-BLK-39", model_quantity_purchased: 1, model_discounted_price: 65000 }
      ]
    }
  ], [
    { item_id: "10", model_id: "100", unit_cost: "37000", currency: "IDR" },
    { item_id: "10", model_id: "101", unit_cost: "40000", currency: "IDR" }
  ]);

  assert.equal(result.completed.revenue, 185000);
  assert.equal(result.completed.cogsKnown, 114000);
  assert.equal(result.completed.units, 3);
  assert.equal(result.completed.missingHppLines, 0);
  assert.equal(result.completed.hppCoverageComplete, true);
});

test("does not treat cancelled orders as realized sales", () => {
  const result = summarizeShopeeOrders([{
    order_sn: "ORDER-CANCEL",
    order_status: "CANCELLED",
    currency: "IDR",
    item_list: [{ item_id: 1, model_id: 0, quantity_purchased: 2, item_price: 50000 }]
  }], []);
  assert.equal(result.completed.revenue, 0);
  assert.equal(result.completed.units, 0);
  assert.equal(result.statusCounts.CANCELLED, 1);
});

test("marks missing HPP and currency mismatch as incomplete", () => {
  const result = summarizeShopeeOrders([{
    order_sn: "ORDER-2",
    order_status: "COMPLETED",
    currency: "IDR",
    item_list: [
      { item_id: 1, model_id: 0, quantity_purchased: 1, item_price: 50000 },
      { item_id: 2, model_id: 0, quantity_purchased: 1, item_price: 50000 }
    ]
  }], [
    { item_id: "1", model_id: "0", unit_cost: "30000", currency: "USD" }
  ]);
  assert.equal(result.completed.revenue, 100000);
  assert.equal(result.completed.cogsKnown, 0);
  assert.equal(result.completed.missingHppLines, 2);
  assert.equal(result.completed.hppCoverageComplete, false);
});

test("rejects malformed details and negative or invalid item values", () => {
  assert.throws(() => summarizeShopeeOrders({}, []), /arrays/);
  assert.throws(() => summarizeShopeeOrders([{
    order_status: "COMPLETED",
    item_list: [{ item_id: 1, model_id: 0, quantity_purchased: -1, item_price: 100 }]
  }], []), /invalid quantity/);
});

test("rejects mixed currencies in a single store report", () => {
  assert.throws(() => summarizeShopeeOrders([
    { order_status: "COMPLETED", currency: "IDR", item_list: [] },
    { order_status: "COMPLETED", currency: "USD", item_list: [] }
  ], []), /Mixed order currencies/);
});
