const numberAtLeastZero = (value, field) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new TypeError(`${field} must be a finite non-negative number`);
  }
  return parsed;
};

/**
 * Check one shop's proposed daily ads budget against that same shop's
 * authorized cap, available balance, reserve and spend-to-date.
 *
 * This is a local policy check only. It does not call Shopee or mutate ads.
 * Never pass a combined balance from multiple shops to this function.
 */
export function evaluateShopBudget(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("input must be an object");
  }

  const shopId = String(input.shopId ?? "");
  if (!/^\\d+$/.test(shopId)) {
    throw new TypeError("shopId must be a numeric Shopee shop ID");
  }

  const authorizedDailyCap = numberAtLeastZero(input.authorizedDailyCap, "authorizedDailyCap");
  const availableBalance = numberAtLeastZero(input.availableBalance, "availableBalance");
  const reservePercent = numberAtLeastZero(input.reservePercent ?? 0, "reservePercent");
  const spendToday = numberAtLeastZero(input.spendToday ?? 0, "spendToday");
  const requestedDailyBudget = numberAtLeastZero(input.requestedDailyBudget, "requestedDailyBudget");

  if (reservePercent > 100) throw new RangeError("reservePercent must not exceed 100");

  const protectedBalance = availableBalance * (1 - reservePercent / 100);
  const safeDailyLimit = Math.floor(Math.min(authorizedDailyCap, protectedBalance));
  const remainingSpend = Math.max(0, safeDailyLimit - spendToday);
  const blockers = [];

  if (requestedDailyBudget > authorizedDailyCap) blockers.push("ABOVE_AUTHORIZED_CAP");
  if (requestedDailyBudget > protectedBalance) blockers.push("INSUFFICIENT_BALANCE_AFTER_RESERVE");
  if (spendToday >= safeDailyLimit && requestedDailyBudget > 0) blockers.push("DAILY_SPEND_LIMIT_REACHED");
  if (spendToday > safeDailyLimit) blockers.push("SPEND_ALREADY_ABOVE_SAFE_LIMIT");

  return {
    shopId,
    allowed: blockers.length === 0,
    blockers,
    authorizedDailyCap: Math.floor(authorizedDailyCap),
    protectedBalance: Math.floor(protectedBalance),
    safeDailyLimit,
    spendToday: Math.floor(spendToday),
    remainingSpend: Math.floor(remainingSpend),
    requestedDailyBudget: Math.floor(requestedDailyBudget)
  };
}
