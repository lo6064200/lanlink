'use strict';
// LANLink desktop client — Electron main process.
const { app, BrowserWindow, Menu, shell, dialog, ipcMain, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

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
  aiHostManager = new AiHostManager({
    filePath: path.join(app.getPath('userData'), 'ai-hosts.json'),
    dataDir: path.join(app.getPath('userData'), 'ai-host'),
    onChange: (list) => broadcastAiHosts(list),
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
    if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) return { ok: false, error: '连接超时，请确认服务器已启动且与本机处于同一局域网' };
    return { ok: false, error: '无法连接到服务器，请确认服务端已启动、地址和端口正确，并检查 Windows 防火墙' };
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
    callback(['notifications', 'media', 'fullscreen', 'clipboard-sanitized-write', 'speaker-selection'].includes(permission));
  });
  ses.setPermissionCheckHandler((wc, permission) => ['notifications', 'media'].includes(permission));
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
  ipcMain.handle('lanlink:ai-hosts-list', async () => (await ensureAiHostManager()).list());
  ipcMain.handle('lanlink:ai-host-add', async (_e, input) => (await ensureAiHostManager()).add(input || {}));
  ipcMain.handle('lanlink:ai-host-remove', async (_e, id) => (await ensureAiHostManager()).remove(String(id || '')));
  ipcMain.handle('lanlink:ai-host-set-enabled', async (_e, id, enabled) => (await ensureAiHostManager()).setEnabled(String(id || ''), !!enabled));
  ipcMain.handle('lanlink:ai-host-set-runtime', async (_e, id, input) => (await ensureAiHostManager()).setRuntime(String(id || ''), input || {}));
  ipcMain.handle('lanlink:ai-host-resume', async (_e, hostId) => (await ensureAiHostManager()).resume(hostId ? String(hostId) : ''));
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
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { try { aiHostManager && aiHostManager.stopAll(); } catch {} });
