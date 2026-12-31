'use strict';
// LANLink desktop client — Electron main process.
const { app, BrowserWindow, Menu, shell, dialog, ipcMain, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const APP_ID = 'com.lanlink.desktop';
const DEFAULT_SERVER = 'http://127.0.0.1:3210';

// Optional test hooks (inactive in normal use): isolate userData, stay hidden, expose CDP for E2E.
if (process.env.LANLINK_USER_DATA) { try { app.setPath('userData', path.resolve(process.env.LANLINK_USER_DATA)); } catch {} }
const E2E_HIDDEN = process.env.LANLINK_E2E_HIDDEN === '1';
if (process.env.LANLINK_E2E_PORT) app.commandLine.appendSwitch('remote-debugging-port', String(process.env.LANLINK_E2E_PORT));
if (process.env.LANLINK_E2E_NO_SANDBOX === '1') app.commandLine.appendSwitch('no-sandbox');
const E2E_TRACE_FILE = process.env.LANLINK_E2E_TRACE_FILE;
function traceE2E(message) { if (E2E_TRACE_FILE) { try { fs.appendFileSync(E2E_TRACE_FILE, new Date().toISOString() + ' ' + message + '\n'); } catch {} } }
if (E2E_TRACE_FILE) {
  traceE2E('module start ' + process.versions.electron + ' ' + process.versions.node);
  process.on('uncaughtException', (e) => traceE2E('uncaughtException ' + (e && e.stack || e)));
  process.on('unhandledRejection', (e) => traceE2E('unhandledRejection ' + (e && e.stack || e)));
  app.on('child-process-gone', (_e, d) => traceE2E('child-process-gone ' + JSON.stringify(d)));
  app.on('render-process-gone', (_e, _wc, d) => traceE2E('render-process-gone ' + JSON.stringify(d)));
}
let mainWindow = null;
let pendingError = '';
let aiHostManager = null;
let remoteSourceId = '';
let remoteSelectedDisplayId = null;
let remoteInputProc = null;
const remoteInputGates = new Map();
let updateService = null;
let updateInitPromise = null;
let updateBroadcastQueued = false;

function clientUpdateOriginal() { return process.env.PORTABLE_EXECUTABLE_FILE || process.env.LANLINK_UPDATE_ORIGINAL || process.execPath; }
function broadcastUpdateStatus() {
  if (updateBroadcastQueued) return; updateBroadcastQueued = true;
  const timer = setTimeout(() => {
    updateBroadcastQueued = false; if (!updateService) return;
    let status = null; try { status = updateService._status(true); } catch { return; }
    for (const w of BrowserWindow.getAllWindows()) { try { if (!w || w.isDestroyed?.() || typeof w.webContents?.send !== 'function') continue; w.webContents.send('lanlink:update-status', status); } catch {} }
  }, 40);
  if (timer && typeof timer.unref === 'function') timer.unref();
}
async function ensureUpdateService() {
  if (updateService) return updateService;
  if (!updateInitPromise) updateInitPromise = (async () => {
    const { UpdateService, helperFor } = await import('../server/src/updater.mjs');
    const { materializeEmbeddedHelper } = await import('../server/src/update-helper-materialize.mjs');
    let keys = null; try { keys = (await import('../server/src/embedded-update-keys.mjs')).DEFAULT_KEYS || null; } catch {}
    if (!keys && process.env.LANLINK_UPDATE_PUBLIC_KEY) { try { keys = JSON.parse(fs.readFileSync(process.env.LANLINK_UPDATE_PUBLIC_KEY, 'utf8')); } catch {} }
    const original = path.resolve(clientUpdateOriginal());
    const helper = path.join(path.dirname(original), helperFor('client', process.platform));
    if (app.isPackaged === true || process.env.PORTABLE_EXECUTABLE_FILE || process.env.LANLINK_UPDATE_ORIGINAL) {
      try { const helpers = await import('../server/src/embedded-update-helpers.mjs'); materializeEmbeddedHelper({ map: helpers.DEFAULT_UPDATE_HELPERS, kind: 'client', platform: process.platform, arch: process.arch, dir: path.dirname(original) }); } catch {}
    }
    updateService = new UpdateService({ version: app.getVersion(), standalone: false, dataDir: app.getPath('userData'), platform: process.platform, arch: process.arch, keys, env: process.env, originalPath: original, helper, args: process.argv.slice(1), onUpdate: broadcastUpdateStatus, spawnHelper: spawn, process, gracefulStop: async () => { try { aiHostManager && aiHostManager.stopAll(); } catch {} try { releaseAllRemoteInput(); } catch {} } });
    return updateService;
  })().catch((err) => { updateInitPromise = null; throw err; });
  return updateInitPromise;
}
async function reportClientUpdateReady() {
  const readyFile = process.env.LANLINK_UPDATE_READY_FILE, jobId = process.env.LANLINK_UPDATE_JOB_ID;
  if (!readyFile || !jobId) return;
  try {
    const hash = require('node:crypto').createHash('sha256');
    const fd = fs.openSync(path.resolve(clientUpdateOriginal()), 'r'), chunk = Buffer.allocUnsafe(1024 * 1024);
    try { let n; while ((n = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) hash.update(chunk.subarray(0, n)); } finally { fs.closeSync(fd); }
    const tmp = readyFile + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify({ jobId, sha256: hash.digest('hex'), version: app.getVersion() }), { mode: 0o600 }); fs.renameSync(tmp, readyFile);
  } catch (err) { console.error('[LANLink update] ready report failed: ' + (err && err.message || err)); }
}
try { remoteSourceId = String(readSettings().remoteSourceId || ''); } catch {}

function broadcastAiHosts(list) {
  for (const w of BrowserWindow.getAllWindows()) {
    try {
      if (typeof w.isDestroyed === 'function' && w.isDestroyed()) continue;
      if (w.webContents && typeof w.webContents.send === 'function') w.webContents.send('lanlink:ai-host-status', list || []);
    } catch {}
  }
}

// Loaded lazily so normal startup has no cost when the user has no AI worker hosts.
async function ensureAiHostManager() {
  if (aiHostManager) return aiHostManager;
  const { AiHostManager } = await import('../shared/ai-host.mjs');
  const packagedMoliRuntime = path.join(process.resourcesPath || '', 'moli', 'moli-runtime.gz');
  const devMoliRuntime = path.join(__dirname, '..', 'runtime', 'moli', 'moli-runtime.gz');
  aiHostManager = new AiHostManager({
    filePath: path.join(app.getPath('userData'), 'ai-hosts.json'),
    dataDir: path.join(app.getPath('userData'), 'ai-host'),
    onChange: (list) => broadcastAiHosts(list),
    moliGzipPath: fs.existsSync(packagedMoliRuntime) ? packagedMoliRuntime : devMoliRuntime,
    clientVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
  });
  aiHostManager.startAll();
  return aiHostManager;
}

function settingsPath() { return path.join(app.getPath('userData'), 'lanlink-desktop.json'); }
function readSettings() {
  try { const v = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
function writeSettings(patch) {
  try { const next = { ...readSettings(), ...patch }; fs.mkdirSync(path.dirname(settingsPath()), { recursive: true }); fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), 'utf8'); } catch (e) { console.error('[LANLink] settings write failed:', e && e.message); }
}

function normalizeServerUrl(input) {
  let raw = String(input || '').trim();
  if (!raw) throw new Error('请输入服务器地址');
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) raw = 'http://' + raw;
  let u;
  try { u = new URL(raw); } catch { throw new Error('服务器地址格式不正确'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('服务器地址需以 http:// 或 https:// 开头');
  if (!u.hostname) throw new Error('服务器地址格式不正确');
  if (u.username || u.password) throw new Error('服务器地址中不能包含用户名或密码');
  const pathname = u.pathname.replace(/\/+$/, '');
  if (pathname && pathname !== '') throw new Error('请填写服务器根地址（例如 http://192.168.1.20:3210），不要带路径');
  return u.origin;
}

function timeoutSignal(ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, done: () => clearTimeout(timer) };
}

// Microphone/camera and Notification APIs need a secure context. A LAN server is normally
// plain HTTP, so whitelist its exact origin for Chromium before the app becomes ready.
// Chromium only reads this switch at startup; connectToServer() relaunches once when needed.
function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}
function secureOriginSwitchList() {
  return app.commandLine.getSwitchValue('unsafely-treat-insecure-origin-as-secure').split(',').map((s) => s.trim()).filter(Boolean);
}
function needsLanMediaFlag(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' || isLoopbackHost(u.hostname)) return false;
    return !secureOriginSwitchList().includes(u.origin);
  } catch { return false; }
}
function addLanMediaFlag(url) {
  try {
    if (!needsLanMediaFlag(url)) return;
    const list = secureOriginSwitchList();
    list.push(new URL(url).origin);
    app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', list.join(','));
  } catch {}
}

