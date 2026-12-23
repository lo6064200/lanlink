const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function pad(n) { return String(n).padStart(2, "0"); }
export function fmtClock(ts) {
  const d = new Date(ts || 0);
  return pad(d.getHours()) + ":" + pad(d.getMinutes());
}
export function fmtDateKey(ts) {
  const d = new Date(ts || 0);
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}
export function fmtDateLabel(ts) {
  const d = new Date(ts || 0); const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((today.getTime() - day) / 86400000);
  if (diff === 0) return "今天";
  if (diff === 1) return "昨天";
  if (diff > 1 && diff < 7) return WEEKDAYS[d.getDay()];
  if (d.getFullYear() === today.getFullYear()) return (d.getMonth() + 1) + "月" + d.getDate() + "日";
  return d.getFullYear() + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日";
}
export function fmtListTime(ts) {
  if (!ts) return "";
  const d = new Date(ts); const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((today.getTime() - day) / 86400000);
  if (diff === 0) return fmtClock(ts);
  if (diff === 1) return "昨天";
  if (diff > 1 && diff < 7) return WEEKDAYS[d.getDay()];
  return (d.getMonth() + 1) + "/" + d.getDate();
}
export function fmtLastSeen(ts) {
  if (!ts) return "很久之前在线";
  const diff = Date.now() - ts;
  if (diff < 60000) return "刚刚在线";
  if (diff < 3600000) return Math.floor(diff / 60000) + " 分钟前在线";
  if (diff < 86400000 && fmtDateKey(ts) === fmtDateKey(Date.now())) return "今天 " + fmtClock(ts) + " 在线";
  return fmtDateLabel(ts) + " " + fmtClock(ts) + " 在线";
}
export function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB";
  return (n / 1024 / 1024 / 1024).toFixed(2) + " GB";
}
export function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  return Math.floor(s / 60) + ":" + pad(s % 60);
}
export function initials(name) {
  const text = String(name || "?").trim();
  if (!text) return "?";
  const chars = Array.from(text);
  return chars.slice(0, 1).join("").toUpperCase();
}
const GRADIENTS = [
  ["#34d399", "#0d9488"], ["#60a5fa", "#2563eb"], ["#818cf8", "#4f46e5"], ["#fb923c", "#ea580c"],
  ["#f472b6", "#db2777"], ["#a78bfa", "#7c3aed"], ["#22d3ee", "#0891b2"], ["#a3e635", "#65a30d"],
  ["#fbbf24", "#d97706"], ["#f87171", "#dc2626"],
];
export function avatarBackground(name) {
  const text = String(name || "?");
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  const pair = GRADIENTS[hash % GRADIENTS.length];
  return "linear-gradient(135deg, " + pair[0] + ", " + pair[1] + ")";
}
export function escapeRegExp(text) { return String(text).replace(/[.*+?^$()|[\]\\]/g, "\\$&"); }

export function fileKind(name, mime) {
  const m = String(mime || "").toLowerCase();
  const ext = String(name || "").toLowerCase().split(".").pop() || "";
  if (m.startsWith("image/")) return { key: "image", label: "图片" };
  if (m.startsWith("video/")) return { key: "video", label: "视频" };
  if (m.startsWith("audio/")) return { key: "audio", label: "音频" };
  if (m === "application/pdf" || ext === "pdf") return { key: "pdf", label: "PDF" };
  if (["doc", "docx", "odt", "rtf"].includes(ext)) return { key: "doc", label: "Word 文档" };
  if (["xls", "xlsx", "ods", "csv"].includes(ext)) return { key: "sheet", label: "表格" };
  if (["ppt", "pptx", "odp"].includes(ext)) return { key: "slide", label: "演示文稿" };
  if (["zip", "rar", "7z", "tar", "gz"].includes(ext)) return { key: "archive", label: "压缩包" };
  if (["js", "ts", "jsx", "tsx", "json", "html", "css", "py", "java", "go", "rs", "c", "cpp", "h", "md", "txt", "log", "xml", "yml", "yaml", "sql", "sh", "bat", "ps1"].includes(ext) || m.startsWith("text/")) return { key: "text", label: "文本" };
  return { key: "file", label: "文件" };
}
export function isTextPreviewable(file) {
  const k = fileKind(file.name, file.mime);
  return ["text", "sheet"].includes(k.key) && k.key !== "sheet" || file.mime === "application/json" || file.mime.startsWith("text/");
}
export function msgPreview(m) {
  if (!m) return "";
  if (m.revokedAt) return "消息已撤回";
  if (m.type === "system") return m.content || "系统消息";
  if (m.type === "text") return String(m.content || "").replace(/\s+/g, " ").slice(0, 90);
  if (m.type === "image") return "[图片]" + (m.content ? " " + m.content : "");
  if (m.type === "voice") return "[语音]" + (m.content ? " " + m.content : "");
  if (m.type === "video") return "[视频]" + (m.content ? " " + m.content : "");
  if (m.type === "file") return "[文件] " + (m.file ? m.file.name : (m.content || ""));
  return m.content || "";
}
export function conversationPreview(c) {
  const m = c.lastMessage;
  if (!m) return "还没有消息，打个招呼吧";
  if (m.type === "system") return m.content || "系统消息";
  const body = msgPreview(m);
  if (c.type === "group" && m.sender) return m.sender.nickname + "：" + body;
  return body;
}
export function sortConversations(list) {
  return list.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || ((b.lastActivityAt || b.updatedAt || 0) - (a.lastActivityAt || a.updatedAt || 0)) || (b.id - a.id));
}
