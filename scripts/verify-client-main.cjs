const Module = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert');
const mode = process.argv[2] || 'first';
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lanlink-main-check-'));
if (mode === 'saved') fs.writeFileSync(path.join(userData, 'lanlink-desktop.json'), JSON.stringify({ serverUrl: 'http://192.168.50.20:3210' }));
process.env.LANLINK_USER_DATA = userData;
process.env.PORTABLE_EXECUTABLE_FILE = 'C:\\fake\\LANLink-Client.exe';
let flag = '';
const handlers = {};
const state = { loadedUrl: '', loadedFile: '', relaunched: [], exited: false };
class FakeWindow {
  constructor() { this.webContents = { on() {}, setWindowOpenHandler() {}, getURL: () => state.loadedUrl, reload() {}, toggleDevTools() {} }; }
  once() {} on() {} isMinimized() { return false; } restore() {} show() {} focus() {}
  loadFile(f) { state.loadedFile = f; state.loadedUrl = 'file://' + f; return Promise.resolve(); }
  loadURL(u) { state.loadedUrl = u; return Promise.resolve(); }
  static getAllWindows() { return [new FakeWindow()]; }
}
const app = {
  commandLine: { appendSwitch(k, v) { if (k === 'unsafely-treat-insecure-origin-as-secure') flag = v; }, getSwitchValue(k) { return k === 'unsafely-treat-insecure-origin-as-secure' ? flag : ''; } },
  setPath() {}, getPath() { return userData; }, requestSingleInstanceLock() { return true; }, whenReady() { return Promise.resolve(); },
  on() {}, setAppUserModelId() {}, getVersion() { return '1.0.0'; },
  relaunch(opts) { state.relaunched.push(opts); }, exit() { state.exited = true; },
};
const electronMock = {
  app, BrowserWindow: FakeWindow,
  Menu: { setApplicationMenu() {}, buildFromTemplate(x) { return x; } },
  shell: { openExternal() {} }, dialog: { showMessageBox() { return Promise.resolve(); } },
  ipcMain: { handle(name, fn) { handlers[name] = fn; } },
  session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) { if (request === 'electron') return electronMock; return originalLoad.apply(this, arguments); };
global.fetch = async (url) => ({ ok: true, status: 200, json: async () => String(url).endsWith('/api/health') ? { ok: true, name: 'LANLink', version: '1.0.0' } : { siteName: 'Test', mode: 'community' } });
require(path.resolve(__dirname, '..', 'client', 'main.cjs'));
(async () => {
  await new Promise((r) => setTimeout(r, 60));
  if (mode === 'saved') {
    assert.equal(flag, 'http://192.168.50.20:3210');
    assert.equal(state.loadedUrl, 'http://192.168.50.20:3210/');
    assert.equal(state.relaunched.length, 0);
    console.log('PASS saved LAN server: startup secure-origin flag + direct loadURL');
  } else {
    assert.equal(flag, '');
    assert.ok(state.loadedFile.endsWith('connect.html'));
    const res = await handlers['lanlink:connect'](null, '192.168.50.20:3210');
    assert.deepEqual(res, { ok: true, url: 'http://192.168.50.20:3210', restarting: true });
    assert.ok(JSON.parse(fs.readFileSync(path.join(userData, 'lanlink-desktop.json'), 'utf8')).serverUrl === 'http://192.168.50.20:3210');
    await new Promise((r) => setTimeout(r, 450));
    assert.equal(state.relaunched.length, 1);
    assert.equal(state.relaunched[0].execPath, 'C:\\fake\\LANLink-Client.exe');
    assert.equal(state.exited, true);
    console.log('PASS first LAN connect: saved server + relaunch original portable exe');
  }
  fs.rmSync(userData, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => { console.error(e.stack); process.exit(1); });
