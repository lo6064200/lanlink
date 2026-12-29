import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { ensureBundledDshRuntime, BUNDLED_DSH_VERSION } from "../../shared/dsh-bundle.mjs";
import { HttpError, now } from "./util.mjs";

const REGISTRY = "https://registry.npmjs.org";
const META_TTL_MS = 10 * 60 * 1000;
const MAX_LOG = 120;

function readSetting(db, key) { return db.query("SELECT value FROM settings WHERE key = ?").get(key)?.value ?? ""; }
function putSetting(db, key, value) { db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value ?? "")); }
function parseVersion(value) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(value || "").trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] || "", raw: String(value).replace(/^v/, "") };
}
export function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return String(a).localeCompare(String(b));
  for (const key of ["major", "minor", "patch"]) if (x[key] !== y[key]) return x[key] - y[key];
  if (!x.pre && y.pre) return 1; if (x.pre && !y.pre) return -1;
  return x.pre === y.pre ? 0 : (x.pre < y.pre ? -1 : 1);
}
function validateVersion(version) {
  const raw = String(version || "").trim().replace(/^v/, "");
  if (!parseVersion(raw) || raw.length > 80) throw new HttpError(400, "DSH 版本号格式不正确", "BAD_DSH_VERSION");
  return raw;
}

/** Admin-managed DSH runtime discovery, npm-based upgrade, activation and rollback. */
export class DshUpgradeService {
  constructor({ db, dataDir, broadcast, fetchImpl, npmCommand, env, registry, spawnImpl }) {
    this.db = db;
    this.dataDir = path.resolve(dataDir);
    this.dir = path.join(this.dataDir, "dsh-upgrades");
    this.broadcast = broadcast;
    this.fetchImpl = fetchImpl || globalThis.fetch;
    this.registry = String(registry || env?.LANLINK_DSH_REGISTRY || REGISTRY).replace(/\/+$/, "");
    this.npmCommand = npmCommand || env?.LANLINK_NPM_COMMAND || (process.platform === "win32" ? "npm.cmd" : "npm");
    this.env = env || process.env;
    this.spawnImpl = spawnImpl || spawn;
    this.job = null;
    this._lastCheck = null;
    fs.mkdirSync(this.dir, { recursive: true });
    try { this._state = JSON.parse(fs.readFileSync(path.join(this.dir, "state.json"), "utf8")); } catch { this._state = null; }
  }

  currentVersion() {
    const custom = readSetting(this.db, "ai_dsh_command") || readSetting(this.db, "ai_dsh_entry");
    const stored = readSetting(this.db, "ai_dsh_version");
    if (!custom) return { version: BUNDLED_DSH_VERSION, source: "bundled", custom: false };
    return { version: stored || "custom", source: "custom", custom: true };
  }

  status() {
    const cur = this.currentVersion();
    return {
      current: cur.version, source: cur.source, bundledVersion: BUNDLED_DSH_VERSION,
      latest: readSetting(this.db, "ai_dsh_update_latest") || "",
      updateAvailable: !!readSetting(this.db, "ai_dsh_update_latest") && compareVersions(readSetting(this.db, "ai_dsh_update_latest"), cur.version) > 0,
      checkedAt: Number(readSetting(this.db, "ai_dsh_update_checked_at") || 0) || null,
      platform: process.platform, arch: process.arch, nodeVersion: process.versions.node,
      npmCommand: this.npmCommand, installDir: this.dir,
      job: this.job ? { ...this.job, log: this.job.log.slice(-30) } : null,
      canRollback: !!(this._state && this._state.previous), rollbackVersion: this._state?.previous?.version || "",
    };
  }

  async _metadata(version) {
    const name = "@deepseek-ai/dsh";
    const url = this.registry + "/" + encodeURIComponent("@deepseek-ai").replace("%40", "@") + "%2Fdsh" + (version ? "/" + encodeURIComponent(version) : "/latest");
    let res;
    try { res = await this.fetchImpl(url, { headers: { accept: "application/json", "user-agent": "LANLink-DSH-Updater/1.8" }, signal: AbortSignal.timeout(20000) }); }
    catch (err) { throw new HttpError(502, "无法连接 npm 注册表检查 DSH 版本：" + String(err?.message || err).slice(0, 200), "DSH_REGISTRY_UNREACHABLE"); }
    if (!res.ok) throw new HttpError(502, "npm 注册表返回 HTTP " + res.status, "DSH_REGISTRY_ERROR");
    let data; try { data = await res.json(); } catch { throw new HttpError(502, "npm 注册表返回了无效 JSON", "DSH_REGISTRY_ERROR"); }
    const resolved = data.version || version;
    if (!parseVersion(resolved)) throw new HttpError(502, "npm 注册表没有返回有效的 DSH 版本", "DSH_REGISTRY_ERROR");
    return { version: resolved, tarball: data.dist?.tarball || "", integrity: data.dist?.integrity || "", engines: data.engines || {}, name };
  }

  async check() {
    const meta = await this._metadata("");
    this._lastCheck = { at: now(), meta };
    putSetting(this.db, "ai_dsh_update_checked_at", String(this._lastCheck.at));
    putSetting(this.db, "ai_dsh_update_latest", meta.version);
    this.broadcast?.({ type: "ai:dsh-update", status: this.status() });
    return { ...this.status(), checked: meta };
  }

  _log(line) {
    if (!this.job) return;
    const text = String(line || "").trim(); if (!text) return;
    this.job.log.push(text.slice(0, 500));
    if (this.job.log.length > MAX_LOG) this.job.log.splice(0, this.job.log.length - MAX_LOG);
  }

