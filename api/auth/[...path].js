const NEON_AUTH_BASE_URL = process.env.NEON_AUTH_BASE_URL;

module.exports = async function authProxy(req, res) {
  if (!NEON_AUTH_BASE_URL) return res.status(503).json({ error: "Neon Auth belum dikonfigurasi" });
  const path = Array.isArray(req.query.path) ? req.query.path : [];
  const safePath = path.map(part => encodeURIComponent(String(part))).join("/");
  const target = new URL(safePath, NEON_AUTH_BASE_URL.replace(/\/$/, "") + "/");
  if (req.url && req.url.includes("?")) target.search = req.url.slice(req.url.indexOf("?"));
  const headers = {
    accept: req.headers.accept || "application/json",
    origin: req.headers.origin || (req.headers.host ? "https://" + req.headers.host : ""),
    "user-agent": req.headers["user-agent"] || "AI-Marketing-Engine"
  };
  for (const key of ["content-type", "cookie"]) {
    if (req.headers[key]) headers[key] = req.headers[key];
  }
  const init = { method: req.method, headers, redirect: "manual", cache: "no-store" };
  if (!["GET", "HEAD"].includes(req.method)) {
    if (req.body !== undefined) {
      headers["content-type"] = headers["content-type"] || "application/json";
      init.body = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
    }
  }
  try {
    const upstream = await fetch(target, init);
    const cookies = typeof upstream.headers.getSetCookie === "function"
      ? upstream.headers.getSetCookie()
      : (upstream.headers.get("set-cookie") ? [upstream.headers.get("set-cookie")] : []);
    for (const cookie of cookies) {
      const rewritten = cookie.replace(/;\\s*Domain=[^;]+/ig, "");
      res.append("Set-Cookie", rewritten);
    }
    const contentType = upstream.headers.get("content-type");
    if (contentType) res.setHeader("Content-Type", contentType);
    res.status(upstream.status);
    if (req.method === "HEAD" || upstream.status === 204) return res.end();
    const body = Buffer.from(await upstream.arrayBuffer());
    return res.send(body);
  } catch (error) {
    console.error("Neon Auth proxy failed:", error.message);
    return res.status(502).json({ error: "Neon Auth tidak dapat dihubungi" });
  }
};
