// LANLink AI 工作主机 — shared by Electron main process and tests.
// A device opts in by connecting to /api/ai/hosts/ws with a per-device host token.
// Jobs include the resolved model credential over that authenticated connection;
// they are passed only to the child DSH process environment, never to the renderer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { runDshJob } from './dsh-proc.mjs';
import { MOLI_VERSION, MOLI_TARGETS, materializeMoliFeature, moliTargetFor } from './moli-feature.mjs';

const MAX_HOSTS = 20;
function cleanText(v, max = 200) { return String(v == null ? '' : v).trim().slice(0, max); }
function normalizeServerUrl(input) {
  let raw = String(input || '').trim();
  if (!raw) throw new Error('缺少服务器地址');
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) raw = 'http://' + raw;
  let u; try { u = new URL(raw); } catch { throw new Error('服务器地址格式不正确'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('服务器地址需为 http/https');
  if (u.username || u.password) throw new Error('服务器地址不能包含用户信息');
  return u.origin;
}
function redactSecrets(message) {
  return String(message || '').replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***').replace(/gh[pousr]_[A-Za-z0-9]{10,}/g, '***').slice(0, 2000);
}
function defaultName() { return process.env.COMPUTERNAME || '我的设备'; }

export class AiHostManager {
  constructor({ filePath, dataDir, runJob = runDshJob, WebSocketImpl = globalThis.WebSocket, onChange = null, now = Date.now, moliGzipPath = '', fetchImpl = globalThis.fetch, clientVersion = '', platform = process.platform, arch = process.arch, moliTarget = moliTargetFor() }) {
    if (!filePath) throw new Error('AiHostManager requires filePath');
    if (!dataDir) throw new Error('AiHostManager requires dataDir');
    this.filePath = filePath;
    this.dataDir = dataDir;
    this.runJob = runJob;
    this.WebSocketImpl = WebSocketImpl;
    this.onChange = onChange;
    this.now = now;
    this.moliGzipPath = moliGzipPath;
    this.fetchImpl = fetchImpl;
    this.clientVersion = cleanText(clientVersion, 40);
    this.platform = cleanText(platform, 30);
    this.arch = cleanText(arch, 30);
    this.moliTarget = moliTarget || '';
    this._moliRuntimes = new Map();
    this.entries = this._load();
    this.connections = new Map();
    this._lastEmit = '';
  }
  _load() {
    try {
      const data = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const list = Array.isArray(data) ? data : (data && Array.isArray(data.hosts) ? data.hosts : []);
      return list.filter((h) => h && h.id && h.token && h.serverUrl).map((h) => ({
        id: String(h.id), token: String(h.token), serverUrl: normalizeServerUrl(h.serverUrl),
        name: cleanText(h.name, 60) || defaultName(), enabled: h.enabled !== false,
        dshCommand: cleanText(h.dshCommand, 300), dshEntry: cleanText(h.dshEntry, 500),
      }));
    } catch { return []; }
  }
  _save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = this.filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, hosts: this.entries }, null, 2), 'utf8');
    try { fs.chmodSync(tmp, 0o600); } catch {}
    fs.renameSync(tmp, this.filePath);
  }
  _entry(id) { return this.entries.find((h) => h.id === id) || null; }
  _emit() {
    let list; try { list = this.list(); } catch { return; }
    try { this.onChange && this.onChange(list); } catch {}
  }
  _connection(id) { return this.connections.get(id) || null; }
  _ensureConnection(entry) {
    let conn = this.connections.get(entry.id);
    if (!conn) { conn = new AiHostConnection(this, entry); this.connections.set(entry.id, conn); }
    return conn;
  }
  list() {
    return this.entries.map((h) => {
      const conn = this.connections.get(h.id);
      const st = conn ? conn.snapshot() : { online: false, busy: false, paused: false, connecting: false, lastError: '', lastJobAt: 0, lastJobOkAt: 0 };
      return { id: h.id, name: h.name, serverUrl: h.serverUrl, enabled: h.enabled, dshCommand: h.dshCommand, dshEntry: h.dshEntry, hasToken: !!h.token, ...st };
    });
  }
  startAll() {
    for (const h of this.entries) if (h.enabled) { try { this._ensureConnection(h).start(); } catch (e) { console.error('[LANLink AI host] start failed:', e && e.message); } }
    this._emit();
  }
  add(input = {}) {
    const serverUrl = normalizeServerUrl(input.serverUrl);
    const id = cleanText(input.id, 100) || crypto.randomUUID();
    const token = cleanText(input.token, 500);
    if (!token) throw new Error('缺少设备主机凭据');
    if (this.entries.length >= MAX_HOSTS && !this._entry(id)) throw new Error('本机最多保存 20 个 AI 工作主机');
    const old = this._entry(id);
    const entry = {
      id, token, serverUrl,
      name: cleanText(input.name, 60) || (old && old.name) || defaultName(),
      enabled: input.enabled !== false,
      dshCommand: cleanText(input.dshCommand, 300) || (old && old.dshCommand) || '',
      dshEntry: cleanText(input.dshEntry, 500) || (old && old.dshEntry) || '',
    };
    if (old) this.entries[this.entries.indexOf(old)] = entry; else this.entries.push(entry);
    this._save();
    const oldConn = this.connections.get(id);
    if (oldConn) { oldConn.stop(); this.connections.delete(id); }
    if (entry.enabled) this._ensureConnection(entry).start();
    this._emit();
    return this.list();
  }
  remove(id) {
    const entry = this._entry(id);
    if (!entry) return this.list();
    const conn = this.connections.get(id);
    if (conn) conn.stop();
    this.connections.delete(id);
    this.entries = this.entries.filter((h) => h.id !== id);
    this._save(); this._emit(); return this.list();
  }
  setEnabled(id, enabled) {
    const entry = this._entry(id);
    if (!entry) throw new Error('未找到本机 AI 工作主机配置');
    entry.enabled = !!enabled; this._save();
    if (entry.enabled) { this._ensureConnection(entry).start(); } else { const c = this._connection(id); if (c) c.stop(); }
    this._emit(); return this.list();
  }
  setRuntime(id, input = {}) {
    const entry = this._entry(id);
    if (!entry) throw new Error('未找到本机 AI 工作主机配置');
    if (input.dshCommand !== undefined) entry.dshCommand = cleanText(input.dshCommand, 300);
    if (input.dshEntry !== undefined) entry.dshEntry = cleanText(input.dshEntry, 500);
    this._save(); this._emit(); return this.list();
  }
  resume(hostId = '') {
    let n = 0;
    for (const h of this.entries) {
      if (hostId && h.id !== hostId) continue;
      if (!h.enabled) continue;
      const c = this._ensureConnection(h); c.resume(); n++;
    }
    this._emit(); return n;
  }
  stopAll() { for (const c of this.connections.values()) c.stop(); this.connections.clear(); }
  _workspaceFor(job) {
    const uid = Number(job.userId), cid = Number(job.conversationId);
    if (!Number.isSafeInteger(uid) || uid <= 0 || !Number.isSafeInteger(cid) || cid <= 0) throw new Error('AI 任务缺少有效的会话标识');
    return { workspace: path.join(this.dataDir, 'workspaces', String(uid), String(cid)), dshHome: path.join(this.dataDir, 'homes', String(uid)) };
  }
  _runtimeFor(entry, job) {
    const r = { ...(job.runtime || {}) };
    if (entry.dshCommand) r.command = entry.dshCommand;
    if (entry.dshEntry) r.entry = entry.dshEntry;
    return r;
  }
  async _moliForJob(job, entry) {
    if (!Array.isArray(job.hostFeatures) || !job.hostFeatures.includes('moli')) return null;
    const target = this.moliTarget;
    if (!target || !MOLI_TARGETS[target]) throw new Error('当前客户端平台不支持 Moli 浏览器，请在 Windows、Linux 或 macOS 完整客户端上运行 AI 工作主机');
    const version = typeof job.moliRuntimeVersion === 'string' && job.moliRuntimeVersion ? job.moliRuntimeVersion : MOLI_VERSION;
    const cacheKey = version + '/' + target;
    const cached = this._moliRuntimes.get(cacheKey);
    if (cached && cached.version === version && fs.existsSync(cached.binaryPath) && fs.existsSync(cached.patchPath)) return cached;
    const root = path.join(this.dataDir, 'features');
    let gzipped; let info = null;
    if (version === MOLI_VERSION) {
      if (!this.moliGzipPath) throw new Error('此客户端没有配置内置 Moli 浏览器运行时，请安装包含 Moli 插件的最新版客户端。');
      try { gzipped = fs.readFileSync(this.moliGzipPath); }
      catch { throw new Error('此客户端未内置 Moli 浏览器运行时（' + target + '），请安装包含 Moli 插件的最新版客户端。'); }
    } else {
      // The job pins exact hashes. An upgraded runtime is fetched only from the
      // authenticated LANLink server configured for this host; redirects are
      // refused so the host bearer token can never be forwarded elsewhere.
      const pin = job.moliRuntime;
      if (!pin || pin.version !== version || pin.target !== target || pin.binary !== MOLI_TARGETS[target].binary
        || !/^[0-9a-f]{64}$/.test(pin.binarySha256 || '') || !/^[0-9a-f]{64}$/.test(pin.gzipSha256 || '')) {
        throw new Error('没有适用于这台电脑的 Moli ' + version + ' 运行时校验信息，无法升级该员工电脑的浏览器插件');
      }
      info = { binary: pin.binary, binarySha256: pin.binarySha256, gzipSha256: pin.gzipSha256 };
      const packageFile = path.join(root, 'packages', version, target, 'moli-' + target + '.gz');
      let fromCache = false;
      try {
        gzipped = fs.readFileSync(packageFile); fromCache = true;
        if (gzipped.length !== pin.gzipSize || crypto.createHash('sha256').update(gzipped).digest('hex') !== pin.gzipSha256) {
          gzipped = null; fromCache = false;
        }
      } catch {}
      if (!gzipped) {
        if (!entry || !entry.serverUrl) throw new Error('主机配置缺少服务器地址，无法下载 Moli 运行时');
        if (typeof this.fetchImpl !== 'function') throw new Error('当前运行环境不支持下载 Moli 运行时，请升级完整的 LANLink 客户端');
        let url = entry.serverUrl.replace(/\/$/, '') + '/api/ai/hosts/moli-runtime?version=' + encodeURIComponent(version) + '&target=' + encodeURIComponent(target);
        let res;
        try { res = await this.fetchImpl(url, { method: 'GET', redirect: 'error', headers: { Authorization: 'Bearer ' + entry.token, Accept: 'application/gzip' } }); }
        catch (err) { throw new Error('无法下载 Moli ' + version + ' 运行时：' + String(err && err.message || err)); }
        if (!res || !res.ok) throw new Error('服务器未提供 Moli ' + version + ' 运行时（HTTP ' + (res ? res.status : '未知') + '）');
        const headerLength = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : 0);
        if (headerLength > 0 && headerLength !== pin.gzipSize) throw new Error('Moli 运行时下载长度与任务校验值不一致');
        let buf; try { buf = Buffer.from(await res.arrayBuffer()); } catch (err) { throw new Error('下载 Moli 运行时失败：' + String(err && err.message || err)); }
        if (buf.length !== pin.gzipSize || crypto.createHash('sha256').update(buf).digest('hex') !== pin.gzipSha256) throw new Error('Moli 运行时下载内容校验失败（大小或 SHA-256 不一致）');
        const dir = path.dirname(packageFile);
        fs.mkdirSync(dir, { recursive: true });
        const tmp = packageFile + '.' + process.pid + '.tmp';
        fs.writeFileSync(tmp, buf); fs.renameSync(tmp, packageFile);
        gzipped = buf;
      }
      void fromCache;
    }
    try {
      const ready = materializeMoliFeature({ root, gzipped, target, version, info });
      this._moliRuntimes.set(cacheKey, ready);
      return ready;
    } catch (err) {
      throw new Error('无法准备 Moli 浏览器：' + String(err && err.message || err));
    }
  }
  async executeJob(entry, job) {
    if (!job || typeof job !== 'object') throw new Error('AI 任务格式不正确');
    const { workspace, dshHome } = this._workspaceFor(job);
    fs.mkdirSync(workspace, { recursive: true }); fs.mkdirSync(dshHome, { recursive: true });
    const nextJob = { ...job, workspace, dshHome, runtime: this._runtimeFor(entry, job) };
    const moli = await this._moliForJob(job, entry);
    if (moli) {
      // The host installs only its bundled, hash-verified feature files. It never
      // downloads executable code or trusts server-supplied paths.
      nextJob.pluginPatchPaths = [...(Array.isArray(job.pluginPatchPaths) ? job.pluginPatchPaths : []), moli.patchPath];
      nextJob.pluginModuleDirs = [...(Array.isArray(job.pluginModuleDirs) ? job.pluginModuleDirs : []), moli.pluginDir];
      nextJob.moliBinaryPath = moli.binaryPath;
    }
    return await this.runJob(nextJob);
  }
}

