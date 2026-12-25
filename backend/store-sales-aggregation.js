const finiteNonNegative = (value, field) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new TypeError(`${field} must be a finite non-negative number`);
  }
  return number;
};

const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Aggregate line items for one shop and one reporting period.
 * Each line must include quantity, unitPrice and unitCost. Discounts are
 * line-level totals. Returns/refunds should be represented as negative
 * quantities only when the source system reports returned units that way.
 */
export function aggregateStoreSales(lines) {
  if (!Array.isArray(lines)) throw new TypeError("lines must be an array");

  let quantity = 0;
  let revenue = 0;
  let cogs = 0;
  let lineCount = 0;

  for (const [index, line] of lines.entries()) {
    if (!line || typeof line !== "object" || Array.isArray(line)) {
      throw new TypeError(`line ${index} must be an object`);
    }
    const qty = finiteNonNegative(line.quantity, `lines[${index}].quantity`);
    const unitPrice = finiteNonNegative(line.unitPrice, `lines[${index}].unitPrice`);
    const unitCost = finiteNonNegative(line.unitCost, `lines[${index}].unitCost`);
    const discount = finiteNonNegative(line.discount ?? 0, `lines[${index}].discount`);
    const gross = qty * unitPrice;
    if (discount > gross) throw new RangeError(`lines[${index}].discount exceeds gross sales`);

    quantity += qty;
    revenue += gross - discount;
    cogs += qty * unitCost;
    lineCount += 1;
  }

  return {
    lineCount,
    quantity: roundMoney(quantity),
    revenue: roundMoney(revenue),
    cogs: roundMoney(cogs),
    averageSellingPrice: quantity > 0 ? roundMoney(revenue / quantity) : null,
    grossProfitBeforeFeesAndAds: roundMoney(revenue - cogs)
  };
}

/**
 * Aggregate sales lines by shop ID. Shop IDs are validated and never pooled.
 * The caller must fetch source records with an explicit shop/date scope.
 */
export function aggregateSalesByShop(records) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  const shops = new Map();

  for (const record of records) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      throw new TypeError("each record must be an object");
    }
    const shopId = String(record.shopId ?? "").trim();
    if (!/^\d+$/.test(shopId)) throw new TypeError("shopId must contain digits only");
    if (!shops.has(shopId)) shops.set(shopId, []);
    shops.get(shopId).push(record);
  }

  return Object.fromEntries(
    [...shops.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([shopId, lines]) => [
      shopId,
      aggregateStoreSales(lines)
    ])
  );
}
