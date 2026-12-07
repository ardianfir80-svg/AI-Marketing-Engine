const { Pool } = require("pg");
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 4,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000
});
const AUTH_URL = (process.env.NEON_AUTH_BASE_URL || "").replace(/\/$/, "");

async function currentUser(req) {
  if (!AUTH_URL) throw Object.assign(new Error("Neon Auth belum dikonfigurasi"), { status: 503 });
  const cookie = req.headers.cookie;
  if (!cookie) throw Object.assign(new Error("Silakan masuk terlebih dahulu"), { status: 401 });
  const response = await fetch(AUTH_URL + "/get-session", {
    headers: { cookie, origin: req.headers.origin || ("https://" + req.headers.host), accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw Object.assign(new Error("Sesi login tidak valid atau kedaluwarsa"), { status: 401 });
  const payload = await response.json();
  const user = payload && (payload.user || payload.data?.user || payload.session?.user || payload.data?.session?.user);
  if (!user || !user.id) throw Object.assign(new Error("Silakan masuk terlebih dahulu"), { status: 401 });
  return user;
}

module.exports = async function syncApi(req, res) {
  try {
    if (!process.env.DATABASE_URL) return res.status(503).json({ error: "Database belum dikonfigurasi" });
    if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ error: "Method tidak diizinkan" });
    const user = await currentUser(req);
    if (req.method === "GET") {
      const result = await pool.query(
        "SELECT payload, client_updated_at, updated_at FROM public.ame_user_snapshots WHERE owner_user_id=$1",
        [user.id]
      );
      return res.status(200).json({ snapshot: result.rows[0] || null });
    }
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const updatedAt = Number(body.updatedAt);
    if (!Number.isSafeInteger(updatedAt) || updatedAt < 0 || !Array.isArray(body.stores) || body.stores.length > 5) {
      return res.status(400).json({ error: "Format snapshot tidak valid" });
    }
    const payload = { stores: body.stores, currentStoreId: String(body.currentStoreId || "") };
    const serialized = JSON.stringify(payload);
    if (Buffer.byteLength(serialized, "utf8") > 1500000) return res.status(413).json({ error: "Data lokal terlalu besar untuk sinkronisasi" });
    const saved = await pool.query(
      `INSERT INTO public.ame_user_snapshots(owner_user_id,payload,client_updated_at)
       VALUES($1,$2::jsonb,$3)
       ON CONFLICT(owner_user_id) DO UPDATE SET
         payload=EXCLUDED.payload,
         client_updated_at=EXCLUDED.client_updated_at,
         updated_at=NOW()
       WHERE public.ame_user_snapshots.client_updated_at <= EXCLUDED.client_updated_at
       RETURNING payload,client_updated_at,updated_at`,
      [user.id, serialized, updatedAt]
    );
    if (saved.rowCount) return res.status(200).json({ accepted: true, snapshot: saved.rows[0] });
    const latest = await pool.query(
      "SELECT payload,client_updated_at,updated_at FROM public.ame_user_snapshots WHERE owner_user_id=$1",
      [user.id]
    );
    return res.status(200).json({ accepted: false, conflict: true, snapshot: latest.rows[0] || null });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("Snapshot sync failed:", error.message);
    return res.status(status).json({ error: status === 500 ? "Internal server error" : error.message });
  }
};
