// Server-side update channel for the official Moli browser runtime. The updater
// only downloads the fixed official GitHub release assets, verifies the
// release API's size/SHA-256, keeps every platform runtime versioned and can
// atomically switch to the previous verified version.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { HttpError } from "./util.mjs";
import {
  MOLI_VERSION, MOLI_TARGETS, MOLI_ARCHIVES, moliSha256, materializeMoliFeature,
} from "../../shared/moli-feature.mjs";

export const MOLI_RELEASES_LATEST = "https://api.github.com/repos/lexmount/moli/releases/latest";
export const MOLI_RELEASE_BASE = "https://github.com/lexmount/moli/releases";
const MAX_RELEASE_JSON = 2 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 160 * 1024 * 1024;
const MAX_BINARY_BYTES = 256 * 1024 * 1024;
const MAX_NOTES = 4000;
const VERSION_RE = /^\d+\.\d+\.\d+$/;

function updErr(status, message, code) { return new HttpError(status, message, code); }
function validVersion(v) { return typeof v === "string" && VERSION_RE.test(v) && v.length <= 32; }
function versionParts(v) { return String(v).split(".").map((x) => Number(x)); }
export function compareMoliVersions(a, b) {
  const left = versionParts(a), right = versionParts(b);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  return 0;
}
function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp-" + process.pid + "-" + Date.now();
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
async function readLimitedBody(res, max, label) {
  const declared = Number(res.headers && res.headers.get ? res.headers.get("content-length") || 0 : 0);
  if (Number.isFinite(declared) && declared > max) throw new Error(label + " 超过允许的大小上限");
  if (!res.body || typeof res.body.getReader !== "function") {
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > max) throw new Error(label + " 超过允许的大小上限");
    return data;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > max) { try { await reader.cancel(); } catch {} throw new Error(label + " 超过允许的大小上限"); }
    chunks.push(Buffer.from(part.value));
  }
  return Buffer.concat(chunks, total);
}

/** Parse the GitHub release payload without trusting any caller-supplied URL. */
export function parseOfficialMoliRelease(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw updErr(502, "Moli 官方版本信息格式不正确", "MOLI_BAD_RELEASE");
  if (raw.draft || raw.prerelease) throw updErr(502, "Moli 官方最新版本不是稳定发布版", "MOLI_BAD_RELEASE");
  const tag = String(raw.tag_name || "").trim();
  const match = /^v?(\d+\.\d+\.\d+)$/.exec(tag);
  if (!match || !validVersion(match[1])) throw updErr(502, "Moli 官方版本标签无效", "MOLI_BAD_RELEASE");
  const version = match[1];
  if (!Array.isArray(raw.assets)) throw updErr(502, "Moli 官方发布缺少资产列表", "MOLI_BAD_RELEASE");
  const assets = {};
  for (const target of Object.keys(MOLI_TARGETS)) {
    const expected = MOLI_ARCHIVES[target];
    const hits = raw.assets.filter((a) => a && a.name === expected.archive);
    if (hits.length !== 1) throw updErr(502, "Moli 官方发布缺少或重复了 " + target + " 安装包", "MOLI_BAD_RELEASE");
    const a = hits[0];
    const size = Number(a.size);
    const digest = String(a.digest || "").toLowerCase();
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_ARCHIVE_BYTES || !/^sha256:[0-9a-f]{64}$/.test(digest)) {
      throw updErr(502, "Moli 官方发布中 " + target + " 安装包缺少有效的大小或摘要", "MOLI_BAD_RELEASE");
    }
    assets[target] = {
      target, archive: expected.archive, size, sha256: digest.slice(7),
      url: MOLI_RELEASE_BASE + "/download/v" + version + "/" + expected.archive,
    };
  }
  const published = typeof raw.published_at === "string" && !Number.isNaN(Date.parse(raw.published_at)) ? raw.published_at : "";
  return {
    version, tag: "v" + version,
    releaseUrl: MOLI_RELEASE_BASE + "/tag/v" + version,
    publishedAt: published,
    notes: String(raw.body || "").trim().slice(0, MAX_NOTES),
    assets,
  };
}

