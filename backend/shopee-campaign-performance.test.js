import test from "node:test";
import assert from "node:assert/strict";
import { aggregateProductCampaignPerformance } from "./shopee-campaign-performance.js";

test("aggregates campaign metrics while keeping direct and broad ROAS separate", () => {
  const result = aggregateProductCampaignPerformance({
    response: [{
      campaign_list: [{
        campaign_id: 123,
        ad_type: "manual",
        campaign_placement: "search",
        ad_name: "Sandal Hitam",
        metrics_list: [
          { expense: 10000, direct_gmv: 30000, broad_gmv: 10000, direct_order: 2, broad_order: 1, impression: 1000, clicks: 50 },
          { expense: 5000, direct_gmv: 10000, broad_gmv: 5000, direct_order: 1, broad_order: 1, impression: 500, clicks: 20 }
        ]
      }]
    }]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].expense, 15000);
  assert.equal(result[0].directGmv, 40000);
  assert.equal(result[0].broadGmv, 15000);
  assert.equal(result[0].attributedGmv, 55000);
  assert.equal(result[0].directRoas, 2.67);
  assert.equal(result[0].attributedRoas, 3.67);
  assert.equal(result[0].attributedOrders, 5);
  assert.equal(result[0].daysReported, 2);
  assert.equal(result[0].ctr, 4.67);
});

test("combines repeated campaign IDs across response groups", () => {
  const result = aggregateProductCampaignPerformance({ response: [
    { campaign_list: [{ campaign_id: 9, metrics_list: [{ expense: 100, direct_gmv: 300 }] }] },
    { campaign_list: [{ campaign_id: 9, metrics_list: [{ expense: 100, direct_gmv: 200 }] }] }
  ] });
  assert.equal(result.length, 1);
  assert.equal(result[0].expense, 200);
  assert.equal(result[0].directGmv, 500);
  assert.equal(result[0].directRoas, 2.5);
});

test("rejects malformed campaign IDs and negative metrics", () => {
  assert.throws(() => aggregateProductCampaignPerformance({ response: [
    { campaign_list: [{ campaign_id: "bad", metrics_list: [] }] }
  ] }), /campaign_id/);
  assert.throws(() => aggregateProductCampaignPerformance({ response: [
    { campaign_list: [{ campaign_id: 1, metrics_list: [{ expense: -1 }] }] }
  ] }), /expense/);
});

test("rejects malformed response shapes", () => {
  assert.throws(() => aggregateProductCampaignPerformance({ response: {} }), /response must be an array/);
  assert.throws(() => aggregateProductCampaignPerformance({ response: [{ campaign_list: {} }] }), /campaign_list/);
});