class AiHostConnection {
  constructor(manager, entry) {
    this.manager = manager; this.entry = entry;
    this.ws = null; this.stopped = false; this.paused = false;
    this.online = false; this.busy = false; this.connecting = false;
    this.lastError = ''; this.lastJobAt = 0; this.lastJobOkAt = 0;
    this.retryTimer = null; this.pingTimer = null; this.retryCount = 0;
    this.chain = Promise.resolve();
  }
  snapshot() { return { online: this.online, busy: this.busy, paused: this.paused, connecting: this.connecting, lastError: this.lastError, lastJobAt: this.lastJobAt, lastJobOkAt: this.lastJobOkAt }; }
  _emit() { this.manager._emit(); }
  _clearTimers() { if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; } if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; } }
  start() {
    if (this.stopped) { this.stopped = false; this.retryCount = 0; }
    if (this.paused) this.paused = false;
    this._clearTimers();
    if (this.ws) return;
    this._open();
  }
  stop() { this.stopped = true; this._clearTimers(); const s = this.ws; this.ws = null; this.online = false; this.connecting = false; this.busy = false; if (s) { try { s.close(1000, 'local host disabled'); } catch {} } }
  resume() { if (this.paused) this.paused = false; this.retryCount = 0; if (!this.ws && this.entry.enabled) { this.stopped = false; this.start(); } }
  _url() {
    const base = this.entry.serverUrl.replace(/^http/, 'ws');
    return base + '/api/ai/hosts/ws?token=' + encodeURIComponent(this.entry.token);
  }
  _open() {
    if (this.stopped || this.paused) return;
    const W = this.manager.WebSocketImpl;
    if (typeof W !== 'function') { this.lastError = '当前运行环境缺少 WebSocket 支持'; this.online = false; this.connecting = false; this._emit(); return; }
    this.connecting = true; this.lastError = ''; this._emit();
    let ws; try { ws = new W(this._url()); } catch (err) { this.connecting = false; this._scheduleReconnect(err && err.message || '无法连接服务器'); return; }
    this.ws = ws;
    ws.onopen = () => { if (this.ws !== ws) return; this.connecting = false; this.online = true; this.retryCount = 0; this.lastError = ''; this._send({ type: 'host:hello', clientVersion: this.manager.clientVersion, platform: this.manager.platform, arch: this.manager.arch, moliTarget: this.manager.moliTarget || '', capabilities: ['moli-runtime-download'] }); this._startPing(); this._emit(); };
    ws.onmessage = (ev) => { if (this.ws !== ws) return; let msg; try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; } this._message(msg); };
    ws.onerror = () => { if (this.ws === ws) this.lastError = 'AI 工作主机连接出错'; };
    ws.onclose = (ev) => { if (this.ws !== ws) return; this.ws = null; this.online = false; this.connecting = false; if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; } const code = ev && ev.code; if (code === 4001) { this.lastError = '服务器已移除或替换此主机，请重新绑定'; this._emit(); return; } if (code === 4002) { this.paused = true; this.lastError = '登录状态已退出，请回到「AI 助手」页面恢复主机'; this._emit(); return; } if (!this.stopped) { this.lastError = this.lastError || 'AI 工作主机已断开'; this._scheduleReconnect(this.lastError); } this._emit(); };
  }
  _startPing() { if (this.pingTimer) clearInterval(this.pingTimer); this.pingTimer = setInterval(() => this._send({ type: 'host:ping' }), 20000); }
  _scheduleReconnect(reason) {
    if (this.stopped || this.paused) return;
    this._clearTimers();
    this.lastError = reason || this.lastError;
    const delay = Math.min(30000, 1200 * Math.pow(1.7, Math.min(this.retryCount++, 6)));
    this.retryTimer = setTimeout(() => { this.retryTimer = null; if (!this.stopped && !this.paused && !this.ws) this._open(); }, delay);
    this._emit();
  }
  _send(obj) { const ws = this.ws; if (!ws) return false; try { ws.send(JSON.stringify(obj)); return true; } catch { return false; } }
  _message(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'host:pong' || msg.type === 'host:welcome') return;
    if (msg.type === 'host:run') {
      this.chain = this.chain.then(() => this._run(msg)).catch((e) => { console.error('[LANLink AI host] job failed:', e && e.message); });
    }
  }
  async _run(msg) {
    const runId = Number(msg.runId);
    if (!Number.isSafeInteger(runId) || runId <= 0) return;
    if (this.busy) { this._send({ type: 'host:result', runId, ok: false, error: { message: 'AI 主机正忙' } }); return; }
    this.busy = true; this.lastJobAt = this.manager.now(); this._emit();
    const secret = msg.job && msg.job.apiKey ? String(msg.job.apiKey) : '';
    const safeError = (e) => { let s = e && e.message ? e.message : String(e || 'AI 主机执行失败'); if (secret) s = s.split(secret).join('***'); return redactSecrets(s); };
    try {
      const job = { ...msg.job, onWork: (item) => { this._send({ type: "host:progress", runId, item }); } };
      const result = await this.manager.executeJob(this.entry, job);
      this._send({ type: 'host:result', runId, ok: true, result });
      this.lastJobOkAt = this.manager.now();
    } catch (err) {
      this._send({ type: 'host:result', runId, ok: false, error: { message: safeError(err) } });
      this.lastError = safeError(err);
    } finally { this.busy = false; this._emit(); }
  }
}
