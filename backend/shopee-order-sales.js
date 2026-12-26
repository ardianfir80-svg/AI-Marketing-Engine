const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Convert Shopee order details into a privacy-minimized sales/HPP summary.
 * Only COMPLETED orders count as realized sales. HPP is considered covered
 * only when a matching shop item/model cost exists in the same currency.
 */
export function summarizeShopeeOrders(details, costRows) {
  if (!Array.isArray(details) || !Array.isArray(costRows)) {
    throw new TypeError("details and costRows must be arrays");
  }

  const costMap = new Map(costRows.map(row => [
    String(row.item_id) + ":" + String(row.model_id ?? "0"),
    { unitCost: Number(row.unit_cost), currency: String(row.currency || "IDR").trim().toUpperCase() }
  ]));

  let completedRevenue = 0;
  let completedCogsKnown = 0;
  let completedUnits = 0;
  let missingHppLines = 0;
  const statusCounts = {};
  const currencies = new Set();

  const orders = details.map(order => {
    const status = String(order.order_status || "UNKNOWN");
    statusCounts[status] = (statusCounts[status] || 0) + 1;
    const orderCurrency = String(order.currency || "IDR").toUpperCase();
    currencies.add(orderCurrency);

    const items = (order.item_list || []).map(item => {
      const itemId = String(item.item_id || "");
      const modelId = String(item.model_id || "0");
      const quantity = Number(item.model_quantity_purchased ?? item.quantity_purchased ?? 0);
      const unitPrice = Number(item.model_discounted_price ?? item.model_original_price ?? item.item_price ?? 0);
      if (!Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new TypeError("Shopee order contains invalid quantity or item price");
      }

      const cost = costMap.get(itemId + ":" + modelId);
      const hasCost = Boolean(cost && Number.isFinite(cost.unitCost) && cost.unitCost >= 0 &&
        cost.currency === orderCurrency);
      const lineRevenue = quantity * unitPrice;

      if (status === "COMPLETED") {
        completedRevenue += lineRevenue;
        completedUnits += quantity;
        if (hasCost) completedCogsKnown += quantity * cost.unitCost;
        else missingHppLines += 1;
      }

      return {
        itemId,
        modelId,
        sku: String(item.model_sku || item.item_sku || ""),
        quantity,
        unitPrice,
        lineRevenue: roundMoney(lineRevenue),
        unitCost: hasCost ? cost.unitCost : null,
        lineCogs: hasCost ? roundMoney(quantity * cost.unitCost) : null,
        hppConfigured: hasCost
      };
    });

    return {
      orderSn: String(order.order_sn || ""),
      status,
      createTime: order.create_time ?? null,
      currency: orderCurrency,
      items
    };
  });

  if (currencies.size > 1) throw new RangeError("Mixed order currencies cannot be aggregated into one store report");

  return {
    orders,
    statusCounts,
    completed: {
      revenue: roundMoney(completedRevenue),
      cogsKnown: roundMoney(completedCogsKnown),
      units: completedUnits,
      missingHppLines,
      hppCoverageComplete: missingHppLines === 0
    }
  };
}
