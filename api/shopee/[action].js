const crypto = require("node:crypto");
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000
});
const AUTH_URL = (process.env.NEON_AUTH_BASE_URL || "").replace(/\/$/, "");
const PARTNER_ID = process.env.SHOPEE_PARTNER_ID;
const PARTNER_KEY = process.env.SHOPEE_PARTNER_KEY;
const REDIRECT_URL = process.env.SHOPEE_REDIRECT_URL;
const API_HOST = (process.env.SHOPEE_API_HOST || "https://partner.shopeemobile.com").replace(/\/$/, "");

function jsonError(res, status, message) {
  return res.status(status).json({ error: message });
}
async function currentUser(req) {
  if (!AUTH_URL) throw Object.assign(new Error("Neon Auth belum dikonfigurasi"), { status: 503 });
  const cookie = req.headers.cookie;
  if (!cookie) throw Object.assign(new Error("Silakan masuk terlebih dahulu"), { status: 401 });
  const response = await fetch(AUTH_URL + "/get-session", {
    method: "GET",
    headers: {
      cookie,
      origin: req.headers.origin || ("https://" + req.headers.host),
      accept: "application/json"
    },
    cache: "no-store",
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw Object.assign(new Error("Sesi login tidak valid atau kedaluwarsa"), { status: 401 });
  const payload = await response.json();
  const user = payload && (payload.user || payload.data?.user || payload.session?.user || payload.data?.session?.user);
  if (!user || !user.id) throw Object.assign(new Error("Silakan masuk terlebih dahulu"), { status: 401 });
  return user;
}
function encryptionKey() {
  const raw = process.env.TOKEN_ENCRYPTION_KEY || "";
  if (raw.length < 32) throw new Error("TOKEN_ENCRYPTION_KEY belum disetel dengan benar");
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}
function seal(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(v => v.toString("base64url")).join(".");
}
function unseal(value) {
  const [iv, tag, encrypted] = value.split(".").map(v => Buffer.from(v, "base64url"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
function signature(path, timestamp, accessToken = "", shopId = "") {
  const base = accessToken
    ? String(PARTNER_ID) + path + timestamp + accessToken + shopId
    : String(PARTNER_ID) + path + timestamp;
  return crypto.createHmac("sha256", PARTNER_KEY).update(base).digest("hex");
}
function shopeeReady() {
  return Boolean(PARTNER_ID && PARTNER_KEY && REDIRECT_URL && process.env.TOKEN_ENCRYPTION_KEY);
}
async function shopeeRequest(path, { timestamp, accessToken = "", signToken = accessToken, shopId = "", body, extraParams = {} }) {
  const params = new URLSearchParams({
    partner_id: String(PARTNER_ID),
    timestamp: String(timestamp),
    sign: signature(path, timestamp, signToken, shopId),
    ...extraParams
  });
  if (accessToken) params.set("access_token", accessToken);
  if (shopId) params.set("shop_id", String(shopId));
  const response = await fetch(API_HOST + path + "?" + params.toString(), {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) {
    const error = new Error("Permintaan ke Shopee gagal");
    error.status = 502;
    error.details = { upstreamStatus: response.status, code: data.error || "upstream_error", message: data.message || "" };
    throw error;
  }
  return data;
}
async function consumeState(state) {
  const hash = crypto.createHash("sha256").update(state).digest("hex");
  const result = await pool.query(
    "DELETE FROM public.shopee_oauth_states WHERE state_hash=$1 AND expires_at > NOW() RETURNING owner_user_id",
    [hash]
  );
  return result.rows[0]?.owner_user_id || null;
}
async function getShopToken(ownerId, shopId) {
  const result = await pool.query(
    "SELECT * FROM public.shopee_shops WHERE owner_user_id=$1 AND shop_id=$2",
    [ownerId, shopId]
  );
  if (!result.rowCount) throw Object.assign(new Error("Toko belum terhubung ke akun ini"), { status: 404 });
  let shop = result.rows[0];
  if (new Date(shop.expires_at).getTime() < Date.now() + 5 * 60 * 1000) {
    const path = "/api/v2/auth/access_token/get";
    const timestamp = Math.floor(Date.now() / 1000);
    const refreshToken = unseal(shop.refresh_token_enc);
    const refreshed = await shopeeRequest(path, {
      timestamp,
      signToken: refreshToken,
      shopId,
      body: { partner_id: Number(PARTNER_ID), refresh_token: refreshToken, shop_id: Number(shopId) }
    });
    if (!refreshed.access_token || !refreshed.refresh_token) throw new Error("Refresh token Shopee gagal");
    shop = (await pool.query(
      "UPDATE public.shopee_shops SET access_token_enc=$3, refresh_token_enc=$4, expires_at=$5, updated_at=NOW() WHERE owner_user_id=$1 AND shop_id=$2 RETURNING *",
      [ownerId, shopId, seal(refreshed.access_token), seal(refreshed.refresh_token), new Date(Date.now() + Number(refreshed.expire_in || 0) * 1000)]
    )).rows[0];
  }
  return unseal(shop.access_token_enc);
}

module.exports = async function shopeeApi(req, res) {
  const action = Array.isArray(req.query.path) ? req.query.path[0] : req.query.action;
  try {
    if (!process.env.DATABASE_URL) return jsonError(res, 503, "Database Neon belum dikonfigurasi");
    if (!shopeeReady()) return jsonError(res, 503, "Kredensial Shopee Open Platform belum dikonfigurasi");
    await pool.query("SELECT 1");
    if (action === "callback" && req.method === "GET") {
      const { code, shop_id: shopId, state, error } = req.query;
      if (error) return res.status(400).send("Otorisasi Shopee dibatalkan atau ditolak. Silakan kembali ke aplikasi.");
      if (typeof code !== "string" || typeof state !== "string" || !/^\\d+$/.test(String(shopId || ""))) {
        return res.status(400).send("Parameter callback Shopee tidak lengkap.");
      }
      const ownerId = await consumeState(state);
      if (!ownerId) return res.status(400).send("State tidak valid atau kedaluwarsa. Ulangi koneksi toko dari aplikasi.");
      const path = "/api/v2/auth/token/get";
      const timestamp = Math.floor(Date.now() / 1000);
      const tokens = await shopeeRequest(path, {
        timestamp,
        body: { partner_id: Number(PARTNER_ID), code, shop_id: Number(shopId), timestamp }
      });
      if (!tokens.access_token || !tokens.refresh_token) throw new Error("Shopee tidak mengembalikan token akses");
      await pool.query(
        `INSERT INTO public.shopee_shops(owner_user_id, shop_id, access_token_enc, refresh_token_enc, expires_at)
         VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(owner_user_id, shop_id) DO UPDATE SET
           access_token_enc=EXCLUDED.access_token_enc,
           refresh_token_enc=EXCLUDED.refresh_token_enc,
           expires_at=EXCLUDED.expires_at,
           updated_at=NOW()`,
        [ownerId, String(shopId), seal(tokens.access_token), seal(tokens.refresh_token), new Date(Date.now() + Number(tokens.expire_in || 0) * 1000)]
      );
      return res.status(200).send("<!doctype html><html lang='id'><meta charset='utf-8'><meta name='viewport' content='width=device-width'><title>Toko terhubung</title><body style='font:16px system-ui;background:#07152b;color:#eef6ff;padding:32px'><h2>Toko Shopee berhasil terhubung</h2><p>Kembali ke AI Marketing Engine untuk melihat toko Anda.</p></body></html>");
    }
    if (!["GET"].includes(req.method)) return jsonError(res, 405, "Method tidak diizinkan");
    const user = await currentUser(req);
    if (action === "connect") {
      const state = crypto.randomBytes(32).toString("base64url");
      const hash = crypto.createHash("sha256").update(state).digest("hex");
      await pool.query(
        "INSERT INTO public.shopee_oauth_states(state_hash, owner_user_id, expires_at) VALUES($1,$2,NOW()+INTERVAL '10 minutes')",
        [hash, user.id]
      );
      const path = "/api/v2/shop/auth_partner";
      const timestamp = Math.floor(Date.now() / 1000);
      const url = new URL(API_HOST + path);
      url.search = new URLSearchParams({
        partner_id: String(PARTNER_ID),
        timestamp: String(timestamp),
        sign: signature(path, timestamp),
        redirect: REDIRECT_URL,
        state
      }).toString();
      return res.status(200).json({ authorizationUrl: url.toString(), expiresInSeconds: 600 });
    }
    if (action === "shops") {
      const shops = await pool.query(
        "SELECT shop_id, shop_name, expires_at, updated_at FROM public.shopee_shops WHERE owner_user_id=$1 ORDER BY updated_at DESC",
        [user.id]
      );
      return res.status(200).json({ shops: shops.rows });
    }
    if (action === "products") {
      const shopId = String(req.query.shop_id || "");
      if (!/^\\d+$/.test(shopId)) return jsonError(res, 400, "shop_id wajib berupa angka");
      const accessToken = await getShopToken(user.id, shopId);
      const offset = Math.max(0, Math.min(1000000, Number(req.query.offset || 0) || 0));
      const pageSize = Math.max(1, Math.min(100, Number(req.query.page_size || 50) || 50));
      const path = "/api/v2/product/get_item_list";
      const timestamp = Math.floor(Date.now() / 1000);
      const data = await shopeeRequest(path, {
        timestamp, accessToken, shopId,
        extraParams: { offset: String(offset), page_size: String(pageSize), item_status: "NORMAL" }
      });
      return res.status(200).json(data);
    }
    return jsonError(res, 404, "Endpoint Shopee tidak ditemukan");
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("Shopee API request failed:", error.message);
    return res.status(status).json({
      error: status === 500 ? "Internal server error" : error.message,
      ...(error.details ? { details: error.details } : {})
    });
  }
};