async function probeServer(input) {
  let url;
  try { url = normalizeServerUrl(input); } catch (e) { return { ok: false, error: e.message }; }
  const t = timeoutSignal(5000);
  try {
    const res = await fetch(url + '/api/health', { signal: t.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return { ok: false, error: '服务器返回 HTTP ' + res.status + '，请确认地址是否正确' };
    const data = await res.json().catch(() => null);
    if (!data || data.ok !== true || data.name !== 'LANLink') return { ok: false, error: '该地址不是 LANLink 服务器，请检查地址和端口' };
    let config = null;
    try {
      const r2 = await fetch(url + '/api/public/config', { signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' } });
      if (r2.ok) config = await r2.json();
    } catch {}
    return { ok: true, url, version: data.version || '', siteName: (config && config.siteName) || '邻语 LANLink', mode: config && config.mode || '' };
  } catch (e) {
    if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) return { ok: false, error: '连接超时，请确认服务器已启动且地址和端口可访问' };
    return { ok: false, error: '无法连接到服务器，请确认服务端已启动、地址和端口正确，并检查服务器电脑的防火墙' };
  } finally { t.done(); }
}

function loadConnectPage(error) {
  pendingError = error ? String(error) : '';
  if (!mainWindow) return;
  mainWindow.loadFile(path.join(__dirname, 'connect.html')).catch(() => {});
}

async function connectToServer(input) {
  const probe = await probeServer(input);
  if (!probe.ok) { pendingError = probe.error; return probe; }
  writeSettings({ serverUrl: probe.url });
  if (needsLanMediaFlag(probe.url)) {
    pendingError = '';
    const relaunchOptions = process.env.PORTABLE_EXECUTABLE_FILE ? { execPath: process.env.PORTABLE_EXECUTABLE_FILE } : {};
    setTimeout(() => { app.relaunch(relaunchOptions); app.exit(0); }, 350);
    return { ok: true, url: probe.url, restarting: true };
  }
  pendingError = '';
  try { await mainWindow.loadURL(probe.url + '/'); }
  catch (e) {
    if (e && e.code === 'ERR_ABORTED') return { ok: true, url: probe.url };
    pendingError = '无法加载服务器页面，请重试';
    return { ok: false, error: pendingError };
  }
  return { ok: true, url: probe.url };
}

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '切换服务器…', accelerator: 'CmdOrCtrl+Shift+S', click: () => loadConnectPage('') },
        { label: '重新加载', accelerator: 'CmdOrCtrl+R', click: () => mainWindow && mainWindow.webContents.reload() },
        { type: 'separator' },
        { label: '退出', role: 'quit' },
      ],
    },
    { label: '编辑', submenu: [ { role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' } ] },
    {
      label: '查看',
      submenu: [
        { label: '全屏', role: 'togglefullscreen' },
        { label: '放大', role: 'zoomIn' },
        { label: '缩小', role: 'zoomOut' },
        { label: '重置缩放', role: 'resetZoom' },
        { type: 'separator' },
        { label: '开发者工具', accelerator: 'F12', click: () => mainWindow && mainWindow.webContents.toggleDevTools() },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于 邻语 LANLink',
          click: () => {
            const s = readSettings();
            dialog.showMessageBox(mainWindow, {
              type: 'info', title: '关于 邻语 LANLink',
              message: '邻语 LANLink 桌面客户端',
              detail: '版本 ' + app.getVersion() + '\n当前服务器 ' + (s.serverUrl || '未连接') + '\n\n局域网内的即时通讯工具：无需云服务，数据由你自己的服务器保存。',
              buttons: ['好的'],
            }).catch(() => {});
          },
        },
        { label: '切换服务器…', click: () => loadConnectPage('') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setupPermissions() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback) => {
    callback(['notifications', 'media', 'fullscreen', 'clipboard-sanitized-write', 'speaker-selection', 'display-capture'].includes(permission));
  });
  ses.setPermissionCheckHandler((wc, permission) => ['notifications', 'media', 'display-capture'].includes(permission));
  // Remote-desktop hosting uses getDisplayMedia only from the LANLink page; the main process
  // picks the screen selected in the remote-desktop view instead of showing Chromium's picker.
  if (typeof ses.setDisplayMediaRequestHandler === 'function') {
    ses.setDisplayMediaRequestHandler(async (request, callback) => {
      try {
        if (!isTrustedRemoteOrigin(request && request.frame && request.frame.url)) { callback({}); return; }
        const { desktopCapturer, screen } = require('electron');
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
        const primary = screen && screen.getPrimaryDisplay ? screen.getPrimaryDisplay() : null;
        let source = remoteSourceId ? sources.find((s) => s.id === remoteSourceId) : null;
        if (!source && primary) source = sources.find((s) => String(s.display_id) === String(primary.id)) || null;
        if (!source) source = sources[0];
        if (!source) { callback({}); return; }
        remoteSelectedDisplayId = source.display_id;
        callback({ video: source });
      } catch (e) { console.error('[LANLink remote capture]', e && e.message); callback({}); }
    });
  }
}

function isTrustedRemoteOrigin(frameUrl) {
  try {
    const current = mainWindow && mainWindow.webContents && mainWindow.webContents.getURL();
    if (!current || !frameUrl) return false;
    return new URL(frameUrl).origin === new URL(current).origin;
  } catch { return false; }
}

function remoteDisplayForSelectedSource() {
  try {
    const { screen } = require('electron');
    if (!screen) return null;
    const displays = screen.getAllDisplays();
    if (remoteSelectedDisplayId != null) {
      const found = displays.find((d) => String(d.id) === String(remoteSelectedDisplayId));
      if (found) return found;
    }
    return screen.getPrimaryDisplay();
  } catch { return null; }
}

async function listRemoteSources() {
  const { desktopCapturer, screen } = require('electron');
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false });
  const displays = screen && typeof screen.getAllDisplays === 'function' ? screen.getAllDisplays() : [];
  const primary = screen && screen.getPrimaryDisplay ? screen.getPrimaryDisplay() : null;
  const list = (sources || []).map((s) => {
    const display = displays.find((d) => String(d.id) === String(s.display_id)) || primary;
    let thumbnail = '';
    try { thumbnail = s.thumbnail && s.thumbnail.toDataURL ? s.thumbnail.toDataURL() : ''; } catch {}
    return { id: s.id, name: s.name, displayId: String(s.display_id || ''), thumbnail, width: display ? display.size.width : 0, height: display ? display.size.height : 0, scaleFactor: display ? display.scaleFactor : 1, primary: display ? String(display.id) === String(primary && primary.id) : false };
  });
  const selected = list.find((s) => s.id === remoteSourceId);
  const primarySource = list.find((s) => s.primary) || list[0];
  const chosen = selected || primarySource;
  if (chosen && chosen.displayId) remoteSelectedDisplayId = chosen.displayId;
  return { sources: list, selectedSourceId: chosen ? chosen.id : '', supported: true };
}

