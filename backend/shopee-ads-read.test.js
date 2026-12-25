import test from "node:test";
import assert from "node:assert/strict";
import { validateAdsDateRange } from "./shopee-ads-read.js";

test("accepts a valid same-day Shopee Ads date range", () => {
  assert.deepEqual(validateAdsDateRange("25-12-2026", "25-12-2026"), {
    start_date: "25-12-2026",
    end_date: "25-12-2026"
  });
});

test("accepts a range up to 31 days", () => {
  assert.equal(validateAdsDateRange("01-12-2026", "31-12-2026").end_date, "31-12-2026");
});

test("rejects malformed and impossible dates", () => {
  assert.throws(() => validateAdsDateRange("2026-12-25", "25-12-2026"), /DD-MM-YYYY/);
  assert.throws(() => validateAdsDateRange("31-02-2026", "31-03-2026"), /valid calendar date/);
});

test("rejects reversed or excessively long date ranges", () => {
  assert.throws(() => validateAdsDateRange("26-12-2026", "25-12-2026"), /on or after/);
  assert.throws(() => validateAdsDateRange("01-01-2026", "01-02-2026"), /31 days/);
});
