//! src/ui/format.js · 界面文本、缩略图、表情和时间的通用格式。
export function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatAvatarUrl(url, size = 96) {
  if (!url) return "https://i0.hdslb.com/bfs/face/member/noface.jpg";
  const clean = String(url).replace(/^http:/, "https:");
  if (clean.includes("hdslb.com") && !clean.includes("@")) {
    return `${clean}@${size}w_${size}h_1c_1s.webp`;
  }
  return clean;
}

export function formatCoverUrl(url) {
  if (!url) return "https://i0.hdslb.com/bfs/archive/layer/noface.jpg";
  const clean = String(url).replace(/^http:/, "https:");
  if (clean.includes("hdslb.com") && !clean.includes("@")) {
    return `${clean}@320w_200h_1c.webp`;
  }
  return clean;
}

export function formatStickerUrl(url) {
  if (!url) return "";
  const clean = String(url).replace(/^http:/, "https:");
  if (clean.includes("hdslb.com") && !clean.includes("@")) {
    return `${clean}@96h.webp`;
  }
  return clean;
}

export function formatTimeShort(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

export function formatOnlineCount(num) {
  const n = Number(num || 0);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n >= 10000) return `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}万`;
  return String(n);
}
