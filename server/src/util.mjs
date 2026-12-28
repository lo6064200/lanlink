export class HttpError extends Error {
  constructor(status, message, code = "ERROR") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const now = () => Date.now();

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function publicSettings(db) {
  const rows = db.query("SELECT key, value FROM settings").all();
  const raw = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const registrationMode = ["closed", "approval", "open"].includes(raw.registration_mode)
    ? raw.registration_mode
    : (raw.allow_registration === "1" ? "open" : "closed");
  return {
    siteName: raw.site_name || "邻语 LANLink",
    mode: raw.mode === "community" ? "community" : "enterprise",
    registrationMode,
    allowRegistration: registrationMode === "open",
    allowUserCreateGroup: raw.allow_user_create_group === "1",
    friendOnlyGroupMembers: raw.friend_only_group_members === "1",
    maxUploadMb: Math.max(1, Math.min(200, Number(raw.max_upload_mb) || 50)),
  };
}

export function adminSettings(db) {
  const rows = db.query("SELECT key, value FROM settings").all();
  const raw = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    ...publicSettings(db),
    registrationMode: publicSettings(db).registrationMode,
    sensitiveWords: raw.sensitive_words || "",
    maxUploadMb: Math.max(1, Math.min(200, Number(raw.max_upload_mb) || 50)),
  };
}

export function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, (m) => "\\" + m);
}

export function censorText(text, rawWords) {
  const words = String(rawWords || "")
    .split(/[\n,，、;；]+/)
    .map((w) => w.trim())
    .filter(Boolean);
  let output = String(text);
  let filtered = false;
  for (const word of words) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(escaped, "gi");
    if (re.test(output)) {
      filtered = true;
      output = output.replace(re, "*".repeat(Math.max(2, Math.min(8, [...word].length))));
    }
  }
  return { content: output, filtered };
}

export function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function clampInt(value, min, max, fallback) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function normalizeUsername(value) {
  return String(value || "").trim();
}

export function validateUsername(value) {
  const v = normalizeUsername(value);
  if (!/^[\p{L}\p{N}_]{2,24}$/u.test(v)) {
    throw new HttpError(400, "用户名需为 2–24 位中文、字母、数字或下划线", "BAD_USERNAME");
  }
  return v;
}

export function validatePassword(value) {
  const v = String(value || "");
  if (v.length < 6 || v.length > 128) {
    throw new HttpError(400, "密码长度需为 6–128 位", "BAD_PASSWORD");
  }
  return v;
}

export function sanitizeFileName(name) {
  const raw = String(name || "未命名文件").replace(/[\r\n\0]/g, "").trim();
  const base = raw.split(/[\\/]/).pop() || "未命名文件";
  return base.slice(0, 180) || "未命名文件";
}

export function isValidAvatar(value) {
  if (value === "" || value == null) return true;
  return typeof value === "string" && value.length <= 400000 && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value);
}
