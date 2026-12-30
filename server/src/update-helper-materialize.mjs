import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";

export function updateHelperName(kind, platform) {
  if (platform === "win32") return kind === "client" ? "LANLink-Client-Update.exe" : "LANLink-Update.exe";
  return kind === "client" ? "LANLink-Update-Client" : "LANLink-Update-Server";
}

// Materialize the signed-bundle helper from the current executable next to the
// real portable/installed executable. Never throws: an unwritable directory
// leaves the update available as a manual download instead of breaking startup.
export function materializeEmbeddedHelper({ map, kind, platform, arch, dir }) {
  try {
    const packed = map && map[`${platform}/${arch}/${kind}`];
    if (typeof packed !== "string" || !packed) return null;
    const bytes = zlib.gunzipSync(Buffer.from(packed, "base64"));
    const digest = crypto.createHash("sha256").update(bytes).digest("hex");
    const dest = path.join(dir, updateHelperName(kind, platform));
    let same = false;
    try { same = crypto.createHash("sha256").update(fs.readFileSync(dest)).digest("hex") === digest; } catch {}
    if (!same) {
      const tmp = dest + ".tmp-" + process.pid;
      fs.writeFileSync(tmp, bytes, { mode: 0o755 });
      try { fs.chmodSync(tmp, 0o755); } catch {}
      fs.renameSync(tmp, dest);
    }
    return dest;
  } catch { return null; }
}
