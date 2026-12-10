import express from "express";
import helmet from "helmet";
import pg from "pg";
import crypto from "node:crypto";
import { isProviderConfigured, publishSocialPost } from "./social-publishers.js";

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
  `);
  await pool.query("DELETE FROM shopee_oauth_states WHERE created_at < NOW() - INTERVAL '30 minutes'");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS social_posts (
      id BIGSERIAL PRIMARY KEY,
      platform TEXT NOT NULL CHECK (platform IN ('facebook','instagram','tiktok','youtube')),
      caption TEXT NOT NULL,
      media_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
      scheduled_at TIMESTAMPTZ,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','approved','scheduled','publishing','published','failed','needs_review','cancelled')),
      approved_at TIMESTAMPTZ,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      next_attempt_at TIMESTAMPTZ,
      provider_post_id TEXT,
      provider_post_url TEXT,
      last_error TEXT,
      published_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 5;
    ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ;
    ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS provider_post_id TEXT;
    ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS provider_post_url TEXT;
    ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS last_error TEXT;
    ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;
    ALTER TABLE social_posts DROP CONSTRAINT IF EXISTS social_posts_status_check;
    ALTER TABLE social_posts ADD CONSTRAINT social_posts_status_check
      CHECK (status IN ('draft','pending_approval','approved','scheduled','publishing','published','failed','needs_review','cancelled'));
    DROP INDEX IF EXISTS social_posts_status_schedule_idx;
    CREATE INDEX social_posts_status_schedule_idx
      ON social_posts(status, scheduled_at, next_attempt_at);
    CREATE TABLE IF NOT EXISTS social_post_attempts (
      id BIGSERIAL PRIMARY KEY,
      post_id BIGINT NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      outcome TEXT NOT NULL CHECK (outcome IN ('published','retrying','failed','needs_review')),
      provider_post_id TEXT,
      error_message TEXT,
      attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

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


function validHttpsMediaUrls(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 10) return null;
  const allowed = (process.env.MEDIA_ALLOWED_HOSTS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  for (const item of value) {
    if (typeof item !== "string" || item.length > 2048) return null;
    try {
      const url = new URL(item);
      const host = url.hostname.toLowerCase();
      if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") ||
          !allowed.some(domain => host === domain || host.endsWith(`.${domain}`))) return null;
    } catch { return null; }
  }
  return value;
}

// Creates a draft or a scheduled post awaiting explicit owner approval.
// Approved posts are handled by the server-side provider worker below.
app.post("/api/social/posts", requireAppKey, async (req, res, next) => {
  try {
    const { platform, caption, mediaUrls, scheduledAt } = req.body || {};
    const allowed = ["facebook", "instagram", "tiktok", "youtube"];
    if (!allowed.includes(platform)) return res.status(400).json({ error: "Platform tidak didukung" });
    if (typeof caption !== "string" || !caption.trim() || caption.length > 10000) {
      return res.status(400).json({ error: "caption wajib diisi (maksimal 10.000 karakter)" });
    }
    const urls = validHttpsMediaUrls(mediaUrls);
    if (!urls) return res.status(400).json({ error: "mediaUrls harus berupa maksimal 10 URL HTTPS" });
    let date = null;
    if (scheduledAt !== undefined && scheduledAt !== null && scheduledAt !== "") {
      date = new Date(scheduledAt);
      if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
        return res.status(400).json({ error: "scheduledAt harus berupa waktu mendatang yang valid" });
      }
    }
    const status = date ? "pending_approval" : "draft";
    const result = await pool.query(`
      INSERT INTO social_posts(platform,caption,media_urls,scheduled_at,status)
      VALUES($1,$2,$3::jsonb,$4,$5)
      RETURNING id,platform,caption,media_urls,scheduled_at,status,created_at
    `, [platform, caption.trim(), JSON.stringify(urls), date, status]);
    res.status(201).json({ post: result.rows[0], note: "Konten tersimpan. Jadwal akan menunggu persetujuan sebelum diterbitkan." });
  } catch (e) { next(e); }
});

app.get("/api/social/posts", requireAppKey, async (req, res, next) => {
  try {
    const status = typeof req.query.status === "string" ? req.query.status : null;
    const allowed = ["draft","pending_approval","approved","scheduled","publishing","published","failed","needs_review","cancelled"];
    if (status && !allowed.includes(status)) return res.status(400).json({ error: "Filter status tidak valid" });
    const result = await pool.query(`
      SELECT id,platform,caption,media_urls,scheduled_at,status,approved_at,attempt_count,provider_post_id,provider_post_url,last_error,published_at,created_at,updated_at
      FROM social_posts
      WHERE ($1::text IS NULL OR status=$1)
      ORDER BY COALESCE(scheduled_at,created_at) ASC
      LIMIT 100
    `, [status]);
    res.json({ posts: result.rows });
  } catch (e) { next(e); }
});

app.post("/api/social/posts/:id/approve", requireAppKey, async (req, res, next) => {
  try {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: "ID posting tidak valid" });
    const result = await pool.query(`
      UPDATE social_posts
      SET status=CASE WHEN scheduled_at IS NOT NULL THEN 'scheduled' ELSE 'approved' END,
          approved_at=NOW(), updated_at=NOW()
      WHERE id=$1 AND status IN ('draft','pending_approval')
      RETURNING id,platform,caption,media_urls,scheduled_at,status,approved_at
    `, [req.params.id]);
    if (!result.rowCount) return res.status(409).json({ error: "Posting tidak ditemukan atau bukan menunggu persetujuan" });
    res.json({ post: result.rows[0], note: "Persetujuan dicatat. Worker akan menerbitkan saat jadwal tiba dan konektor platform tersedia." });
  } catch (e) { next(e); }
});

app.post("/api/social/posts/:id/cancel", requireAppKey, async (req, res, next) => {
  try {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: "ID posting tidak valid" });
    const result = await pool.query(`
      UPDATE social_posts SET status='cancelled',updated_at=NOW()
      WHERE id=$1 AND status IN ('draft','pending_approval','approved','scheduled')
      RETURNING id,status
    `, [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: "Posting tidak ditemukan atau sudah tidak dapat dibatalkan" });
    res.json({ post: result.rows[0] });
  } catch (e) { next(e); }
});


// Scheduler: only owner-approved posts are eligible. A missing provider configuration
// leaves the post queued rather than falsely reporting a successful publication.
let socialWorkerRunning = false;
async function processSocialQueue() {
  if (!pool || socialWorkerRunning) return;
  socialWorkerRunning = true;
  let claimed = [];
  try {
    const candidates = await pool.query(`
      SELECT id, platform FROM social_posts
      WHERE status IN ('approved','scheduled')
        AND (scheduled_at IS NULL OR scheduled_at <= NOW())
        AND (next_attempt_at IS NULL OR next_attempt_at <= NOW())
        AND attempt_count < max_attempts
      ORDER BY COALESCE(scheduled_at, created_at) ASC
      LIMIT 20
    `);
    const ready = candidates.rows.filter(row => isProviderConfigured(row.platform));
    for (const candidate of ready) {
      const result = await pool.query(`
        UPDATE social_posts SET status='publishing', attempt_count=attempt_count+1, updated_at=NOW()
        WHERE id=$1 AND status IN ('approved','scheduled')
        RETURNING *
      `, [candidate.id]);
      if (result.rowCount) claimed.push(result.rows[0]);
    }
    for (const post of claimed) {
      try {
        const published = await publishSocialPost(post);
        await pool.query(`
          UPDATE social_posts SET status='published', provider_post_id=$2, provider_post_url=$3,
            published_at=NOW(), last_error=NULL, next_attempt_at=NULL, updated_at=NOW()
          WHERE id=$1
        `, [post.id, published.id || null, published.url || null]);
        await pool.query(`
          INSERT INTO social_post_attempts(post_id,platform,outcome,provider_post_id)
          VALUES($1,$2,'published',$3)
        `, [post.id, post.platform, published.id || null]);
      } catch (error) {
        const message = String(error.message || "Provider error").slice(0, 1000);
        const needsReview = error.code === "PROVIDER_PENDING";
        const retryable = !needsReview && (error.status === 429 || error.status >= 500 || error.name === "TypeError");
        const retry = retryable && post.attempt_count < post.max_attempts;
        const outcome = needsReview ? "needs_review" : retry ? "retrying" : "failed";
        const delayMinutes = Math.min(360, 2 ** Math.min(post.attempt_count, 8));
        await pool.query(`
          UPDATE social_posts SET status=$2, last_error=$3,
            next_attempt_at=CASE WHEN $4 THEN NOW() + ($5 * INTERVAL '1 minute') ELSE NULL END,
            updated_at=NOW()
          WHERE id=$1
        `, [post.id, needsReview ? "needs_review" : retry ? "scheduled" : "failed", message, retry, delayMinutes]);
        await pool.query(`
          INSERT INTO social_post_attempts(post_id,platform,outcome,error_message)
          VALUES($1,$2,$3,$4)
        `, [post.id, post.platform, outcome, message]);
      }
    }
  } catch (error) {
    console.error("Social publishing worker failed:", error.message);
  } finally {
    socialWorkerRunning = false;
  }
}
const socialWorkerTimer = setInterval(() => { void processSocialQueue(); }, 30000);
socialWorkerTimer.unref();

app.get("/api/social/automation/status", requireAppKey, async (_req, res, next) => {
  try {
    const counts = await pool.query(`
      SELECT status, COUNT(*)::int AS count FROM social_posts GROUP BY status
    `);
    res.json({
      scheduler: "running",
      intervalSeconds: 30,
      platforms: {
        facebook: isProviderConfigured("facebook"),
        instagram: isProviderConfigured("instagram"),
        tiktok: isProviderConfigured("tiktok"),
        youtube: isProviderConfigured("youtube")
      },
      posts: Object.fromEntries(counts.rows.map(row => [row.status, row.count]))
    });
  } catch (e) { next(e); }
});

app.get("/api/social/posts/:id/attempts", requireAppKey, async (req, res, next) => {
  try {
    if (!/^\\d+$/.test(req.params.id)) return res.status(400).json({ error: "ID posting tidak valid" });
    const result = await pool.query(`
      SELECT platform,outcome,provider_post_id,error_message,attempted_at
      FROM social_post_attempts WHERE post_id=$1 ORDER BY attempted_at DESC LIMIT 20
    `, [req.params.id]);
    res.json({ attempts: result.rows });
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
