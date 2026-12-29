import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { HttpError, now } from "./util.mjs";
import { frpBinaryName } from "../../shared/platform.mjs";

export const FRP_VERSION = "0.72.1";
const PROXY_NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const HOST_RE = /^[A-Za-z0-9.-]{1,255}$/;
const DOMAIN_RE = /^[A-Za-z0-9*.-]{1,253}$/;
const SUBDOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function asPort(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new HttpError(400, label + "需为 1–65535 的整数", "BAD_FRP_CONFIG");
  return n;
}
function tomlString(value) { return JSON.stringify(String(value)); }
function cleanToken(value) {
  const token = String(value ?? "").trim();
  if (token.length > 512) throw new HttpError(400, "FRP 鉴权令牌最多 512 个字符", "BAD_FRP_CONFIG");
  if (/[\u0000-\u001f\u007f]/.test(token)) throw new HttpError(400, "FRP 鉴权令牌不能包含控制字符", "BAD_FRP_CONFIG");
  return token;
}
function splitDomains(raw) {
  if (Array.isArray(raw)) return raw.map((x) => String(x).trim()).filter(Boolean);
  return String(raw || "").split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
}

/** Build the official frpc TOML document (no shell interpolation). */
export function buildFrpcToml(cfg) {
  const lines = [
    "serverAddr = " + tomlString(cfg.serverAddr),
    "serverPort = " + Number(cfg.serverPort),
    "loginFailExit = false",
    "",
    "[log]",
    'to = "console"',
    'level = "info"',
    "",
  ];
  if (cfg.authToken) {
    lines.push("[auth]", 'method = "token"', "token = " + tomlString(cfg.authToken), "");
  }
  lines.push("[[proxies]]", "name = " + tomlString(cfg.proxyName), "type = " + tomlString(cfg.proxyType), 'localIP = "127.0.0.1"', "localPort = " + Number(cfg.localPort));
  if (cfg.proxyType === "tcp") {
    lines.push("remotePort = " + Number(cfg.remotePort));
  } else {
    const domains = splitDomains(cfg.customDomains);
    if (domains.length) lines.push("customDomains = [" + domains.map(tomlString).join(", ") + "]");
    if (cfg.subdomain) lines.push("subdomain = " + tomlString(cfg.subdomain));
  }
  return lines.join("\n") + "\n";
}

/** Address visitors can use for this LANLink server once the tunnel is up. */
export function derivePublicUrl(cfg) {
  const override = String(cfg.publicUrl || "").trim().replace(/\/+$/, "");
  if (override) return override;
  const host = String(cfg.serverAddr || "").trim();
  if (!host) return "";
  if (cfg.proxyType === "tcp" && cfg.remotePort) return "http://" + host + ":" + Number(cfg.remotePort);
  const domains = splitDomains(cfg.customDomains);
  if (cfg.proxyType === "http" && domains.length) return "http://" + domains[0];
  if (cfg.proxyType === "http" && cfg.subdomain) return "http://" + cfg.subdomain + "." + host;
  return "";
}

function emptyRuntime() { return { state: "stopped", error: "", pid: null, startedAt: null, logs: [] }; }

export class FrpService {
  constructor({ db, dataDir, quiet = false }) {
    this.db = db;
    this.dataDir = dataDir;
    this.quiet = quiet;
    this.dir = path.join(dataDir, "frp");
    fs.mkdirSync(this.dir, { recursive: true });
    this.configPath = path.join(this.dir, "frpc.toml");
    this.localPort = 0;
    this.child = null;
    this.runtime = emptyRuntime();
    this.binaryInfo = null;
    this._stopping = false;
    this._queue = Promise.resolve();
    this._ensureSchema();
  }

  _ensureSchema() {
    this.db.query(`CREATE TABLE IF NOT EXISTS frp_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 0,
      server_addr TEXT NOT NULL DEFAULT '',
      server_port INTEGER NOT NULL DEFAULT 7000,
      auth_token TEXT NOT NULL DEFAULT '',
      proxy_name TEXT NOT NULL DEFAULT 'lanlink',
      proxy_type TEXT NOT NULL DEFAULT 'tcp',
      local_host TEXT NOT NULL DEFAULT '127.0.0.1',
      local_port INTEGER NOT NULL DEFAULT 3210,
      remote_port INTEGER,
      subdomain TEXT NOT NULL DEFAULT '',
      custom_domains TEXT NOT NULL DEFAULT '',
      public_url TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL DEFAULT 0
    )`).run();
    this.db.query("INSERT OR IGNORE INTO frp_config (id) VALUES (1)").run();
  }