function selectRemoteSource(id) {
  remoteSourceId = String(id || '');
  writeSettings({ remoteSourceId });
  return { sourceId: remoteSourceId };
}

function ensureRemoteInputProc() {
  if (remoteInputProc && remoteInputProc.exitCode === null) return remoteInputProc;
  if (process.platform !== 'win32') return null;
  let script;
  try { script = fs.readFileSync(path.join(__dirname, 'remote-input.ps1'), 'utf8'); }
  catch (e) { console.error('[LANLink remote input] helper missing:', e && e.message); return null; }
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  let child;
  try {
    child = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  } catch (e) { console.error('[LANLink remote input] spawn failed:', e && e.message); return null; }
  remoteInputProc = child;
  let stderrText = '';
  if (child.stderr) child.stderr.on('data', (d) => { stderrText = (stderrText + String(d)).slice(-1200); });
  child.on('error', (e) => { console.error('[LANLink remote input]', e && e.message); if (remoteInputProc === child) remoteInputProc = null; });
  child.on('exit', (code) => { if (remoteInputProc === child) remoteInputProc = null; if (code && stderrText) console.error('[LANLink remote input]', stderrText.slice(-600)); });
  if (child.stdin) child.stdin.on('error', () => {});
  return child;
}

function writeRemoteInput(obj) {
  const child = ensureRemoteInputProc();
  if (!child || !child.stdin) return false;
  try { child.stdin.write(JSON.stringify(obj) + '\n'); return true; } catch { return false; }
}