export class MoliUpdater {
  constructor(opts = {}) {
    if (!opts.root) throw new Error("MoliUpdater requires root");
    this.root = path.resolve(opts.root);
    this.packagesRoot = path.join(this.root, "moli-packages");
    this.statePath = path.join(this.root, "moli-update-state.json");
    this.fetchImpl = opts.fetchImpl || globalThis.fetch;
    this.releaseUrl = opts.releaseUrl || MOLI_RELEASES_LATEST;
    this.now = opts.now || Date.now;
    this.materialize = opts.materialize || materializeMoliFeature;
    this.gzipImpl = opts.gzipImpl || ((data) => zlib.gzipSync(data, { level: 9 }));
    this.minBinaryBytes = opts.minBinaryBytes ?? 1024 * 1024;
    this.maxBinaryBytes = opts.maxBinaryBytes ?? MAX_BINARY_BYTES;
    this.extractBinary = opts.extractBinary || null;
    this.onSwitch = opts.onSwitch || null;
    this._busy = null;
    this._progress = null;
    this._lastError = null;
    this.state = this._loadState();
  }

  _loadState() {
    const fallback = { schema: 1, current: MOLI_VERSION, previous: null, latest: null, updatedAt: null, lastUpdate: null };
    try {
      const raw = JSON.parse(fs.readFileSync(this.statePath, "utf8"));
      if (!raw || raw.schema !== 1 || !validVersion(raw.current)) return fallback;
      if (raw.previous !== null && raw.previous !== undefined && !validVersion(raw.previous)) return fallback;
      const latest = raw.latest && typeof raw.latest === "object" && validVersion(raw.latest.version) && raw.latest.assets ? raw.latest : null;
      return { schema: 1, current: raw.current, previous: raw.previous || null, latest, updatedAt: raw.updatedAt || null, lastUpdate: raw.lastUpdate || null };
    } catch { return fallback; }
  }

  _saveState() { atomicWrite(this.statePath, JSON.stringify(this.state, null, 2)); }
  get version() { return this.state.current || MOLI_VERSION; }

  _manifestPath(version) { return path.join(this.packagesRoot, version, "manifest.json"); }
  _readManifest(version) {
    if (!validVersion(version)) return null;
    try {
      const m = JSON.parse(fs.readFileSync(this._manifestPath(version), "utf8"));
      if (!m || m.schema !== 1 || m.version !== version || !m.targets || typeof m.targets !== "object") return null;
      for (const target of Object.keys(MOLI_TARGETS)) {
        const t = m.targets[target];
        if (!t || t.binary !== MOLI_TARGETS[target].binary || !/^[0-9a-f]{64}$/.test(t.binarySha256 || "") || !/^[0-9a-f]{64}$/.test(t.gzipSha256 || "")) return null;
      }
      return m;
    } catch { return null; }
  }

  /** Runtime metadata pinned in a job for the host that will execute it. */
  runtimeInfo(version, target) {
    if (!MOLI_TARGETS[target]) return null;
    if (version === MOLI_VERSION) {
      const base = MOLI_TARGETS[target];
      return { version, target, binary: base.binary, binarySha256: base.binarySha256, gzipSha256: base.gzipSha256, bundled: true };
    }
    const m = this._readManifest(version);
    const t = m && m.targets[target];
    return t ? { version, target, ...t, bundled: false } : null;
  }