  _read() {
    const r = this.db.query("SELECT * FROM frp_config WHERE id = 1").get();
    return {
      enabled: !!r.enabled, serverAddr: r.server_addr || "", serverPort: r.server_port || 7000,
      authToken: r.auth_token || "", proxyName: r.proxy_name || "lanlink", proxyType: r.proxy_type || "tcp",
      localHost: r.local_host || "127.0.0.1", localPort: r.local_port || 3210, remotePort: r.remote_port ?? null,
      subdomain: r.subdomain || "", customDomains: r.custom_domains || "", publicUrl: r.public_url || "", updatedAt: r.updated_at || 0,
    };
  }

  _write(cfg) {
    this.db.query(`UPDATE frp_config SET enabled = ?, server_addr = ?, server_port = ?, auth_token = ?, proxy_name = ?, proxy_type = ?, local_host = ?, local_port = ?, remote_port = ?, subdomain = ?, custom_domains = ?, public_url = ?, updated_at = ? WHERE id = 1`)
      .run(cfg.enabled ? 1 : 0, cfg.serverAddr, cfg.serverPort, cfg.authToken, cfg.proxyName, cfg.proxyType, cfg.localHost, cfg.localPort, cfg.remotePort, cfg.subdomain, cfg.customDomains, cfg.publicUrl, now());
  }

  setLocalPort(port) {
    const n = Number(port);
    if (Number.isInteger(n) && n > 0 && n <= 65535) {
      this.localPort = n;
      const cfg = this._read();
      if (cfg.localPort !== n) { cfg.localPort = n; this._write(cfg); }
    }
  }