function clearRemoteInputGate(sessionId) {
  const id = String(sessionId);
  const gate = remoteInputGates.get(id);
  if (!gate) return;
  for (const vk of gate.keys) writeRemoteInput({ op: 'keyup', vk });
  for (const button of gate.buttons) writeRemoteInput({ op: 'up', button, x: null, y: null });
  remoteInputGates.delete(id);
}

function releaseAllRemoteInput() {
  for (const id of Array.from(remoteInputGates.keys())) clearRemoteInputGate(id);
  if (remoteInputProc) { try { remoteInputProc.kill(); } catch {} remoteInputProc = null; }
}

function remoteInputFromRenderer(event, sessionId, input) {
  if (!isTrustedRemoteOrigin(event && event.senderFrame && event.senderFrame.url)) return false;
  const gate = remoteInputGates.get(String(sessionId));
  if (!gate || !input || typeof input !== 'object') return false;
  const display = remoteDisplayForSelectedSource();
  if (!display) return false;
  if (input.kind === 'mouse') {
    if (!['move', 'down', 'up', 'wheel'].includes(input.action)) return false;
    const nx = Number(input.x), ny = Number(input.y);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return false;
    const x = Math.max(0, Math.min(1, nx)), y = Math.max(0, Math.min(1, ny));
    const point = { x: display.bounds.x + x * display.bounds.width, y: display.bounds.y + y * display.bounds.height };
    let physical = point;
    try { const { screen } = require('electron'); if (screen && typeof screen.dipToScreenPoint === 'function') physical = screen.dipToScreenPoint({ x: Math.round(point.x), y: Math.round(point.y) }); } catch {}
    const px = Math.round(physical.x), py = Math.round(physical.y);
    if (input.action === 'wheel') {
      const dy = Math.max(-1200, Math.min(1200, Math.round(Number(input.deltaY) || 0)));
      return writeRemoteInput({ op: 'wheel', x: px, y: py, deltaY: -dy });
    }
    const button = ['left', 'right', 'middle'].includes(input.button) ? input.button : 'left';
    if (input.action === 'move') return writeRemoteInput({ op: 'move', x: px, y: py });
    if (input.action === 'down') gate.buttons.add(button); else gate.buttons.delete(button);
    return writeRemoteInput({ op: input.action, x: px, y: py, button });
  }
  if (input.kind === 'key') {
    if (!['down', 'up'].includes(input.action)) return false;
    const vk = Number(input.vk);
    if (!Number.isInteger(vk) || vk < 1 || vk > 254) return false;
    if (input.action === 'down') gate.keys.add(vk); else gate.keys.delete(vk);
    return writeRemoteInput({ op: input.action === 'down' ? 'keydown' : 'keyup', vk });
  }
  if (input.kind === 'text') {
    const text = String(input.text || '');
    if (!text || text.length > 512) return false;
    return writeRemoteInput({ op: 'text', text });
  }
  return false;
}