  async startUpgrade(versionInput) {
    if (this.job && this.job.status === "running") throw new HttpError(409, "已有 DSH 升级任务正在进行", "DSH_UPGRADE_BUSY");
    const version = validateVersion(versionInput || this.status().latest);
    if (!version) throw new HttpError(400, "请先检查更新或指定 DSH 版本", "BAD_DSH_VERSION");
    this.job = { id: "dsh-" + now(), version, status: "running", stage: "resolving", startedAt: now(), finishedAt: null, error: "", log: [] };
    this.broadcast?.({ type: "ai:dsh-update", status: this.status() });
    this._runUpgrade(this.job, version).catch((err) => {
      this.job.status = "failed"; this.job.stage = "failed"; this.job.error = String(err?.message || err).slice(0, 1000); this.job.finishedAt = now();
      this._log("失败：" + this.job.error);
      this.broadcast?.({ type: "ai:dsh-update", status: this.status() });
    });
    return this.status();
  }

  async _runUpgrade(job, version) {
    const meta = await this._metadata(version);
    if (compareVersions(meta.version, version) !== 0) throw new Error("npm 返回的版本与请求不一致");
    if (meta.engines?.node) {
      // The npm package declares supported Node ranges; the bundled runtime node is checked at execution.
      this._log("DSH " + meta.version + " engines.node=" + meta.engines.node);
    }
    job.stage = "installing";
    const prefix = path.join(this.dir, "v" + version);
    fs.mkdirSync(prefix, { recursive: true });
    const npmCache = path.join(this.dir, ".npm-cache");
    const env = { ...this.env, npm_config_cache: npmCache, npm_config_registry: this.registry, npm_config_update_notifier: "false" };
    const args = ["install", "--prefix", prefix, "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", "@deepseek-ai/dsh@" + version];
    this._log("运行 " + this.npmCommand + " install @deepseek-ai/dsh@" + version);
    await new Promise((resolve, reject) => {
      let child;
      const useShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(this.npmCommand);
      try { child = this.spawnImpl(this.npmCommand, args, { cwd: this.dir, env, windowsHide: true, shell: useShell, stdio: ["ignore", "pipe", "pipe"] }); }
      catch (err) { reject(err); return; }
      let done = false;
      const finish = (err) => { if (done) return; done = true; err ? reject(err) : resolve(); };
      child.on?.("error", (err) => finish(new Error(err?.code === "ENOENT" ? "找不到 npm 命令（" + this.npmCommand + "）。请安装 Node.js/npm，或设置 LANLINK_NPM_COMMAND 指向 npm 可执行文件后重试。" : String(err?.message || err))));
      child.stdout?.on?.("data", (buf) => this._log(buf.toString()));
      child.stderr?.on?.("data", (buf) => this._log(buf.toString()));
      child.on?.("close", (code) => finish(code === 0 ? null : new Error("npm install 退出码 " + code + "；请查看任务日志")));
    });
    job.stage = "verifying";
    const packageDir = path.join(prefix, "node_modules", "@deepseek-ai", "dsh");
    const entry = path.join(packageDir, "lib", "bin.js");
    let installed = ""; try { installed = JSON.parse(fs.readFileSync(path.join(packageDir, "package.json"), "utf8")).version; } catch {}
    if (!fs.existsSync(entry) || !installed) throw new Error("升级后未找到 DSH 入口，安装包可能不完整");
    if (compareVersions(installed, version) !== 0) throw new Error("安装后的 DSH 版本为 " + installed + "，与请求的 " + version + " 不一致");
    const bundled = await ensureBundledDshRuntime({ cacheDir: path.join(this.dir, "runtime"), profile: readSetting(this.db, "ai_dsh_profile") || "sdk-minimal" });
    if (!bundled || !fs.existsSync(bundled.command)) throw new Error("无法定位内置 Node 运行时，不能启用升级后的 DSH");
    const previous = { command: readSetting(this.db, "ai_dsh_command"), entry: readSetting(this.db, "ai_dsh_entry"), version: this.currentVersion().version };
    fs.writeFileSync(path.join(this.dir, "state.json"), JSON.stringify({ previous, version, at: now(), entry, command: bundled.command }, null, 2), "utf8");
    this._state = { previous };
    putSetting(this.db, "ai_dsh_command", bundled.command);
    putSetting(this.db, "ai_dsh_entry", entry);
    putSetting(this.db, "ai_dsh_version", version);
    job.stage = "done"; job.status = "done"; job.finishedAt = now(); job.result = { version, entry, command: bundled.command };
    this._log("已启用 DSH " + version);
    this.broadcast?.({ type: "ai:dsh-update", status: this.status() });
    this.broadcast?.({ type: "ai:update" });
  }

  rollback() {
    const prev = this._state?.previous;
    if (!prev) throw new HttpError(400, "没有可回滚的 DSH 版本记录", "DSH_NO_ROLLBACK");
    putSetting(this.db, "ai_dsh_command", prev.command || "");
    putSetting(this.db, "ai_dsh_entry", prev.entry || "");
    putSetting(this.db, "ai_dsh_version", prev.version === BUNDLED_DSH_VERSION ? "" : (prev.version || ""));
    this._state = null; try { fs.rmSync(path.join(this.dir, "state.json"), { force: true }); } catch {}
    this.broadcast?.({ type: "ai:dsh-update", status: this.status() });
    this.broadcast?.({ type: "ai:update" });
    return this.status();
  }

  resetBundled() {
    putSetting(this.db, "ai_dsh_command", ""); putSetting(this.db, "ai_dsh_entry", ""); putSetting(this.db, "ai_dsh_version", "");
    this.broadcast?.({ type: "ai:dsh-update", status: this.status() });
    this.broadcast?.({ type: "ai:update" });
    return this.status();
  }

  stop() { if (this.job?.status === "running") this._log("服务正在关闭，升级任务可能在后台继续"); }
}
