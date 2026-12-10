import { setTimeout as sleep } from "node:timers/promises";

const GRAPH_VERSION = process.env.META_GRAPH_VERSION || "v27.0";
const MAX_VIDEO_BYTES = 256 * 1024 * 1024;

function required(name) {
  const value = process.env[name];
  if (!value) {
    const error = new Error(`Platform belum dikonfigurasi: ${name}`);
    error.code = "PROVIDER_NOT_CONFIGURED";
    throw error;
  }
  return value;
}
async function jsonRequest(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(45000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || (data.error && data.error.code !== "ok") || data.error_description) {
    const error = new Error(data.error?.message || data.error_description || `Provider HTTP ${response.status}`);
    error.status = response.status;
    error.providerCode = data.error?.code || data.error || null;
    throw error;
  }
  return data;
}
function assertAllowedMediaUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("URL media tidak valid"); }
  const allowed = (process.env.MEDIA_ALLOWED_HOSTS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") ||
      !allowed.some(domain => host === domain || host.endsWith(`.${domain}`))) {
    const error = new Error("Host media tidak ada dalam MEDIA_ALLOWED_HOSTS atau URL bukan HTTPS aman");
    error.code = "MEDIA_HOST_NOT_ALLOWED";
    throw error;
  }
  return url.toString();
}
function firstMedia(post) {
  const media = Array.isArray(post.media_urls) ? post.media_urls : [];
  if (!media.length) {
    const error = new Error("Platform ini memerlukan URL media HTTPS");
    error.code = "MEDIA_REQUIRED";
    throw error;
  }
  return assertAllowedMediaUrl(media[0]);
}
function looksLikeVideo(url) {
  return /\.(mp4|mov|m4v|webm)(?:$|[?#])/i.test(url);
}

async function publishFacebook(post) {
  const pageId = required("META_FACEBOOK_PAGE_ID");
  const token = required("META_PAGE_ACCESS_TOKEN");
  const media = (post.media_urls || [])[0];
  const edge = media && !looksLikeVideo(media) ? "photos" : media ? "videos" : "feed";
  const form = new URLSearchParams({ access_token: token });
  if (edge === "photos") { form.set("url", media); form.set("caption", post.caption); }
  else if (edge === "videos") { form.set("file_url", media); form.set("description", post.caption); }
  else form.set("message", post.caption);
  const data = await jsonRequest(`https://graph.facebook.com/${GRAPH_VERSION}/${pageId}/${edge}`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form
  });
  return { id: data.id || data.post_id, url: data.id ? `https://facebook.com/${data.id}` : null };
}

async function publishInstagram(post) {
  const userId = required("META_INSTAGRAM_USER_ID");
  const token = required("META_PAGE_ACCESS_TOKEN");
  const media = firstMedia(post);
  const video = looksLikeVideo(media);
  const params = new URLSearchParams({
    access_token: token,
    caption: post.caption,
    ...(video ? { media_type: "REELS", video_url: media } : { image_url: media })
  });
  const container = await jsonRequest(`https://graph.facebook.com/${GRAPH_VERSION}/${userId}/media`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: params
  });
  if (!container.id) throw new Error("Instagram tidak mengembalikan creation_id");
  if (video) {
    for (let i = 0; i < 30; i++) {
      await sleep(5000);
      const status = await jsonRequest(`https://graph.facebook.com/${GRAPH_VERSION}/${container.id}?fields=status_code&access_token=${encodeURIComponent(token)}`);
      if (status.status_code === "FINISHED") break;
      if (status.status_code === "ERROR" || status.status_code === "EXPIRED") throw new Error("Pemrosesan video Instagram gagal");
      if (i === 29) throw new Error("Pemrosesan video Instagram melewati batas waktu");
    }
  }
  const published = await jsonRequest(`https://graph.facebook.com/${GRAPH_VERSION}/${userId}/media_publish`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ creation_id: container.id, access_token: token })
  });
  return { id: published.id, url: null };
}