function setupRemoteEvents() {
  try {
    const { screen } = require('electron');
    if (!screen || typeof screen.on !== 'function') return;
    const notify = () => {
      for (const w of BrowserWindow.getAllWindows()) {
        try { if (w.webContents && !w.webContents.isDestroyed()) w.webContents.send('lanlink:remote-sources-changed'); } catch {}
      }
    };
    screen.on('display-added', notify);
    screen.on('display-removed', notify);
    screen.on('display-metrics-changed', notify);
  } catch {}
}

function registerIpc() {
  ipcMain.handle('lanlink:get-connect-state', () => ({
    savedServer: readSettings().serverUrl || '',
    defaultServer: DEFAULT_SERVER,
    pendingError: pendingError || '',
    appVersion: app.getVersion(),
    platform: process.platform,
  }));
  ipcMain.handle('lanlink:probe-server', (_e, input) => probeServer(input));
  ipcMain.handle('lanlink:connect', (_e, input) => connectToServer(input));
  ipcMain.handle('lanlink:open-connect', () => { loadConnectPage(''); return true; });
  ipcMain.handle('lanlink:open-external', (_e, url) => { try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(u.toString()); } catch {} return true; });
  ipcMain.handle('lanlink:update-status', async () => (await ensureUpdateService())._status(true));
  ipcMain.handle('lanlink:update-check', async () => (await ensureUpdateService()).check());
  ipcMain.handle('lanlink:update-install', async () => { const s = await ensureUpdateService(); await s.install(); await s.restart(); return s._status(true); });
  ipcMain.handle('lanlink:update-cancel', async () => (await ensureUpdateService()).cancel());
  ipcMain.handle('lanlink:ai-hosts-list', async () => (await ensureAiHostManager()).list());
  ipcMain.handle('lanlink:ai-host-add', async (_e, input) => (await ensureAiHostManager()).add(input || {}));
  ipcMain.handle('lanlink:ai-host-remove', async (_e, id) => (await ensureAiHostManager()).remove(String(id || '')));
  ipcMain.handle('lanlink:ai-host-set-enabled', async (_e, id, enabled) => (await ensureAiHostManager()).setEnabled(String(id || ''), !!enabled));
  ipcMain.handle('lanlink:ai-host-set-runtime', async (_e, id, input) => (await ensureAiHostManager()).setRuntime(String(id || ''), input || {}));
  ipcMain.handle('lanlink:ai-host-resume', async (_e, hostId) => (await ensureAiHostManager()).resume(hostId ? String(hostId) : ''));
  ipcMain.handle('lanlink:remote-list-sources', (event) => { if (!isTrustedRemoteOrigin(event && event.senderFrame && event.senderFrame.url)) return { sources: [], selectedSourceId: '', supported: false }; return listRemoteSources(); });
  ipcMain.handle('lanlink:remote-select-source', (event, id) => { if (!isTrustedRemoteOrigin(event && event.senderFrame && event.senderFrame.url)) return null; return selectRemoteSource(id); });
  ipcMain.handle('lanlink:remote-set-input-allowed', (event, sessionId, allowed) => {
    if (!isTrustedRemoteOrigin(event && event.senderFrame && event.senderFrame.url)) return false;
    const id = String(sessionId || '');
    if (!id) return false;
    if (allowed) { if (!remoteInputGates.has(id)) remoteInputGates.set(id, { keys: new Set(), buttons: new Set() }); }
    else clearRemoteInputGate(id);
    return true;
  });
  ipcMain.handle('lanlink:remote-send-input', (event, sessionId, input) => remoteInputFromRenderer(event, sessionId, input));
}