  /** Read and re-verify a cached upgraded runtime for authenticated host download. */
  runtimePackage(version, target) {
    if (!MOLI_TARGETS[target]) throw updErr(400, "不支持的 Moli 运行平台", "MOLI_BAD_TARGET");
    if (version === MOLI_VERSION) throw updErr(409, "内置 Moli 运行时随客户端提供，无需下载", "MOLI_RUNTIME_BUNDLED");
    const info = this.runtimeInfo(version, target);
    if (!info) throw updErr(404, "服务器没有此版本的 Moli 运行时", "MOLI_RUNTIME_NOT_FOUND");
    let gzipped;
    try { gzipped = fs.readFileSync(path.join(this.packagesRoot, version, target, "moli-" + target + ".gz")); }
    catch { throw updErr(404, "服务器的 Moli 运行时文件不存在", "MOLI_RUNTIME_NOT_FOUND"); }
    if (gzipped.length !== info.gzipSize || moliSha256(gzipped) !== info.gzipSha256) throw updErr(500, "服务器缓存的 Moli 运行时校验失败", "MOLI_RUNTIME_CORRUPT");
    return { version, target, info, gzipped };
  }

  _publicLatest() {
    const l = this.state.latest;
    if (!l) return null;
    return {
      version: l.version, tag: l.tag, releaseUrl: l.releaseUrl, publishedAt: l.publishedAt || "",
      notes: l.notes || "", checkedAt: l.checkedAt || null,
    };
  }

  status() {
    const latest = this.state.latest;
    const current = this.version;
    return {
      bundledVersion: MOLI_VERSION, current,
      previous: this.state.previous || null,
      latest: this._publicLatest(),
      updateAvailable: !!latest && compareMoliVersions(latest.version, current) > 0,
      canRollback: !!this.state.previous,
      busy: !!this._busy,
      kind: this._busy ? this._busy.kind : "",
      phase: this._progress?.phase || (this._busy ? (this._busy.kind === "check" ? "checking" : this._busy.kind) : "idle"),
      progress: this._progress ? { ...this._progress } : null,
      lastError: this._lastError ? { ...this._lastError } : null,
      updatedAt: this.state.updatedAt || null,
      lastUpdate: this.state.lastUpdate || null,
      targets: Object.keys(MOLI_TARGETS),
    };
  }

  async _exclusive(kind, fn) {
    if (this._busy) throw updErr(409, "Moli 更新正在进行中，请稍候", "MOLI_UPDATE_BUSY");
    this._busy = { kind };
    try { return await fn(); }
    catch (err) {
      const code = err && err.code ? String(err.code) : "MOLI_UPDATE_FAILED";
      const message = String(err && err.message || err);
      this._lastError = { code, message, at: this.now() };
      if (err instanceof HttpError) throw err;
      throw updErr(502, "Moli 更新失败：" + message, code);
    } finally {
      this._busy = null;
      this._progress = null;
    }
  }

  async _fetchLatest() {
    let res;
    try {
      res = await this.fetchImpl(this.releaseUrl, {
        headers: { "User-Agent": "LanLink-Moli-Updater", "Accept": "application/vnd.github+json" },
        redirect: "follow",
      });
    } catch (err) { throw updErr(502, "无法连接 Moli 官方发布服务：" + String(err && err.message || err), "MOLI_UPDATE_NETWORK"); }
    if (!res || !res.ok) throw updErr(502, "检查 Moli 更新失败：官方发布服务返回 HTTP " + String(res && res.status || "无响应"), "MOLI_UPDATE_HTTP");
    let rawBytes;
    try { rawBytes = await readLimitedBody(res, MAX_RELEASE_JSON, "Moli 发布信息"); }
    catch (err) { throw updErr(502, "读取 Moli 发布信息失败：" + String(err && err.message || err), "MOLI_UPDATE_HTTP"); }
    let raw;
    try { raw = JSON.parse(rawBytes.toString("utf8")); }
    catch { throw updErr(502, "Moli 官方发布信息不是有效 JSON", "MOLI_BAD_RELEASE"); }
    return parseOfficialMoliRelease(raw);
  }

  async _refreshLatest() {
    const latest = await this._fetchLatest();
    latest.checkedAt = this.now();
    this.state.latest = latest;
    this._saveState();
    return latest;
  }