async function publishTikTok(post) {
  const token = required("TIKTOK_ACCESS_TOKEN");
  const videoUrl = firstMedia(post);
  if (!looksLikeVideo(videoUrl)) {
    const error = new Error("TikTok Direct Post saat ini memerlukan video MP4/MOV dari URL HTTPS");
    error.code = "MEDIA_TYPE_UNSUPPORTED";
    throw error;
  }
  const creator = await jsonRequest("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8" },
    body: "{}"
  });
  const options = creator.data?.privacy_level_options || [];
  const privacy = process.env.TIKTOK_PRIVACY_LEVEL || "SELF_ONLY";
  if (!options.includes(privacy)) {
    const error = new Error("Privasi TikTok yang dikonfigurasi tidak tersedia untuk akun ini");
    error.code = "TIKTOK_PRIVACY_NOT_ALLOWED";
    throw error;
  }
  const initialized = await jsonRequest("https://open.tiktokapis.com/v2/post/publish/video/init/", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8" },
    body: JSON.stringify({
      post_info: { title: post.caption.slice(0, 2200), privacy_level: privacy, disable_comment: false, disable_duet: false, disable_stitch: false },
      source_info: { source: "PULL_FROM_URL", video_url: videoUrl }
    })
  });
  if (!initialized.data?.publish_id) throw new Error("TikTok tidak mengembalikan publish_id");
  for (let i = 0; i < 36; i++) {
    await sleep(5000);
    const status = await jsonRequest("https://open.tiktokapis.com/v2/post/publish/status/fetch/", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ publish_id: initialized.data.publish_id })
    });
    const state = status.data?.status;
    if (state === "PUBLISH_COMPLETE") return { id: initialized.data.publish_id, url: null };
    if (state === "FAILED") throw new Error(status.data?.fail_reason || "Publikasi TikTok gagal");
  }
  const timeout = new Error("Status publikasi TikTok belum final; periksa dashboard TikTok sebelum mencoba ulang agar tidak menggandakan posting");
  timeout.code = "PROVIDER_PENDING";
  throw timeout;
}

async function getYouTubeAccessToken() {
  const form = new URLSearchParams({
    client_id: required("YOUTUBE_CLIENT_ID"),
    client_secret: required("YOUTUBE_CLIENT_SECRET"),
    refresh_token: required("YOUTUBE_REFRESH_TOKEN"),
    grant_type: "refresh_token"
  });
  const token = await jsonRequest("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form
  });
  return token.access_token;
}
async function readLimitedBody(response, maxBytes) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new Error("Ukuran video melebihi batas worker 256 MB");
  if (!response.body) throw new Error("Penyimpanan media tidak mengembalikan isi video");
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("Ukuran video melebihi batas worker 256 MB");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}
async function publishYouTube(post) {
  const token = await getYouTubeAccessToken();
  const mediaUrl = firstMedia(post);
  if (!looksLikeVideo(mediaUrl)) {
    const error = new Error("YouTube Shorts memerlukan file video");
    error.code = "MEDIA_TYPE_UNSUPPORTED";
    throw error;
  }
  const fileResponse = await fetch(mediaUrl, { redirect: "manual", signal: AbortSignal.timeout(60000) });
  if (fileResponse.status >= 300 && fileResponse.status < 400) throw new Error("URL video tidak boleh mengalihkan ke host lain");
  if (!fileResponse.ok) throw new Error("Gagal mengambil file video dari penyimpanan media");
  const bytes = await readLimitedBody(fileResponse, MAX_VIDEO_BYTES);
  if (!bytes.length) throw new Error("File video kosong");
  const mime = fileResponse.headers.get("content-type") || "video/mp4";
  const metadata = {
    snippet: { title: (post.caption.split("\n")[0] || "Video baru").slice(0, 100), description: post.caption, categoryId: "22" },
    status: { privacyStatus: process.env.YOUTUBE_DEFAULT_PRIVACY || "private", selfDeclaredMadeForKids: false }
  };
  const start = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": mime, "x-upload-content-length": String(bytes.length)
    },
    body: JSON.stringify(metadata),
    signal: AbortSignal.timeout(45000)
  });
  if (!start.ok) throw new Error(`YouTube upload initialization failed: HTTP ${start.status}`);
  const uploadUrl = start.headers.get("location");
  if (!uploadUrl) throw new Error("YouTube tidak mengembalikan resumable upload URL");
  const uploaded = await jsonRequest(uploadUrl, {
    method: "PUT", headers: { "content-type": mime, "content-length": String(bytes.length) }, body: bytes
  });
  return { id: uploaded.id, url: uploaded.id ? `https://youtube.com/shorts/${uploaded.id}` : null };
}

export function isProviderConfigured(platform) {
  if (platform === "facebook") return Boolean(process.env.META_FACEBOOK_PAGE_ID && process.env.META_PAGE_ACCESS_TOKEN);
  if (platform === "instagram") return Boolean(process.env.META_INSTAGRAM_USER_ID && process.env.META_PAGE_ACCESS_TOKEN);
  if (platform === "tiktok") return Boolean(process.env.TIKTOK_ACCESS_TOKEN);
  if (platform === "youtube") return Boolean(process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET && process.env.YOUTUBE_REFRESH_TOKEN);
  return false;
}
export async function publishSocialPost(post) {
  if (post.platform === "facebook") return publishFacebook(post);
  if (post.platform === "instagram") return publishInstagram(post);
  if (post.platform === "tiktok") return publishTikTok(post);
  if (post.platform === "youtube") return publishYouTube(post);
  throw new Error("Platform tidak didukung");
}
