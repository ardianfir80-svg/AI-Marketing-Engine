import express from "express";
import helmet from "helmet";
import pg from "pg";
import crypto from "node:crypto";
import { aggregateCpcDailyPerformance, validateAdsDateRange } from "./shopee-ads-read.js";
import { summarizeShopeeOrders } from "./shopee-order-sales.js";
import { buildStoreNetProfitability } from "./store-net-profitability.js";

const { Pool } = pg;
const app = express();
app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "32kb" }));

const PORT = Number(process.env.PORT || 10000);
const DATABASE_URL = process.env.DATABASE_URL;
const PARTNER_ID = process.env.SHOPEE_PARTNER_ID;
const PARTNER_KEY = process.env.SHOPEE_PARTNER_KEY;
const REDIRECT_URL = process.env.SHOPEE_REDIRECT_URL;
const APP_API_KEY = process.env.APP_API_KEY;
const API_HOST = (process.env.SHOPEE_API_HOST || "https://partner.shopeemobile.com").replace(/\/$/, "");
const pool = DATABASE_URL ? new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : undefined
}) : null;

function encryptionKey() {
  const raw = process.env.TOKEN_ENCRYPTION_KEY || "";
  if (raw.length < 32) throw new Error("TOKEN_ENCRYPTION_KEY must contain at least 32 characters");
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}
function seal(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(x => x.toString("base64url")).join(".");
}
function openSealed(value) {
  const [iv, tag, encrypted] = value.split(".").map(x => Buffer.from(x, "base64url"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
function sign(path, timestamp, accessToken = "", shopId = "") {
  const base = accessToken
    ? `${PARTNER_ID}${path}${timestamp}${accessToken}${shopId}`
    : `${PARTNER_ID}${path}${timestamp}`;
  return crypto.createHmac("sha256", PARTNER_KEY).update(base).digest("hex");
}
function requireAppKey(req, res, next) {
  if (!APP_API_KEY) return res.status(503).json({ error: "Backend API key belum dikonfigurasi" });
  const supplied = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(supplied);
  const b = Buffer.from(APP_API_KEY);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: "Unauthorized" });
  next();
}
function configReady() {
  return Boolean(pool && PARTNER_ID && PARTNER_KEY && REDIRECT_URL && APP_API_KEY && process.env.TOKEN_ENCRYPTION_KEY);
}
async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shopee_oauth_states (
      state_hash TEXT PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS shopee_shops (
      shop_id BIGINT PRIMARY KEY,
      access_token_enc TEXT NOT NULL,
      refresh_token_enc TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS shopee_product_costs (
      shop_id BIGINT NOT NULL REFERENCES shopee_shops(shop_id) ON DELETE CASCADE,
      item_id BIGINT NOT NULL,
      model_id BIGINT NOT NULL DEFAULT 0,
      sku TEXT NOT NULL DEFAULT '',
      unit_cost NUMERIC(14,2) NOT NULL CHECK (unit_cost >= 0),
      currency CHAR(3) NOT NULL DEFAULT 'IDR',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY(shop_id, item_id, model_id)
    );
    CREATE TABLE IF NOT EXISTS shopee_store_settings (
      shop_id BIGINT PRIMARY KEY REFERENCES shopee_shops(shop_id) ON DELETE CASCADE,
      currency CHAR(3) NOT NULL DEFAULT 'IDR',
      daily_cap NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (daily_cap >= 0),
      reserve_percent NUMERIC(5,2) NOT NULL DEFAULT 20 CHECK (reserve_percent >= 0 AND reserve_percent <= 100),
      target_roas NUMERIC(10,2) NOT NULL DEFAULT 5 CHECK (target_roas >= 0),
      current_daily_budget NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (current_daily_budget >= 0),
      marketplace_fee_percent NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (marketplace_fee_percent >= 0 AND marketplace_fee_percent <= 100),
      marketplace_fixed_fees NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (marketplace_fixed_fees >= 0),
      shipping_subsidy NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (shipping_subsidy >= 0),
      other_costs NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (other_costs >= 0),
      auto_mode_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      owner_auto_approval BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query("DELETE FROM shopee_oauth_states WHERE created_at < NOW() - INTERVAL '30 minutes'");
}
async function shopeeRequest(path, { timestamp, accessToken = "", signToken = accessToken, shopId = "", body = null, extraParams = {} }) {
  const params = new URLSearchParams({
    partner_id: String(PARTNER_ID),
    timestamp: String(timestamp),
    sign: sign(path, timestamp, signToken, shopId),
    ...extraParams
  });
  if (accessToken) params.set("access_token", accessToken);
  if (shopId) params.set("shop_id", String(shopId));
  const response = await fetch(`${API_HOST}${path}?${params}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) {
    const err = new Error("Shopee API request failed");
    err.status = 502;
    err.details = { httpStatus: response.status, error: data.error || "upstream_error", message: data.message || "" };
    throw err;
  }
  return data;
}

app.get("/health", async (_req, res) => {
  let database = false;
  try { if (pool) { await pool.query("SELECT 1"); database = true; } } catch {}
  res.status(database && configReady() ? 200 : 503).json({
    status: database && configReady() ? "ready" : "configuration_required",
    database,
    shopeeCredentials: Boolean(PARTNER_ID && PARTNER_KEY && REDIRECT_URL),
    appApiKey: Boolean(APP_API_KEY),
    tokenEncryption: Boolean(process.env.TOKEN_ENCRYPTION_KEY)
  });
});

app.get("/api/shopee/connect", requireAppKey, async (_req, res, next) => {
  try {
    if (!configReady()) return res.status(503).json({ error: "Backend belum dikonfigurasi lengkap" });
    const state = crypto.randomBytes(32).toString("base64url");
    const stateHash = crypto.createHash("sha256").update(state).digest("hex");
    await pool.query("INSERT INTO shopee_oauth_states(state_hash) VALUES($1)", [stateHash]);
    const path = "/api/v2/shop/auth_partner";
    const timestamp = Math.floor(Date.now() / 1000);
    const url = new URL(`${API_HOST}${path}`);
    url.search = new URLSearchParams({
      partner_id: String(PARTNER_ID), timestamp: String(timestamp),
      sign: sign(path, timestamp), redirect: REDIRECT_URL, state
    }).toString();
    res.json({ authorizationUrl: url.toString(), expiresInSeconds: 600 });
  } catch (e) { next(e); }
});

app.get("/api/shopee/callback", async (req, res, next) => {
  try {
    const { code, shop_id: shopId, state, error } = req.query;
    if (error) return res.status(400).send("Otorisasi Shopee dibatalkan atau ditolak.");
    if (typeof code !== "string" || typeof state !== "string" || !/^\d+$/.test(String(shopId || ""))) {
      return res.status(400).send("Parameter callback tidak lengkap.");
    }
    const stateHash = crypto.createHash("sha256").update(state).digest("hex");
    const consumed = await pool.query(
      "DELETE FROM shopee_oauth_states WHERE state_hash=$1 AND created_at > NOW() - INTERVAL '10 minutes' RETURNING state_hash",
      [stateHash]
    );
    if (!consumed.rowCount) return res.status(400).send("State tidak valid atau sudah kedaluwarsa. Ulangi proses koneksi toko.");
    const path = "/api/v2/auth/token/get";
    const timestamp = Math.floor(Date.now() / 1000);
    const tokenData = await shopeeRequest(path, {
      timestamp,
      body: { partner_id: Number(PARTNER_ID), code, shop_id: Number(shopId), timestamp }
    });
    if (!tokenData.access_token || !tokenData.refresh_token) throw new Error("Shopee tidak mengembalikan token yang diperlukan");
    const expiresAt = new Date(Date.now() + Number(tokenData.expire_in || 0) * 1000);
    await pool.query(`
      INSERT INTO shopee_shops(shop_id, access_token_enc, refresh_token_enc, expires_at)
      VALUES($1,$2,$3,$4)
      ON CONFLICT(shop_id) DO UPDATE SET access_token_enc=EXCLUDED.access_token_enc,
        refresh_token_enc=EXCLUDED.refresh_token_enc, expires_at=EXCLUDED.expires_at, updated_at=NOW()
    `, [String(shopId), seal(tokenData.access_token), seal(tokenData.refresh_token), expiresAt]);
    res.status(200).send("Toko Shopee berhasil diotorisasi. Anda dapat kembali ke aplikasi AI Marketing Engine.");
  } catch (e) { next(e); }
});

async function getShopToken(shopId) {
  const result = await pool.query("SELECT * FROM shopee_shops WHERE shop_id=$1", [String(shopId)]);
  if (!result.rowCount) {
    const err = new Error("Toko belum diotorisasi"); err.status = 404; throw err;
  }
  let row = result.rows[0];
  if (new Date(row.expires_at).getTime() < Date.now() + 5 * 60 * 1000) {
    const path = "/api/v2/auth/access_token/get";
    const timestamp = Math.floor(Date.now() / 1000);
    const refreshToken = openSealed(row.refresh_token_enc);
    const refreshed = await shopeeRequest(path, {
      timestamp, signToken: refreshToken, shopId,
      body: { partner_id: Number(PARTNER_ID), refresh_token: refreshToken, shop_id: Number(shopId) }
    });
    if (!refreshed.access_token || !refreshed.refresh_token) throw new Error("Refresh token Shopee gagal");
    row = (await pool.query(`
      UPDATE shopee_shops SET access_token_enc=$2, refresh_token_enc=$3,
      expires_at=$4, updated_at=NOW() WHERE shop_id=$1 RETURNING *
    `, [String(shopId), seal(refreshed.access_token), seal(refreshed.refresh_token),
      new Date(Date.now() + Number(refreshed.expire_in || 0) * 1000)])).rows[0];
  }
  return openSealed(row.access_token_enc);
}

app.get("/api/shopee/shops", requireAppKey, async (_req, res, next) => {
  try {
    const r = await pool.query("SELECT shop_id, expires_at, updated_at FROM shopee_shops ORDER BY updated_at DESC");
    res.json({ shops: r.rows });
  } catch (e) { next(e); }
});

app.get("/api/shopee/products", requireAppKey, async (req, res, next) => {
  try {
    const shopId = String(req.query.shop_id || "");
    if (!/^\d+$/.test(shopId)) return res.status(400).json({ error: "shop_id wajib berupa angka" });
    const accessToken = await getShopToken(shopId);
    const path = "/api/v2/product/get_item_list";
    const timestamp = Math.floor(Date.now() / 1000);
    const offset = Math.max(0, Number(req.query.offset || 0));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.page_size || 50)));
    const data = await shopeeRequest(path, {
      timestamp, accessToken, shopId,
      extraParams: { offset: String(offset), page_size: String(pageSize), item_status: "NORMAL" }
    });
    res.json(data);
  } catch (e) { next(e); }
});

// Read order details and match item/model IDs to this shop's saved HPP.
// Shopee's order-list query supports a maximum 15-day time window and cursor pagination.
// Per-shop limits and cost assumptions. Automatic mode and owner approval default OFF.
app.get("/api/shopee/store-settings", requireAppKey, async (req, res, next) => {
  try {
    const shopId = String(req.query.shop_id || "");
    if (!/^\d+$/.test(shopId)) return res.status(400).json({ error: "shop_id wajib berupa angka" });
    await getShopToken(shopId);
    const result = await pool.query("SELECT * FROM shopee_store_settings WHERE shop_id=$1", [shopId]);
    res.json({ shopId, settings: result.rows[0] || null });
  } catch (e) { next(e); }
});

app.put("/api/shopee/store-settings", requireAppKey, async (req, res, next) => {
  try {
    const shopId = String(req.body.shop_id || "");
    if (!/^\d+$/.test(shopId)) return res.status(400).json({ error: "shop_id wajib berupa angka" });
    await getShopToken(shopId);
    const currency = String(req.body.currency || "IDR").toUpperCase();
    const values = {
      dailyCap: Number(req.body.daily_cap),
      reservePercent: Number(req.body.reserve_percent ?? 20),
      targetRoas: Number(req.body.target_roas ?? 5),
      currentDailyBudget: Number(req.body.current_daily_budget ?? 0),
      marketplaceFeePercent: Number(req.body.marketplace_fee_percent ?? 0),
      marketplaceFixedFees: Number(req.body.marketplace_fixed_fees ?? 0),
      shippingSubsidy: Number(req.body.shipping_subsidy ?? 0),
      otherCosts: Number(req.body.other_costs ?? 0)
    };
    if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: "currency harus kode 3 huruf" });
    for (const [key, value] of Object.entries(values)) {
      if (!Number.isFinite(value) || value < 0) return res.status(400).json({ error: key + " harus angka non-negatif" });
    }
    if (values.reservePercent > 100 || values.marketplaceFeePercent > 100) {
      return res.status(400).json({ error: "Persentase tidak boleh melebihi 100" });
    }
    const autoModeEnabled = req.body.auto_mode_enabled === true;
    const ownerAutoApproval = req.body.owner_auto_approval === true;
    const result = await pool.query(
      \`INSERT INTO shopee_store_settings(
        shop_id,currency,daily_cap,reserve_percent,target_roas,current_daily_budget,
        marketplace_fee_percent,marketplace_fixed_fees,shipping_subsidy,other_costs,
        auto_mode_enabled,owner_auto_approval
      ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT(shop_id) DO UPDATE SET
        currency=EXCLUDED.currency,daily_cap=EXCLUDED.daily_cap,
        reserve_percent=EXCLUDED.reserve_percent,target_roas=EXCLUDED.target_roas,
        current_daily_budget=EXCLUDED.current_daily_budget,
        marketplace_fee_percent=EXCLUDED.marketplace_fee_percent,
        marketplace_fixed_fees=EXCLUDED.marketplace_fixed_fees,
        shipping_subsidy=EXCLUDED.shipping_subsidy,other_costs=EXCLUDED.other_costs,
        auto_mode_enabled=EXCLUDED.auto_mode_enabled,
        owner_auto_approval=EXCLUDED.owner_auto_approval,updated_at=NOW()
      RETURNING *\`,
      [shopId,currency,values.dailyCap,values.reservePercent,values.targetRoas,
       values.currentDailyBudget,values.marketplaceFeePercent,values.marketplaceFixedFees,
       values.shippingSubsidy,values.otherCosts,autoModeEnabled,ownerAutoApproval]
    );
    res.json({ shopId, settings: result.rows[0] });
  } catch (e) { next(e); }
});

app.get("/api/shopee/orders/profitability", requireAppKey, async (req, res, next) => {
  try {
    const shopId = String(req.query.shop_id || "");
    const startTime = Number(req.query.time_from);
    const endTime = Number(req.query.time_to);
    if (!/^\d+$/.test(shopId)) return res.status(400).json({ error: "shop_id wajib berupa angka" });
    if (!Number.isInteger(startTime) || !Number.isInteger(endTime) || startTime <= 0 || endTime <= startTime) {
      return res.status(400).json({ error: "time_from dan time_to harus Unix timestamp valid" });
    }
    if (endTime - startTime > 15 * 24 * 60 * 60) {
      return res.status(400).json({ error: "Rentang waktu maksimum 15 hari per permintaan Shopee" });
    }

    const accessToken = await getShopToken(shopId);
    const listPath = "/api/v2/order/get_order_list";
    const detailPath = "/api/v2/order/get_order_detail";
    const orderIds = [];
    let cursor = "";
    let pageCount = 0;
    let more = true;

    while (more && pageCount < 20) {
      const timestamp = Math.floor(Date.now() / 1000);
      const page = await shopeeRequest(listPath, {
        timestamp, accessToken, shopId,
        extraParams: {
          time_range_field: "create_time",
          time_from: String(startTime),
          time_to: String(endTime),
          page_size: "100",
          cursor,
          response_optional_fields: "order_status"
        }
      });
      const response = page.response || {};
      for (const order of (response.order_list || [])) {
        if (order.order_sn) orderIds.push(String(order.order_sn));
      }
      more = response.more === true;
      cursor = String(response.next_cursor || "");
      pageCount += 1;
      if (more && !cursor) throw new Error("Shopee menandai halaman berikutnya tetapi cursor kosong");
    }
    if (more) return res.status(413).json({ error: "Jumlah pesanan melebihi batas aman 2.000; persempit rentang waktu" });

    const details = [];
    for (let i = 0; i < orderIds.length; i += 50) {
      const batch = orderIds.slice(i, i + 50);
      const timestamp = Math.floor(Date.now() / 1000);
      const detail = await shopeeRequest(detailPath, {
        timestamp, accessToken, shopId,
        extraParams: {
          order_sn_list: batch.join(","),
          response_optional_fields: "item_list,total_amount,order_status,create_time,update_time,currency"
        }
      });
      details.push(...(detail.response?.order_list || []));
    }

    const costsResult = await pool.query(
      "SELECT item_id::text, model_id::text, unit_cost::text, currency FROM shopee_product_costs WHERE shop_id=$1",
      [shopId]
    );
    const summary = summarizeShopeeOrders(details, costsResult.rows);

    res.json({
      shopId,
      timeFrom: startTime,
      timeTo: endTime,
      ordersFetched: summary.orders.length,
      statusCounts: summary.statusCounts,
      completed: summary.completed,
      orders: summary.orders
    });
  } catch (e) { next(e); }
});

// Product cost (HPP) is maintained separately for every Shopee shop and item/model.
app.get("/api/shopee/product-costs", requireAppKey, async (req, res, next) => {
  try {
    const shopId = String(req.query.shop_id || "");
    if (!/^\d+$/.test(shopId)) return res.status(400).json({ error: "shop_id wajib berupa angka" });
    await getShopToken(shopId);
    const result = await pool.query(
      "SELECT item_id, model_id, sku, unit_cost, currency, updated_at FROM shopee_product_costs WHERE shop_id=$1 ORDER BY item_id, model_id",
      [shopId]
    );
    res.json({ shopId, productCosts: result.rows });
  } catch (e) { next(e); }
});

app.put("/api/shopee/product-costs", requireAppKey, async (req, res, next) => {
  try {
    const shopId = String(req.body.shop_id || "");
    const itemId = String(req.body.item_id || "");
    const modelId = String(req.body.model_id ?? "0");
    const sku = String(req.body.sku ?? "").trim().slice(0, 100);
    const currency = String(req.body.currency || "IDR").toUpperCase();
    const unitCost = Number(req.body.unit_cost);
    if (!/^\d+$/.test(shopId) || !/^\d+$/.test(itemId) || !/^\d+$/.test(modelId)) {
      return res.status(400).json({ error: "shop_id, item_id, dan model_id harus berupa angka" });
    }
    if (!Number.isFinite(unitCost) || unitCost < 0 || unitCost > 999999999999) {
      return res.status(400).json({ error: "unit_cost harus angka non-negatif yang valid" });
    }
    if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: "currency harus kode mata uang 3 huruf" });
    await getShopToken(shopId);
    const result = await pool.query(
      `INSERT INTO shopee_product_costs(shop_id,item_id,model_id,sku,unit_cost,currency)
       VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT(shop_id,item_id,model_id) DO UPDATE SET
         sku=EXCLUDED.sku, unit_cost=EXCLUDED.unit_cost, currency=EXCLUDED.currency, updated_at=NOW()
       RETURNING item_id,model_id,sku,unit_cost,currency,updated_at`,
      [shopId, itemId, modelId, sku, unitCost, currency]
    );
    res.status(200).json({ shopId, productCost: result.rows[0] });
  } catch (e) { next(e); }
});

// Read-only campaign-level reporting so inefficient ads can be isolated per product.
app.get("/api/shopee/ads/campaign-performance", requireAppKey, async (req, res, next) => {
  try {
    const shopId = String(req.query.shop_id || "");
    if (!/^\\d+$/.test(shopId)) return res.status(400).json({ error: "shop_id wajib berupa angka" });
    const { start_date, end_date } = validateAdsDateRange(req.query.start_date, req.query.end_date);
    const accessToken = await getShopToken(shopId);

    const campaignIds = [];
    const seen = new Set();
    let offset = 0;
    let hasNextPage = true;
    let pages = 0;
    while (hasNextPage && pages < 20) {
      const page = await shopeeRequest("/api/v2/ads/get_product_level_campaign_id_list", {
        timestamp: Math.floor(Date.now() / 1000), accessToken, shopId,
        extraParams: { ad_type: "all", offset: String(offset), limit: "100" }
      });
      const response = page.response || {};
      for (const campaign of (response.campaign_list || [])) {
        const id = String(campaign.campaign_id || "");
        if (/^\\d+$/.test(id) && !seen.has(id)) {
          seen.add(id);
          campaignIds.push(id);
        }
      }
      hasNextPage = response.has_next_page === true;
      offset += 100;
      pages += 1;
    }
    if (hasNextPage) {
      return res.status(413).json({ error: "Jumlah kampanye melebihi batas aman 2.000; hubungi dukungan untuk proses bertahap" });
    }

    const responseGroups = [];
    for (let i = 0; i < campaignIds.length; i += 100) {
      const performance = await shopeeRequest("/api/v2/ads/get_product_campaign_daily_performance", {
        timestamp: Math.floor(Date.now() / 1000), accessToken, shopId,
        extraParams: {
          start_date,
          end_date,
          campaign_id_list: campaignIds.slice(i, i + 100).join(",")
        }
      });
      if (!Array.isArray(performance.response)) {
        throw new Error("Shopee mengembalikan format performa kampanye yang tidak dikenali");
      }
      responseGroups.push(...performance.response);
    }

    const { aggregateProductCampaignPerformance } = await import("./shopee-campaign-performance.js");
    const campaigns = aggregateProductCampaignPerformance({ response: responseGroups });
    res.json({
      shopId,
      period: { start_date, end_date },
      campaignCount: campaigns.length,
      campaignIdsFetched: campaignIds.length,
      campaigns,
      source: "SHOPEE_PRODUCT_CAMPAIGN_DAILY",
      executionAllowed: false
    });
  } catch (e) { next(e); }
});

app.get("/api/shopee/ads/balance", requireAppKey, async (req, res, next) => {
  try {
    const shopId = String(req.query.shop_id || "");
    if (!/^\d+$/.test(shopId)) return res.status(400).json({ error: "shop_id wajib berupa angka" });
    const accessToken = await getShopToken(shopId);
    const path = "/api/v2/ads/get_total_balance";
    const timestamp = Math.floor(Date.now() / 1000);
    const data = await shopeeRequest(path, { timestamp, accessToken, shopId });
    res.json({ shopId, ...data });
  } catch (e) { next(e); }
});

app.get("/api/shopee/ads/daily-performance", requireAppKey, async (req, res, next) => {
  try {
    const shopId = String(req.query.shop_id || "");
    if (!/^\d+$/.test(shopId)) return res.status(400).json({ error: "shop_id wajib berupa angka" });
    const { start_date, end_date } = validateAdsDateRange(req.query.start_date, req.query.end_date);
    const accessToken = await getShopToken(shopId);
    const path = "/api/v2/ads/get_all_cpc_ads_daily_performance";
    const timestamp = Math.floor(Date.now() / 1000);
    const data = await shopeeRequest(path, {
      timestamp, accessToken, shopId, extraParams: { start_date, end_date }
    });
    const summary = aggregateCpcDailyPerformance(data);
    res.json({ shopId, start_date, end_date, summary, daily: data.response });
  } catch (e) { next(e); }
});

// Unified read-only report: same shop and matching date window for orders and CPC ads.
// Marketplace fees remain estimates until a verified settlement feed is integrated.
app.get("/api/shopee/store-profitability", requireAppKey, async (req, res, next) => {
  try {
    const shopId = String(req.query.shop_id || "");
    const startTime = Number(req.query.time_from);
    const endTime = Number(req.query.time_to);
    if (!/^\d+$/.test(shopId)) return res.status(400).json({ error: "shop_id wajib berupa angka" });
    if (!Number.isSafeInteger(startTime) || !Number.isSafeInteger(endTime) || startTime <= 0 || endTime <= startTime) {
      return res.status(400).json({ error: "time_from dan time_to harus Unix timestamp valid" });
    }
    if (endTime - startTime > 15 * 24 * 60 * 60) {
      return res.status(400).json({ error: "Rentang pesanan maksimum 15 hari; persempit periode" });
    }
    const startDate = new Date(startTime * 1000).toISOString().slice(0, 10).split("-").reverse().join("-");
    const endDate = new Date(endTime * 1000).toISOString().slice(0, 10).split("-").reverse().join("-");
    if (startDate === endDate) return res.status(400).json({ error: "Laporan CPC harian memerlukan minimal dua tanggal; endpoint hourly belum tersedia" });
    validateAdsDateRange(startDate, endDate);

    const accessToken = await getShopToken(shopId);
    const orderIds = [];
    let cursor = "";
    let more = true;
    let pages = 0;
    while (more && pages < 20) {
      const timestamp = Math.floor(Date.now() / 1000);
      const page = await shopeeRequest("/api/v2/order/get_order_list", {
        timestamp, accessToken, shopId,
        extraParams: {
          time_range_field: "create_time", time_from: String(startTime), time_to: String(endTime),
          page_size: "100", cursor, response_optional_fields: "order_status"
        }
      });
      const response = page.response || {};
      for (const order of (response.order_list || [])) if (order.order_sn) orderIds.push(String(order.order_sn));
      more = response.more === true;
      cursor = String(response.next_cursor || "");
      pages += 1;
      if (more && !cursor) throw new Error("Shopee menandai halaman berikutnya tetapi cursor kosong");
    }
    if (more) return res.status(413).json({ error: "Pesanan melebihi batas 2.000; persempit periode" });

    const details = [];
    for (let i = 0; i < orderIds.length; i += 50) {
      const timestamp = Math.floor(Date.now() / 1000);
      const detail = await shopeeRequest("/api/v2/order/get_order_detail", {
        timestamp, accessToken, shopId,
        extraParams: {
          order_sn_list: orderIds.slice(i, i + 50).join(","),
          response_optional_fields: "item_list,total_amount,order_status,create_time,update_time,currency"
        }
      });
      details.push(...(detail.response?.order_list || []));
    }

    const [costResult, settingsResult, adsResponse] = await Promise.all([
      pool.query("SELECT item_id::text, model_id::text, unit_cost::text, currency FROM shopee_product_costs WHERE shop_id=$1", [shopId]),
      pool.query("SELECT * FROM shopee_store_settings WHERE shop_id=$1", [shopId]),
      shopeeRequest("/api/v2/ads/get_all_cpc_ads_daily_performance", {
        timestamp: Math.floor(Date.now() / 1000), accessToken, shopId,
        extraParams: { start_date: startDate, end_date: endDate }
      })
    ]);
    const sales = summarizeShopeeOrders(details, costResult.rows);
    const ads = aggregateCpcDailyPerformance(adsResponse);
    const settings = settingsResult.rows[0] || {};
    const currency = sales.orders[0]?.currency || settings.currency || "IDR";
    const report = buildStoreNetProfitability({
      shopId, currency,
      sales: sales.completed,
      ads: { spend: ads.expense, attributedGmv: ads.gmv, actualRoas: ads.actualRoas, orders: ads.orders },
      fees: {
        marketplaceFeePercent: Number(settings.marketplace_fee_percent || 0),
        marketplaceFixedFees: Number(settings.marketplace_fixed_fees || 0),
        shippingSubsidy: Number(settings.shipping_subsidy || 0),
        otherCosts: Number(settings.other_costs || 0),
        settlementVerified: false
      },
      budget: {
        balance: 0,
        dailyCap: Number(settings.daily_cap || 0),
        reservePercent: Number(settings.reserve_percent ?? 20),
        currentDailyBudget: Number(settings.current_daily_budget || 0),
        spendToday: ads.expense,
        targetRoas: Number(settings.target_roas || 0)
      }
    });
    res.json({
      period: { timeFrom: startTime, timeTo: endTime, adsStartDate: startDate, adsEndDate: endDate },
      shopId,
      report,
      dataCoverage: {
        orders: "SHOPEE_ORDER_API",
        hpp: report.hppCoverageComplete ? "COMPLETE_FOR_COMPLETED_LINES" : "MISSING_HPP_LINES",
        ads: "SHOPEE_CPC_DAILY",
        marketplaceFees: "ESTIMATED_NOT_SETTLED",
        adsBalance: "NOT_INCLUDED_IN_THIS_REPORT"
      },
      orderStatusCounts: sales.statusCounts
    });
  } catch (e) { next(e); }
});

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) console.error("Request failed:", err.message);
  res.status(status).json({ error: status === 500 ? "Internal server error" : err.message, ...(err.details ? { details: err.details } : {}) });
});

if (!pool) console.error("DATABASE_URL is missing");
app.listen(PORT, async () => {
  try { if (pool) await initDb(); console.log(`AI Marketing Engine API listening on ${PORT}`); }
  catch (e) { console.error("Database initialization failed:", e.message); process.exit(1); }
});
