const finiteNonNegative = (value, field) => {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number) || number < 0) {
    throw new TypeError(`${field} must be a finite non-negative number`);
  }
  return number;
};

const round = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Aggregate Shopee product-campaign daily metrics without mixing direct and
 * broad attribution. This is reporting-only; it never changes a campaign.
 */
export function aggregateProductCampaignPerformance(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TypeError("Shopee campaign response must be an object");
  }
  if (payload.error) throw new Error(`Shopee Ads error: ${String(payload.error)}`);
  if (!Array.isArray(payload.response)) {
    throw new TypeError("Shopee campaign response.response must be an array");
  }

  const campaigns = new Map();
  for (const shop of payload.response) {
    if (!shop || typeof shop !== "object" || Array.isArray(shop)) {
      throw new TypeError("each shop campaign result must be an object");
    }
    if (!Array.isArray(shop.campaign_list)) {
      throw new TypeError("campaign_list must be an array");
    }
    for (const campaign of shop.campaign_list) {
      if (!campaign || typeof campaign !== "object" || Array.isArray(campaign)) {
        throw new TypeError("each campaign must be an object");
      }
      const campaignId = String(campaign.campaign_id ?? "");
      if (!/^\\d+$/.test(campaignId)) throw new TypeError("campaign_id must contain digits only");
      if (!Array.isArray(campaign.metrics_list)) {
        throw new TypeError("campaign metrics_list must be an array");
      }
      let item = campaigns.get(campaignId);
      if (!item) {
        item = {
          campaignId,
          adType: String(campaign.ad_type || "unknown"),
          placement: String(campaign.campaign_placement || "unknown"),
          adName: String(campaign.ad_name || campaignId),
          daysReported: 0,
          expense: 0,
          directGmv: 0,
          broadGmv: 0,
          directOrders: 0,
          broadOrders: 0,
          impressions: 0,
          clicks: 0
        };
        campaigns.set(campaignId, item);
      }
      for (const metric of campaign.metrics_list) {
        if (!metric || typeof metric !== "object" || Array.isArray(metric)) {
          throw new TypeError("each campaign metric must be an object");
        }
        item.daysReported += 1;
        item.expense += finiteNonNegative(metric.expense, "expense");
        item.directGmv += finiteNonNegative(metric.direct_gmv, "direct_gmv");
        item.broadGmv += finiteNonNegative(metric.broad_gmv, "broad_gmv");
        item.directOrders += finiteNonNegative(metric.direct_order, "direct_order");
        item.broadOrders += finiteNonNegative(metric.broad_order, "broad_order");
        item.impressions += finiteNonNegative(metric.impression, "impression");
        item.clicks += finiteNonNegative(metric.clicks, "clicks");
      }
    }
  }

  return [...campaigns.values()].map(item => {
    const attributedGmv = item.directGmv + item.broadGmv;
    return {
      ...item,
      expense: round(item.expense),
      directGmv: round(item.directGmv),
      broadGmv: round(item.broadGmv),
      attributedGmv: round(attributedGmv),
      directOrders: round(item.directOrders),
      broadOrders: round(item.broadOrders),
      attributedOrders: round(item.directOrders + item.broadOrders),
      impressions: round(item.impressions),
      clicks: round(item.clicks),
      directRoas: item.expense > 0 ? round(item.directGmv / item.expense) : null,
      attributedRoas: item.expense > 0 ? round(attributedGmv / item.expense) : null,
      ctr: item.impressions > 0 ? round((item.clicks / item.impressions) * 100) : 0
    };
  }).sort((a, b) => b.expense - a.expense);
}
