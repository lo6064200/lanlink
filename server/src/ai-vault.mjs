import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/**
 * Small at-rest encryption helper for provider API keys.
 * The random master key lives beside the database and never leaves the server.
 * Back it up with lanlink.db; losing it only means keys must be re-entered.
 */
export class AiVault {
  constructor(dataDir) {
    const envSecret = String(process.env.LANLINK_AI_SECRET || "").trim();
    if (envSecret) {
      this.key = crypto.createHash("sha256").update(envSecret).digest();
      return;
    }
    const file = path.join(dataDir, "ai-master.key");
    let raw = null;
    try { raw = fs.readFileSync(file); } catch {}
    if (!raw || raw.length !== 32) {
      raw = crypto.randomBytes(32);
      fs.writeFileSync(file, raw, { mode: 0o600 });
      try { fs.chmodSync(file, 0o600); } catch {}
    }
    this.key = raw;
  }

  encrypt(plain) {
    const text = String(plain ?? "");
    if (!text) return "";
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return ["v1", iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(".");
  }

  decrypt(encoded) {
    const text = String(encoded || "");
    if (!text) return "";
    const parts = text.split(".");
    if (parts.length !== 4 || parts[0] !== "v1") throw new Error("无法识别的加密数据格式");
    const decipher = crypto.createDecipheriv("aes-256-gcm", this.key, Buffer.from(parts[1], "base64"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64")), decipher.final()]).toString("utf8");
  }
}

/** Safe display hint: never expose more than the last four characters. */
export function apiKeyHint(value) {
  const s = String(value || "").trim();
  if (!s) return "";
  return s.length <= 4 ? "••••" : "••••" + s.slice(-4);
}

export function validateApiKey(value) {
  const s = String(value ?? "").trim();
  if (!s) return "";
  if (s.length < 8 || s.length > 512 || /\s/.test(s)) return null;
  return s;
}