  async checkForUpdates() {
    return this._exclusive("check", async () => {
      await this._refreshLatest();
      this._lastError = null;
      return this.status();
    });
  }

  async _downloadArchive(asset, target) {
    let res;
    try { res = await this.fetchImpl(asset.url, { redirect: "follow", headers: { "User-Agent": "LanLink-Moli-Updater", Accept: "application/octet-stream" } }); }
    catch (err) { throw updErr(502, "下载 Moli " + target + " 官方包失败：" + String(err && err.message || err), "MOLI_DOWNLOAD_FAILED"); }
    if (!res || !res.ok) throw updErr(502, "下载 Moli " + target + " 官方包失败：HTTP " + String(res && res.status || "无响应"), "MOLI_DOWNLOAD_FAILED");
    const declared = Number(res.headers && res.headers.get ? res.headers.get("content-length") || 0 : 0);
    if (Number.isFinite(declared) && declared > 0 && declared !== asset.size) throw updErr(502, "Moli " + target + " 官方包大小与发布信息不一致", "MOLI_DOWNLOAD_BAD_SIZE");
    let data;
    try { data = await readLimitedBody(res, asset.size, "Moli " + target + " 官方包"); }
    catch (err) { throw updErr(502, String(err && err.message || err), "MOLI_DOWNLOAD_FAILED"); }
    if (data.length !== asset.size) throw updErr(502, "Moli " + target + " 官方包大小不一致：收到 " + data.length + " 字节，应为 " + asset.size, "MOLI_DOWNLOAD_BAD_SIZE");
    const digest = moliSha256(data);
    if (digest !== asset.sha256) throw updErr(502, "Moli " + target + " 官方包 SHA-256 校验失败，已拒绝安装", "MOLI_BAD_SHA256");
    return data;
  }

  async _unpackBinary(archiveBytes, target, version, asset) {
    if (this.extractBinary) return await this.extractBinary({ archiveBytes, target, version, asset, min: this.minBinaryBytes, max: this.maxBinaryBytes, base: MOLI_TARGETS[target], archives: MOLI_ARCHIVES[target] });
    const src = MOLI_ARCHIVES[target];
    const wanted = "moli-v" + version + "-" + src.rust + "/" + MOLI_TARGETS[target].binary;
    let files;
    try { files = await new Bun.Archive(new Uint8Array(archiveBytes)).files(); }
    catch { throw updErr(502, "无法解压 Moli " + target + " 官方包", "MOLI_BAD_ARCHIVE"); }
    let hit = null; let count = 0;
    for (const [name, entry] of files) {
      if (String(name).replace(/\\/g, "/") === wanted) { hit = entry; count++; }
    }
    if (count !== 1 || !hit || typeof hit.bytes !== "function") throw updErr(502, "Moli " + target + " 官方包中未找到唯一的 " + wanted, "MOLI_BAD_ARCHIVE");
    const binary = Buffer.from(await hit.bytes());
    if (binary.length < this.minBinaryBytes || binary.length > this.maxBinaryBytes) throw updErr(502, "Moli " + target + " 程序大小异常：" + binary.length + " 字节", "MOLI_BAD_ARCHIVE");
    return binary;
  }

  async _switchState(nextVersion, reason) {
    const old = this.version;
    if (reason === "upgrade") this.state.previous = old;
    else this.state.previous = null;
    this.state.current = nextVersion;
    this.state.updatedAt = this.now();
    this.state.lastUpdate = { from: old, to: nextVersion, at: this.now(), reason };
    this._saveState();
    this._lastError = null;
    if (this.onSwitch) { try { await this.onSwitch({ from: old, to: nextVersion, reason }); } catch {} }
  }

