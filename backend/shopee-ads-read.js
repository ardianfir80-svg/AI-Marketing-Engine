import { evaluateAdPolicy } from "./ad-control-policy.js";

const parseDate = (value, field) => {
  if (typeof value !== "string" || !/^\d{2}-\d{2}-\d{4}$/.test(value)) {
    throw new TypeError(`${field} must use DD-MM-YYYY format`);
  }
  const [day, month, year] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new TypeError(`${field} is not a valid calendar date`);
  }
  return date;
};

const nonNegative = (value, field) => {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number) || number < 0) throw new TypeError(`${field} must be a non-negative number`);
  return number;
};

export function validateAdsDateRange(startDate, endDate, now = new Date()) {
  const start = parseDate(startDate, "start_date");
  const end = parseDate(endDate, "end_date");
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (start >= end) throw new RangeError("start_date must be earlier than end_date; same-day reports use the hourly endpoint");
  if (end > today) throw new RangeError("end_date must not be in the future");
  const earliest = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 6, today.getUTCDate()));
  if (start < earliest) throw new RangeError("start_date must be within the last 6 months");
  const days = Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
  if (days > 31) throw new RangeError("date range must not exceed 31 days");
  return { start_date: startDate, end_date: endDate };
}

/**
 * Convert Shopee's daily CPC response into aggregate shop-level metrics.
 * Direct and broad fields are kept separate in the response; the aggregate
 * sums both categories, then computes ROAS from the raw GMV and expense totals.
 */
export function aggregateCpcDailyPerformance(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TypeError("Shopee Ads response must be an object");
  }
  if (payload.error) throw new Error(`Shopee Ads error: ${String(payload.error)}`);
  if (!Array.isArray(payload.response)) throw new TypeError("Shopee Ads response.response must be an array");

  const totals = payload.response.reduce((sum, day) => {
    if (!day || typeof day !== "object" || Array.isArray(day)) {
      throw new TypeError("each daily performance row must be an object");
    }
    sum.expense += nonNegative(day.expense, "expense");
    sum.orders += nonNegative(day.direct_order, "direct_order") + nonNegative(day.broad_order, "broad_order");
    sum.itemsSold += nonNegative(day.direct_item_sold, "direct_item_sold") + nonNegative(day.broad_item_sold, "broad_item_sold");
    sum.gmv += nonNegative(day.direct_gmv, "direct_gmv") + nonNegative(day.broad_gmv, "broad_gmv");
    sum.impressions += nonNegative(day.impression, "impression");
    sum.clicks += nonNegative(day.clicks, "clicks");
    return sum;
  }, { expense: 0, orders: 0, itemsSold: 0, gmv: 0, impressions: 0, clicks: 0 });

  return {
    ...totals,
    actualRoas: totals.expense > 0 ? totals.gmv / totals.expense : 0,
    ctr: totals.impressions > 0 ? totals.clicks / totals.impressions : 0,
    costPerOrder: totals.orders > 0 ? totals.expense / totals.orders : 0,
    currency: "IDR",
    source: "SHOPEE_CPC_DAILY"
  };
}

/**
 * Build a safe decision proposal for one shop only.
 * grossProfitBeforeAds must come from that same shop's order/HPP/fee data.
 */
export function evaluateShopeeCpcPolicy({ performance, balance, dailyCap, reservePercent, currentDailyBudget, targetRoas, breakEvenRoas, grossProfitBeforeAds }) {
  if (grossProfitBeforeAds === undefined || grossProfitBeforeAds === null) {
    throw new TypeError("grossProfitBeforeAds is required");
  }
  const grossProfit = nonNegative(grossProfitBeforeAds, "grossProfitBeforeAds");
  const summary = performance?.actualRoas !== undefined
    ? performance
    : aggregateCpcDailyPerformance(performance);
  return evaluateAdPolicy({
    balance,
    dailyCap,
    reservePercent,
    spendToday: summary.expense,
    currentDailyBudget,
    orders: summary.orders,
    profitAfterAds: grossProfit - summary.expense,
    actualRoas: summary.actualRoas,
    targetRoas,
    breakEvenRoas
  });
}
