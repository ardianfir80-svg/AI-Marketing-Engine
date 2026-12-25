const finiteNonNegative = (value, name) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new TypeError(`${name} must be a finite non-negative number`);
  }
  return number;
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Evaluate a Shopee Ads control proposal.
 *
 * This function is deliberately side-effect free: it never calls Shopee or
 * changes a campaign. A separate authenticated executor must enforce the
 * same caps immediately before any live API mutation.
 */
export function evaluateAdPolicy(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("input must be an object");
  }

  const balance = finiteNonNegative(input.balance, "balance");
  const dailyCap = finiteNonNegative(input.dailyCap, "dailyCap");
  const reservePercent = clamp(finiteNonNegative(input.reservePercent ?? 0, "reservePercent"), 0, 100);
  const spendToday = finiteNonNegative(input.spendToday ?? 0, "spendToday");
  const currentDailyBudget = finiteNonNegative(input.currentDailyBudget ?? 0, "currentDailyBudget");
  const orders = finiteNonNegative(input.orders ?? 0, "orders");
  const profitAfterAds = Number(input.profitAfterAds ?? 0);
  const actualRoas = finiteNonNegative(input.actualRoas ?? 0, "actualRoas");
  const targetRoas = finiteNonNegative(input.targetRoas ?? 0, "targetRoas");
  const breakEvenRoas = finiteNonNegative(input.breakEvenRoas ?? 0, "breakEvenRoas");

  if (!Number.isFinite(profitAfterAds)) {
    throw new TypeError("profitAfterAds must be finite");
  }

  const spendLimit = Math.min(dailyCap, balance * (1 - reservePercent / 100));
  const remainingToday = Math.max(0, spendLimit - spendToday);
  const base = {
    spendLimit: Math.floor(spendLimit),
    remainingToday: Math.floor(remainingToday),
    executionAllowed: false,
    executionBlockers: []
  };

  if (remainingToday <= 0) {
    return {
      ...base,
      action: "STOP",
      budgetChangePercent: -100,
      proposedDailyBudget: 0,
      reason: balance <= 0
        ? "Saldo iklan habis; hentikan penambahan belanja."
        : "Batas harian aman sudah tercapai; hentikan penambahan belanja."
    };
  }

  if (orders < 5 || actualRoas <= 0 || targetRoas <= 0 || breakEvenRoas <= 0) {
    return {
      ...base,
      action: "HOLD",
      budgetChangePercent: 0,
      proposedDailyBudget: Math.min(currentDailyBudget, remainingToday),
      reason: "Data belum cukup atau target/titik impas ROAS belum valid; butuh minimal 5 pesanan dan metrik lengkap."
    };
  }

  if (profitAfterAds < 0 || (breakEvenRoas > 0 && actualRoas < breakEvenRoas)) {
    const reduced = Math.min(spendLimit, Math.max(Math.min(spendToday, spendLimit), Math.floor(currentDailyBudget * 0.8)));
    return {
      ...base,
      action: "REDUCE",
      budgetChangePercent: -20,
      proposedDailyBudget: reduced,
      reason: "Laba setelah iklan negatif atau ROAS di bawah titik impas; turunkan anggaran 20%."
    };
  }

  const boostThreshold = Math.max(targetRoas, breakEvenRoas * 1.15);
  if (orders >= 10 && profitAfterAds > 0 && actualRoas >= boostThreshold && currentDailyBudget > 0) {
    const requestedIncrease = Math.ceil(currentDailyBudget * 0.10);
    const roomUnderCap = Math.max(0, spendLimit - currentDailyBudget);
    const increase = Math.min(requestedIncrease, roomUnderCap, remainingToday);
    return {
      ...base,
      action: increase > 0 ? "BOOST" : "HOLD",
      budgetChangePercent: increase > 0 ? 10 : 0,
      proposedDailyBudget: Math.floor(Math.min(currentDailyBudget + increase, spendLimit)),
      reason: increase > 0
        ? "Profit positif, sampel memadai, dan ROAS melewati target serta titik impas; kenaikan dibatasi maksimal 10% dan sisa batas harian."
        : "Tidak ada ruang anggaran aman untuk kenaikan."
    };
  }

  return {
    ...base,
    action: "HOLD",
    budgetChangePercent: 0,
    proposedDailyBudget: Math.floor(Math.min(currentDailyBudget, remainingToday)),
    reason: "Pertahankan anggaran; data belum memenuhi seluruh syarat untuk menaikkan atau menurunkan."
  };
}

/**
 * Fail-closed gate for a future live executor. All conditions must be true;
 * an 'automatic' UI selection alone is not sufficient to move real money.
 */
export function canExecuteLiveAction({ mode, liveApiReady, adsPermission, ownerAutoApproval, budgetWithinCap }) {
  const checks = [
    ["mode", mode === "AUTO"],
    ["liveApiReady", liveApiReady === true],
    ["adsPermission", adsPermission === true],
    ["ownerAutoApproval", ownerAutoApproval === true],
    ["budgetWithinCap", budgetWithinCap === true]
  ];
  return {
    allowed: checks.every(([, passed]) => passed),
    blockers: checks.filter(([, passed]) => !passed).map(([name]) => name)
  };
}