  async upgrade(opts = {}) {
    return this._exclusive("upgrade", async () => {
      const targets = Object.keys(MOLI_TARGETS);
      this._progress = { phase: "checking", index: 0, total: targets.length, target: "", bytes: 0, totalBytes: 0 };
      const latest = await this._refreshLatest();
      const expected = String(opts.expectedVersion || "");
      if (expected && expected !== latest.version) throw updErr(409, "官方最新版本已变为 " + latest.version + "，请重新检查更新", "MOLI_VERSION_CHANGED");
      if (compareMoliVersions(latest.version, this.version) <= 0) throw updErr(409, "当前已经是官方最新版本", "MOLI_ALREADY_LATEST");
      const manifest = { schema: 1, version: latest.version, createdAt: this.now(), releaseUrl: latest.releaseUrl, notes: latest.notes, targets: {} };
      const pkgRoot = path.join(this.packagesRoot, latest.version);
      fs.mkdirSync(pkgRoot, { recursive: true });
      let done = 0;
      let totalBytes = 0;
      for (const target of targets) totalBytes += latest.assets[target].size;
      for (const target of targets) {
        const asset = latest.assets[target];
        this._progress = { phase: "downloading", index: done, total: targets.length, target, bytes: 0, totalBytes };
        const archive = await this._downloadArchive(asset, target);
        this._progress = { phase: "verifying", index: done, total: targets.length, target, bytes: totalBytes, totalBytes };
        const binary = await this._unpackBinary(archive, target, latest.version, asset);
        const binarySha256 = moliSha256(binary);
        const gzipped = Buffer.from(this.gzipImpl(binary));
        const gzipSha256 = moliSha256(gzipped);
        const info = { binary: MOLI_TARGETS[target].binary, binarySha256, gzipSha256 };
        atomicWrite(path.join(pkgRoot, target, "moli-" + target + ".gz"), gzipped);
        this._progress = { phase: "installing", index: done, total: targets.length, target, bytes: totalBytes, totalBytes };
        this.materialize({ root: this.root, gzipped, target, version: latest.version, info });
        manifest.targets[target] = { ...info, gzipSize: gzipped.length, archiveSha256: asset.sha256, archiveSize: asset.size };
        done++;
      }
      atomicWrite(this._manifestPath(latest.version), JSON.stringify(manifest, null, 2));
      if (!this._readManifest(latest.version)) throw updErr(500, "Moli 新版本运行时清单校验失败", "MOLI_BAD_MANIFEST");
      await this._switchState(latest.version, "upgrade");
      this._progress = { phase: "done", index: targets.length, total: targets.length, target: "", bytes: totalBytes, totalBytes };
      return this.status();
    });
  }

  async rollback() {
    return this._exclusive("rollback", async () => {
      const previous = this.state.previous;
      if (!previous) throw updErr(409, "没有可以回退的已验证 Moli 版本", "MOLI_NO_PREVIOUS");
      if (previous !== MOLI_VERSION) {
        const m = this._readManifest(previous);
        if (!m) throw updErr(409, "上一个 Moli 版本的运行时清单缺失，无法安全回退", "MOLI_PREVIOUS_MISSING");
        for (const target of Object.keys(MOLI_TARGETS)) {
          const info = this.runtimeInfo(previous, target);
          let gz;
          try { gz = fs.readFileSync(path.join(this.packagesRoot, previous, target, "moli-" + target + ".gz")); }
          catch { throw updErr(409, "上一个 Moli 版本的运行时文件缺失，无法安全回退", "MOLI_PREVIOUS_MISSING"); }
          if (!info || gz.length !== info.gzipSize) throw updErr(409, "上一个 Moli 版本的运行时文件缺失，无法安全回退", "MOLI_PREVIOUS_MISSING");
          if (moliSha256(gz) !== info.gzipSha256) throw updErr(409, "上一个 Moli 版本的运行时校验失败，无法安全回退", "MOLI_PREVIOUS_CORRUPT");
        }
      }
      await this._switchState(previous, "rollback");
      return this.status();
    });
  }
}
