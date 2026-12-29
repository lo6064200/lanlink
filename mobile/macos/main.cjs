'use strict';
// LANLink macOS client — Electron main process (connect + chat shell; no Windows-only host features).
const { app, BrowserWindow, Menu, shell, dialog, ipcMain, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const APP_ID = 'com.lanlink.macos';
const DEFAULT_SERVER = 'http://127.0.0.1:3210';
if (process.env.LANLINK_USER_DATA) { try { app.setPath('userData', path.resolve(process.env.LANLINK_USER_DATA)); } catch {} }
if (process.env.LANLINK_E2E_PORT) app.commandLine.appendSwitch('remote-debugging-port', String(process.env.LANLINK_E2E_PORT));
if (process.env.LANLINK_E2E_NO_SANDBOX === '1') app.commandLine.appendSwitch('no-sandbox');
const E2E_HIDDEN = process.env.LANLINK_E2E_HIDDEN === '1';
const E2E_TRACE_FILE = process.env.LANLINK_E2E_TRACE_FILE;
function traceE2E(message) { if (E2E_TRACE_FILE) { try { fs.appendFileSync(E2E_TRACE_FILE, new Date().toISOString() + ' ' + message + '\n'); } catch {} } }
let mainWindow = null;
let pendingError = '';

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
  if (u.pathname.replace(/\/+$/, '') !== '') throw new Error('请填写服务器根地址（例如 http://192.168.1.20:3210），不要带路径');
  return u.origin;
}
function timeoutSignal(ms) { const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), ms); return { signal: ctrl.signal, done: () => clearTimeout(timer) }; }
function isLoopbackHost(hostname) { return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]'; }
function secureOriginSwitchList() { return app.commandLine.getSwitchValue('unsafely-treat-insecure-origin-as-secure').split(',').map((s) => s.trim()).filter(Boolean); }
function needsLanMediaFlag(url) {
  try { const u = new URL(url); return u.protocol === 'http:' && !isLoopbackHost(u.hostname) && !secureOriginSwitchList().includes(u.origin); } catch { return false; }
}
function addLanMediaFlag(url) {
  try { if (!needsLanMediaFlag(url)) return; const list = secureOriginSwitchList(); list.push(new URL(url).origin); app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', list.join(',')); } catch {}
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
    try { const r2 = await fetch(url + '/api/public/config', { signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' } }); if (r2.ok) config = await r2.json(); } catch {}
    return { ok: true, url, version: data.version || '', siteName: (config && config.siteName) || '邻语 LANLink', mode: (config && config.mode) || '' };
  } catch (e) {
    if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) return { ok: false, error: '连接超时，请确认服务器已启动且网络可达' };
    return { ok: false, error: '无法连接到服务器，请确认服务端已启动、地址和端口正确，并检查防火墙或公网入口' };
  } finally { t.done(); }
}
function loadConnectPage(error) { pendingError = error ? String(error) : ''; if (mainWindow) mainWindow.loadFile(path.join(__dirname, 'connect.html')).catch(() => {}); }
async function connectToServer(input) {
  const probe = await probeServer(input);
  if (!probe.ok) { pendingError = probe.error; return probe; }
  writeSettings({ serverUrl: probe.url });
  if (needsLanMediaFlag(probe.url)) {
    pendingError = '';
    setTimeout(() => { app.relaunch(); app.exit(0); }, 350);
    return { ok: true, url: probe.url, restarting: true };
  }
  pendingError = '';
  try { await mainWindow.loadURL(probe.url + '/'); }
  catch (e) { if (e && e.code === 'ERR_ABORTED') return { ok: true, url: probe.url }; pendingError = '无法加载服务器页面，请重试'; return { ok: false, error: pendingError }; }
  return { ok: true, url: probe.url };
}
function buildMenu() {
  const template = [
    { label: 'LANLink', submenu: [ { label: '关于 邻语 LANLink', click: () => { const s = readSettings(); dialog.showMessageBox(mainWindow, { type: 'info', title: '关于 邻语 LANLink', message: '邻语 LANLink macOS 客户端', detail: '版本 ' + app.getVersion() + '\n当前服务器 ' + (s.serverUrl || '未连接') + '\n\n局域网与公网均可连接的团队即时通讯客户端。', buttons: ['好的'] }).catch(() => {}); } }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { label: '退出 LANLink', role: 'quit' } ] },
    { label: '文件', submenu: [ { label: '切换服务器…', accelerator: 'CmdOrCtrl+Shift+S', click: () => loadConnectPage('') }, { label: '重新加载', accelerator: 'CmdOrCtrl+R', click: () => mainWindow && mainWindow.webContents.reload() }, { type: 'separator' }, { label: '关闭窗口', role: 'close' } ] },
    { label: '编辑', submenu: [ { role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' } ] },
    { label: '查看', submenu: [ { role: 'togglefullscreen' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { label: '开发者工具', accelerator: 'Alt+Command+I', click: () => mainWindow && mainWindow.webContents.toggleDevTools() } ] },
    { label: '窗口', submenu: [ { role: 'minimize' }, { role: 'zoom' }, { role: 'front' } ] },
    { label: '帮助', submenu: [ { label: '切换服务器…', click: () => loadConnectPage('') } ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
function setupPermissions() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(['notifications', 'media', 'fullscreen', 'clipboard-sanitized-write', 'speaker-selection'].includes(permission)));
  ses.setPermissionCheckHandler((wc, permission) => ['notifications', 'media'].includes(permission));
}
function registerIpc() {
  ipcMain.handle('lanlink:get-connect-state', () => ({ savedServer: readSettings().serverUrl || '', defaultServer: DEFAULT_SERVER, pendingError: pendingError || '', appVersion: app.getVersion(), platform: process.platform }));
  ipcMain.handle('lanlink:probe-server', (_e, input) => probeServer(input));
  ipcMain.handle('lanlink:connect', (_e, input) => connectToServer(input));
  ipcMain.handle('lanlink:open-connect', () => { loadConnectPage(''); return true; });
  ipcMain.handle('lanlink:open-external', (_e, url) => { try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(u.toString()); } catch {} return true; });
}
function createWindow() {
  mainWindow = new BrowserWindow({ width: 1400, height: 900, minWidth: 980, minHeight: 640, title: '邻语 LANLink', backgroundColor: '#0b2a23', show: false, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
  mainWindow.once('ready-to-show', () => { if (!E2E_HIDDEN) { try { mainWindow.show(); } catch {} } });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(u.toString()); } catch {} return { action: 'deny' }; });
  mainWindow.webContents.on('will-navigate', (event, url) => { try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'file:') return; } catch {} event.preventDefault(); });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => { if (!isMainFrame || errorCode === -3) return; if (mainWindow && mainWindow.webContents.getURL().startsWith('file:')) return; pendingError = '无法加载服务器页面（' + errorDescription + '），请确认服务器仍然在线'; loadConnectPage(pendingError); });
}
async function openInitialPage() {
  const saved = readSettings().serverUrl;
  if (saved) {
    const probe = await probeServer(saved);
    if (probe.ok) { pendingError = ''; await mainWindow.loadURL(saved + '/').catch(() => {}); }
    else { pendingError = probe.error; await loadConnectPage(pendingError); }
  } else {
    await loadConnectPage('');
  }
}
try { const startupServer = readSettings().serverUrl; if (startupServer) addLanMediaFlag(startupServer); } catch {}
const gotLock = process.env.LANLINK_E2E_NO_SINGLE_INSTANCE === '1' ? true : app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); } else {
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); } });
  app.whenReady().then(async () => {
    try { app.setAppUserModelId(APP_ID); } catch {}
    setupPermissions(); registerIpc(); buildMenu(); createWindow();
    await openInitialPage();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) { createWindow(); openInitialPage(); } });
  });
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