  /** Validate an admin update. The local listening address is fixed to loopback. */
  _merge(input, cur) {
    const next = { ...cur };
    const has = (k) => Object.prototype.hasOwnProperty.call(input, k);
    if (has("enabled")) next.enabled = input.enabled === true || input.enabled === 1 || input.enabled === "1" || input.enabled === "true";
    if (has("serverAddr")) {
      const v = String(input.serverAddr ?? "").trim();
      if (!HOST_RE.test(v) || v.includes("..")) throw new HttpError(400, "FRP 服务器地址应为 IPv4 或域名（不要带 http://）", "BAD_FRP_CONFIG");
      next.serverAddr = v;
    }
    if (has("serverPort")) next.serverPort = asPort(input.serverPort, "FRP 服务端口");
    if (has("authToken")) next.authToken = cleanToken(input.authToken);
    if (input.clearToken === true) next.authToken = "";
    if (has("proxyName")) {
      const v = String(input.proxyName || "lanlink").trim();
      if (!PROXY_NAME_RE.test(v)) throw new HttpError(400, "代理名称只能包含字母、数字、下划线、点和连字符（最多 64 字符）", "BAD_FRP_CONFIG");
      next.proxyName = v;
    }
    if (has("proxyType")) {
      const v = String(input.proxyType || "tcp");
      if (v !== "tcp" && v !== "http") throw new HttpError(400, "代理类型仅支持 tcp 或 http", "BAD_FRP_CONFIG");
      next.proxyType = v;
    }
    if (has("remotePort")) {
      next.remotePort = input.remotePort === "" || input.remotePort === null || input.remotePort === undefined ? null : asPort(input.remotePort, "公网端口");
    }
    if (has("subdomain")) {
      const v = String(input.subdomain || "").trim().toLowerCase();
      if (v && !SUBDOMAIN_RE.test(v)) throw new HttpError(400, "子域名只能包含小写字母、数字和连字符", "BAD_FRP_CONFIG");
      next.subdomain = v;
    }
    if (has("customDomains")) {
      const list = splitDomains(input.customDomains);
      if (list.length > 20) throw new HttpError(400, "自定义域名最多 20 个", "BAD_FRP_CONFIG");
      for (const d of list) if (!DOMAIN_RE.test(d)) throw new HttpError(400, "自定义域名格式无效：" + d, "BAD_FRP_CONFIG");
      next.customDomains = list.join(",");
    }
    if (has("publicUrl")) {
      const v = String(input.publicUrl || "").trim().replace(/\/+$/, "");
      if (v) {
        let u; try { u = new URL(v); } catch { throw new HttpError(400, "公网访问地址不是有效 URL", "BAD_FRP_CONFIG"); }
        if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) throw new HttpError(400, "公网访问地址需为不含账号密码的 http(s) URL", "BAD_FRP_CONFIG");
      }
      next.publicUrl = v;
    }
    next.localHost = "127.0.0.1";
    next.localPort = this.localPort || next.localPort;
    if (!next.serverAddr) throw new HttpError(400, "请填写 FRP 服务器地址", "BAD_FRP_CONFIG");
    if (next.proxyType === "tcp" && !next.remotePort) throw new HttpError(400, "TCP 代理需要填写 FRP 服务器允许的公网端口", "BAD_FRP_CONFIG");
    if (next.proxyType === "http" && !next.subdomain && !splitDomains(next.customDomains).length) throw new HttpError(400, "HTTP 代理需要子域名或自定义域名", "BAD_FRP_CONFIG");
    return next;
  }

  update(input) {
    return this._serial(async () => {
      const next = this._merge(input || {}, this._read());
      this._write(next);
      if (next.enabled) { if (this.child) await this._stopUnlocked(); await this._startUnlocked(); } else await this._stopUnlocked();
      return this.adminStatus();
    });
  }

  enableAndStart() {
    return this._serial(async () => {
      const next = this._merge({ enabled: true }, this._read());
      this._write(next);
      await this._startUnlocked();
      return this.adminStatus();
    });
  }

  disableAndStop() {
    return this._serial(async () => {
      const next = { ...this._read(), enabled: false };
      this._write(next);
      await this._stopUnlocked();
      return this.adminStatus();
    });
  }

  restart() {
    return this._serial(async () => {
      this._write({ ...this._read(), enabled: true });
      await this._stopUnlocked();
      await this._startUnlocked();
      return this.adminStatus();
    });
  }

  _serial(fn) {
    const run = this._queue.catch(() => {}).then(fn);
    this._queue = run.catch(() => {});
    return run;
  }

  _setRuntime(state, error = "") {
    this.runtime = { ...this.runtime, state, error };
  }

  _appendLog(chunk) {
    const text = String(chunk || "").replace(/\x1b\[[0-9;]*m/g, "");
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      this.runtime.logs.push(line.slice(0, 500));
      if (this.runtime.logs.length > 80) this.runtime.logs.splice(0, this.runtime.logs.length - 80);
      if (/start proxy success/i.test(line) || /login to server success/i.test(line)) {
        if (/start proxy success/i.test(line)) { this.runtime.state = "running"; this.runtime.error = ""; }
      }
    }
  }

  _candidatePaths() {
    const out = [];
    const binaryName = frpBinaryName(process.platform);
    if (process.env.LANLINK_FRPC_PATH) out.push(path.resolve(process.env.LANLINK_FRPC_PATH));
    out.push(path.join(this.dir, "bin", binaryName));
    out.push(path.join(this.dataDir, "tools", binaryName));
    if (process.resourcesPath) out.push(path.join(process.resourcesPath, binaryName));
    try { out.push(path.join(path.dirname(process.execPath), binaryName)); } catch {}
    try {
      const here = path.dirname(fileURLToPath(import.meta.url));
      out.push(path.resolve(here, "..", "..", "assets", "frp", binaryName));
      out.push(path.resolve(here, "..", "..", "..", "assets", "frp", binaryName));
    } catch {}
    try { const w = Bun.which("frpc"); if (w) out.push(w); } catch {}
    return [...new Set(out)];
  }

  async ensureBinary() {
    if (this.binaryInfo && this.binaryInfo.available && fs.existsSync(this.binaryInfo.path)) return this.binaryInfo;
    for (const p of this._candidatePaths()) {
      try { if (fs.existsSync(p) && fs.statSync(p).isFile() && fs.statSync(p).size > 0) { this.binaryInfo = { available: true, path: p, source: "file", version: FRP_VERSION }; return this.binaryInfo; } } catch {}
    }
    try {
      const mod = await import("./embedded-frp.mjs");
      if (mod && mod.frpcGzipBase64) {
        const currentTarget = process.platform + "-" + process.arch;
        if (mod.frpTarget && mod.frpTarget !== currentTarget) {
          this.binaryInfo = { available: false, path: null, source: null, version: FRP_VERSION, error: "内置 frpc 的目标平台 (" + mod.frpTarget + ") 与当前服务器 (" + currentTarget + ") 不匹配，请使用对应平台的 LANLink 服务端。" };
          return this.binaryInfo;
        }
        const p = path.join(this.dir, "bin", frpBinaryName(process.platform));
        fs.mkdirSync(path.dirname(p), { recursive: true });
        if (!fs.existsSync(p) || fs.statSync(p).size === 0) {
          const gz = Buffer.from(mod.frpcGzipBase64, "base64");
          const raw = typeof Bun.gunzipSync === "function" ? Bun.gunzipSync(gz) : Buffer.from(gz);
          const tmp = p + ".tmp-" + process.pid;
          fs.writeFileSync(tmp, raw);
          fs.renameSync(tmp, p);
        }
        if (process.platform !== "win32") fs.chmodSync(p, 0o755);
        this.binaryInfo = { available: true, path: p, source: "embedded", version: mod.frpVersion || FRP_VERSION };
        return this.binaryInfo;
      }
    } catch {}
    this.binaryInfo = { available: false, path: null, source: null, version: FRP_VERSION, error: "未找到 frpc 可执行文件。可设置 LANLINK_FRPC_PATH 或在数据目录 tools/ 放置 " + frpBinaryName(process.platform) + "。" };
    return this.binaryInfo;
  }

  _validateStored(cfg) {
    if (!cfg.serverAddr) throw new HttpError(400, "FRP 配置不完整：缺少服务器地址", "BAD_FRP_CONFIG");
    if (cfg.proxyType === "tcp" && !cfg.remotePort) throw new HttpError(400, "FRP 配置不完整：缺少公网端口", "BAD_FRP_CONFIG");
    if (!this.localPort) throw new HttpError(400, "服务尚未开始监听，无法启动 FRP", "BAD_FRP_CONFIG");
    return { ...cfg, localPort: this.localPort };
  }

  async _startUnlocked() {
    if (this.child) return;
    const cfg = this._validateStored(this._read());
    const binary = await this.ensureBinary();
    if (!binary.available) { this.runtime = { ...emptyRuntime(), state: "unavailable", error: binary.error }; return; }
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.configPath, buildFrpcToml(cfg), { mode: 0o600 });
    this.runtime = { ...emptyRuntime(), state: "starting", startedAt: now() };
    this._stopping = false;
    const child = spawn(binary.path, ["-c", this.configPath], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    this.child = child;
    this.runtime.pid = child.pid || null;
    const onData = (chunk) => this._appendLog(chunk);
    if (child.stdout) child.stdout.on("data", onData);
    if (child.stderr) child.stderr.on("data", onData);
    child.on("error", (err) => {
      if (this.child === child) { this.child = null; this.runtime.state = "error"; this.runtime.error = "无法启动 frpc：" + (err && err.message ? err.message : String(err)); }
    });
    child.on("exit", (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.runtime.pid = null;
      if (this._stopping) { this.runtime.state = "stopped"; this.runtime.error = ""; }
      else { this.runtime.state = "error"; this.runtime.error = "frpc 已退出（" + (code ?? signal ?? "unknown") + "）。请检查服务器地址、端口、令牌和代理配置。"; }
    });
    await new Promise((resolve) => {
      const started = Date.now();
      const timer = setInterval(() => {
        if (this.child !== child || this.runtime.state === "running" || Date.now() - started > 3000) { clearInterval(timer); resolve(); }
      }, 100);
      if (typeof timer.unref === "function") timer.unref();
    });
  }

  async _stopUnlocked() {
    const child = this.child;
    if (!child) { this.runtime = { ...emptyRuntime(), logs: this.runtime.logs || [] }; return; }
    this._stopping = true;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      child.once("exit", finish);
      try { child.kill(); } catch { finish(); }
      const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} finish(); }, 1500);
      if (typeof timer.unref === "function") timer.unref();
    });
    if (this.child === child) this.child = null;
    this.runtime = { ...emptyRuntime(), logs: this.runtime.logs || [] };
    this._stopping = false;
  }

  async stop() {
    await this._serial(async () => { await this._stopUnlocked(); });
  }

  async autoStart() {
    const cfg = this._read();
    if (!cfg.enabled) return;
    try { await this.enableAndStart(); } catch (err) { this.runtime = { ...this.runtime, state: "error", error: err && err.message ? err.message : String(err) }; }
  }

  _statusRuntime() {
    return { state: this.runtime.state, running: this.runtime.state === "running" && !!this.child, pid: this.runtime.pid || null, startedAt: this.runtime.startedAt || null, error: this.runtime.error || "", logs: [...(this.runtime.logs || [])].slice(-50) };
  }

  async adminStatus() {
    const cfg = this._read();
    const binary = await this.ensureBinary();
    return {
      config: {
        enabled: cfg.enabled, serverAddr: cfg.serverAddr, serverPort: cfg.serverPort, proxyName: cfg.proxyName,
        proxyType: cfg.proxyType, localHost: cfg.localHost, localPort: this.localPort || cfg.localPort,
        remotePort: cfg.remotePort, subdomain: cfg.subdomain, customDomains: cfg.customDomains, publicUrl: cfg.publicUrl,
        hasToken: !!cfg.authToken, updatedAt: cfg.updatedAt,
      },
      publicUrl: derivePublicUrl({ ...cfg, localPort: this.localPort || cfg.localPort }),
      status: this._statusRuntime(),
      binary: { available: binary.available, source: binary.source || null, version: binary.version || FRP_VERSION, error: binary.error || "" },
    };
  }

  publicInfo() {
    const cfg = this._read();
    return { enabled: cfg.enabled, running: this.runtime.state === "running" && !!this.child, publicUrl: cfg.enabled ? derivePublicUrl({ ...cfg, localPort: this.localPort || cfg.localPort }) : "" };
  }
}