function createWindow() {
  traceE2E('createWindow begin');
  mainWindow = new BrowserWindow({
    width: 1400, height: 900, minWidth: 980, minHeight: 640,
    title: '邻语 LANLink', backgroundColor: '#0b2a23', show: false,
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
    },
  });
  traceE2E('BrowserWindow created');
  mainWindow.once('ready-to-show', () => { traceE2E('ready-to-show'); if (!E2E_HIDDEN) { try { mainWindow.show(); } catch {} } });
  mainWindow.webContents.on('did-finish-load', () => traceE2E('did-finish-load ' + mainWindow.webContents.getURL()));
  mainWindow.webContents.on('did-fail-load', (_event, code, desc) => traceE2E('did-fail-load ' + code + ' ' + desc));
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(u.toString()); } catch {}
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'file:') return; } catch {}
    event.preventDefault();
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (mainWindow && mainWindow.webContents.getURL().startsWith('file:')) return;
    pendingError = '无法加载服务器页面（' + errorDescription + '），请确认服务器仍然在线';
    loadConnectPage(pendingError);
  });
}

try { const startupServer = readSettings().serverUrl; if (startupServer) addLanMediaFlag(startupServer); } catch {}

const gotLock = process.env.LANLINK_E2E_NO_SINGLE_INSTANCE === '1' ? true : app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); } else {
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); } });
  app.whenReady().then(async () => {
    traceE2E('whenReady');
    try { app.setAppUserModelId(APP_ID); } catch {}
    setupPermissions();
    setupRemoteEvents();
    registerIpc();
    buildMenu();
    traceE2E('menu and ipc registered');
    createWindow();
    traceE2E('createWindow returned');
    try { await ensureAiHostManager(); } catch (e) { console.error('[LANLink AI host] init failed:', e && e.message); }
    const saved = readSettings().serverUrl;
    if (saved) {
      const probe = await probeServer(saved);
      traceE2E('saved server probe ' + probe.ok);
      if (probe.ok) { pendingError = ''; mainWindow.loadURL(saved + '/').catch(() => {}); }
      else { pendingError = probe.error; loadConnectPage(pendingError); }
    } else {
      loadConnectPage('');
    }
    traceE2E('initial navigation requested');
    await reportClientUpdateReady();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { try { releaseAllRemoteInput(); } catch {} try { aiHostManager && aiHostManager.stopAll(); } catch {} });
