import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { makeTempDir, rmDir, apiClient } from "./helpers.mjs";
import { createLanLinkServer } from "../server/src/app.mjs";
import { PluginService } from "../server/src/plugins.mjs";
import {
  MoliUpdater, parseOfficialMoliRelease, compareMoliVersions,
  MOLI_RELEASES_LATEST, MOLI_RELEASE_BASE,
} from "../server/src/moli-updater.mjs";
import {
  MOLI_VERSION, MOLI_TARGETS, MOLI_ARCHIVES, MOLI_PLUGIN_ID,
  MOLI_PLUGIN_SOURCE, moliSha256, moliTargetFor,
} from "../shared/moli-feature.mjs";
import { AiHostManager } from "../shared/ai-host.mjs";

const target = moliTargetFor();
const NEW_VERSION = "1.1.39";
const NEXT_VERSION = "1.1.40";
const releases = new Map();
let activeRelease = NEW_VERSION;
let fetchCalls = [];
let tamperArchiveTarget = "";
let apiFailureStatus = 0;
let app, api, base, dataDir, adminToken, aliceToken, alice;
let hostWs = null;

function buildBinary(version, key) {
  // Distinct, deterministic 1 KiB payloads (>= the injected updater floor).
  const b = Buffer.alloc(1024, 0);
  Buffer.from("LANLink fake Moli " + version + " " + key + " ").copy(b, 0);
  for (let i = 64; i < b.length; i++) b[i] = (i * 31 + version.length * 7 + key.length) & 0xff;
  return b;
}

async function buildRelease(version) {
  const assets = [];
  const files = new Map();
  for (const key of Object.keys(MOLI_TARGETS)) {
    const base = MOLI_TARGETS[key];
    const src = MOLI_ARCHIVES[key];
    const binary = buildBinary(version, key);
    const member = "moli-v" + version + "-" + src.rust + "/" + base.binary;
    const archive = Buffer.from(await new Bun.Archive({ [member]: binary }).bytes());
    const url = MOLI_RELEASE_BASE + "/download/v" + version + "/" + src.archive;
    files.set(url, { archive, binary, target: key });
    assets.push({
      name: src.archive, size: archive.length, digest: "sha256:" + moliSha256(archive),
      // Deliberately not trusted: the parser must build its own official URL.
      browser_download_url: "https://untrusted.example.invalid/download/" + src.archive,
    });
  }
  const raw = {
    tag_name: "v" + version, draft: false, prerelease: false,
    published_at: "2026-12-30T00:00:00Z", body: "Test release " + version,
    html_url: MOLI_RELEASE_BASE + "/tag/v" + version, assets,
  };
  releases.set(version, { raw, files });
  return { raw, files };
}

async function fakeFetch(url, opts = {}) {
  const u = String(url);
  fetchCalls.push(u);
  if (u === MOLI_RELEASES_LATEST) {
    if (apiFailureStatus) return new Response("official unavailable", { status: apiFailureStatus });
    const rel = releases.get(activeRelease);
    return new Response(JSON.stringify(rel.raw), { status: 200, headers: { "content-type": "application/json" } });
  }
  let entry = null;
  for (const rel of releases.values()) { if (rel.files.has(u)) { entry = rel.files.get(u); break; } }
  if (!entry) return new Response("asset not found", { status: 404 });
  let data = entry.archive;
  if (tamperArchiveTarget && u.endsWith("/v" + activeRelease + "/" + MOLI_ARCHIVES[tamperArchiveTarget].archive)) {
    data = Buffer.from(entry.archive); data[data.length - 1] ^= 0xff;
  }
  return new Response(data, { status: 200, headers: { "content-length": String(data.length), "content-type": "application/octet-stream" } });
}

function connectHost(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, "ws") + "/api/ai/hosts/ws?token=" + encodeURIComponent(token));
    const inbox = [];
    const waiters = [];
    let opened = false;
    ws.addEventListener("message", (ev) => {
      let msg; try { msg = JSON.parse(String(ev.data)); } catch { return; }
      const idx = waiters.findIndex((w) => w.pred(msg));
      if (idx >= 0) { const w = waiters.splice(idx, 1)[0]; clearTimeout(w.timer); w.resolve(msg); }
      else inbox.push(msg);
    });
    const client = {
      ws, inbox,
      next(pred, timeout = 5000) {
        const fn = typeof pred === "string" ? (m) => m.type === pred : pred;
        const i = inbox.findIndex(fn);
        if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
        return new Promise((res, rej) => {
          const w = { pred: fn, resolve: res };
          w.timer = setTimeout(() => { const j = waiters.indexOf(w); if (j >= 0) waiters.splice(j, 1); rej(new Error("Timed out waiting for host websocket message")); }, timeout);
          waiters.push(w);
        });
      },
      send(obj) { ws.send(JSON.stringify(obj)); },
      close() { return new Promise((res) => { if (ws.readyState === WebSocket.CLOSED) return res(); ws.addEventListener("close", () => res()); try { ws.close(); } catch { res(); } }); },
    };
    ws.addEventListener("open", () => { opened = true; resolve(client); });
    ws.addEventListener("error", () => { if (!opened) reject(new Error("host websocket connection failed")); });
    setTimeout(() => { if (!opened) reject(new Error("host websocket connect timeout")); }, 4000);
  });
}

async function waitFor(fn, timeout = 5000, label = "condition") {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("Timed out waiting for " + label);
}

const runtimeRoot = () => path.join(dataDir, "plugins", "runtime");
const manifestFile = (version) => path.join(runtimeRoot(), "moli-packages", version, "manifest.json");
const gzipFile = (version, key) => path.join(runtimeRoot(), "moli-packages", version, key, "moli-" + key + ".gz");

beforeAll(async () => {
  await buildRelease(NEW_VERSION);
  await buildRelease(NEXT_VERSION);
  dataDir = makeTempDir("lanlink-moli-update-");
  app = await createLanLinkServer({
    port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123",
    quiet: true, autoStopOnSignal: false,
    moliUpdate: { fetchImpl: fakeFetch, minBinaryBytes: 128, maxBinaryBytes: 4 * 1024 * 1024 },
  });
  base = "http://127.0.0.1:" + app.port;
  api = apiClient(base);
  let r = await api.request("/api/auth/login", { method: "POST", json: { username: "admin", password: "Admin#123", deviceName: "admin-moli-updater" } });
  expect(r.status).toBe(200); adminToken = r.data.token;
  r = await api.request("/api/admin/ai/company-key", { method: "PUT", token: adminToken, json: { apiKey: "sk-moli-update-company-secret-123456" } });
  expect(r.status).toBe(200);
  r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "moli_updater_alice", password: "alice123", nickname: "升级测试员" } });
  expect(r.status).toBe(200); alice = r.data.user;
  r = await api.request("/api/auth/login", { method: "POST", json: { username: "moli_updater_alice", password: "alice123", deviceName: "updater-alice-pc" } });
  expect(r.status).toBe(200); aliceToken = r.data.token;
});

afterAll(async () => {
  try { await hostWs?.close(); } catch {}
  if (app) await app.stop();
  if (dataDir) rmDir(dataDir);
});

describe("LANLink v1.11 Moli official update channel", () => {
  test("release metadata parser is strict and only constructs fixed official URLs", async () => {
    expect(compareMoliVersions("1.1.39", "1.1.38")).toBe(1);
    expect(compareMoliVersions(MOLI_VERSION, "1.1.38")).toBe(0);
    const raw = releases.get(NEW_VERSION).raw;
    const parsed = parseOfficialMoliRelease(raw);
    expect(parsed.version).toBe(NEW_VERSION);
    expect(parsed.tag).toBe("v" + NEW_VERSION);
    expect(parsed.releaseUrl).toBe(MOLI_RELEASE_BASE + "/tag/v" + NEW_VERSION);
    expect(Object.keys(parsed.assets)).toEqual(Object.keys(MOLI_TARGETS));
    expect(parsed.assets[target].url).toBe(MOLI_RELEASE_BASE + "/download/v" + NEW_VERSION + "/" + MOLI_ARCHIVES[target].archive);
    expect(parsed.assets[target].url).not.toContain("untrusted.example.invalid");
    const bads = [
      { ...raw, draft: true }, { ...raw, prerelease: true },
      { ...raw, tag_name: "latest" }, { ...raw, tag_name: "v1.1" },
      { ...raw, assets: raw.assets.slice(1) },
      { ...raw, assets: [...raw.assets, raw.assets[0]] },
      { ...raw, assets: raw.assets.map((a, i) => i === 0 ? { ...a, digest: "sha256:xyz" } : a) },
      { ...raw, assets: raw.assets.map((a, i) => i === 0 ? { ...a, size: 0 } : a) },
      { ...raw, assets: undefined },
    ];
    for (const bad of bads) {
      let err = null; try { parseOfficialMoliRelease(bad); } catch (e) { err = e; }
      expect(err && err.code).toBe("MOLI_BAD_RELEASE");
    }
  });

  test("checking for updates is admin-only, installed and reports the official release availability", async () => {
    let r = await api.request("/api/admin/plugins/moli/update", { token: aliceToken });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/plugins/moli/update", { token: adminToken });
    expect(r.status).toBe(200);
    expect(r.data.current).toBe(MOLI_VERSION); expect(r.data.installed).toBe(false);
    expect(r.data.updateAvailable).toBe(false); expect(r.data.canUpdate).toBe(false);
    r = await api.request("/api/admin/plugins/moli/check", { method: "POST", token: aliceToken });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/plugins/install", { method: "POST", token: adminToken, json: { key: MOLI_PLUGIN_ID } });
    expect(r.status).toBe(200);
    expect(r.data.moliUpdate.current).toBe(MOLI_VERSION);
    expect(r.data.moliUpdate.installed).toBe(true);
    fetchCalls = [];
    r = await api.request("/api/admin/plugins/moli/check", { method: "POST", token: adminToken });
    expect(r.status).toBe(200);
    expect(r.data.current).toBe(MOLI_VERSION);
    expect(r.data.latest.version).toBe(NEW_VERSION);
    expect(r.data.updateAvailable).toBe(true); expect(r.data.canUpdate).toBe(true);
    expect(r.data.canRollback).toBe(false); expect(r.data.busy).toBe(false);
    expect(r.data.lastError).toBe(null);
    expect(fetchCalls).toEqual([MOLI_RELEASES_LATEST]);
    expect(fs.existsSync(path.join(runtimeRoot(), "moli-update-state.json"))).toBe(true);
    r = await api.request("/api/admin/plugins", { token: adminToken });
    expect(r.status).toBe(200);
    expect(r.data.moliUpdate.latest.version).toBe(NEW_VERSION);
    expect(r.data.catalog.find((p) => p.id === MOLI_PLUGIN_ID).version).toBe(MOLI_VERSION);
    expect(r.data.plugins.find((p) => p.id === MOLI_PLUGIN_ID).version).toBe(MOLI_VERSION);
    r = await api.request("/api/plugins/marketplace", { token: aliceToken });
    expect(r.status).toBe(200);
    expect(r.data.plugins.find((p) => p.id === MOLI_PLUGIN_ID).version).toBe(MOLI_VERSION);
  });

  test("upgrade rejects stale expected versions and digest-mismatched archives without switching", async () => {
    let r = await api.request("/api/admin/plugins/moli/upgrade", { method: "POST", token: aliceToken, json: { expectedVersion: NEW_VERSION } });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/plugins/moli/upgrade", { method: "POST", token: adminToken, json: { expectedVersion: "9.9.9" } });
    expect(r.status).toBe(409); expect(r.data.error.code).toBe("MOLI_VERSION_CHANGED");
    expect(app.pluginService.moliRuntimeVersion()).toBe(MOLI_VERSION);
    tamperArchiveTarget = Object.keys(MOLI_TARGETS)[0];
    try {
      r = await api.request("/api/admin/plugins/moli/upgrade", { method: "POST", token: adminToken, json: { expectedVersion: NEW_VERSION } });
    } finally { tamperArchiveTarget = ""; }
    expect(r.status).toBe(502);
    expect(r.data.error.code).toBe("MOLI_BAD_SHA256");
    expect(app.pluginService.moliRuntimeVersion()).toBe(MOLI_VERSION);
    const status = app.pluginService.moliUpdateStatus();
    expect(status.current).toBe(MOLI_VERSION);
    expect(status.busy).toBe(false);
    expect(status.lastError.code).toBe("MOLI_BAD_SHA256");
    expect(status.lastError.at > 0).toBe(true);
    expect(fs.existsSync(manifestFile(NEW_VERSION))).toBe(false);
    const row = app.db.query("SELECT version FROM plugins WHERE id = ?").get(MOLI_PLUGIN_ID);
    expect(row.version).toBe(MOLI_VERSION);
    r = await api.request("/api/admin/plugins/moli/rollback", { method: "POST", token: adminToken });
    expect(r.status).toBe(409); expect(r.data.error.code).toBe("MOLI_NO_PREVIOUS");
  });

  test("one-click upgrade verifies every platform runtime, switches atomically and survives a restart", async () => {
    fetchCalls = [];
    let r = await api.request("/api/admin/plugins/moli/upgrade", { method: "POST", token: adminToken, json: { expectedVersion: NEW_VERSION } });
    expect(r.status).toBe(200);
    expect(r.data.current).toBe(NEW_VERSION);
    expect(r.data.previous).toBe(MOLI_VERSION);
    expect(r.data.latest.version).toBe(NEW_VERSION);
    expect(r.data.updateAvailable).toBe(false); expect(r.data.canUpdate).toBe(false);
    expect(r.data.canRollback).toBe(true); expect(r.data.busy).toBe(false);
    expect(r.data.lastError).toBe(null);
    expect(fetchCalls.filter((u) => u === MOLI_RELEASES_LATEST).length).toBe(1);
    const downloads = fetchCalls.filter((u) => u.includes("/download/v" + NEW_VERSION + "/"));
    expect(downloads.length).toBe(Object.keys(MOLI_TARGETS).length);
    for (const key of Object.keys(MOLI_TARGETS)) {
      const url = MOLI_RELEASE_BASE + "/download/v" + NEW_VERSION + "/" + MOLI_ARCHIVES[key].archive;
      expect(downloads.filter((u) => u === url).length).toBe(1);
    }
    expect(downloads.every((u) => u.startsWith(MOLI_RELEASE_BASE + "/"))).toBe(true);
    expect(fetchCalls.some((u) => u.includes("untrusted.example.invalid"))).toBe(false);
    const manifest = JSON.parse(fs.readFileSync(manifestFile(NEW_VERSION), "utf8"));
    expect(manifest.version).toBe(NEW_VERSION);
    expect(Object.keys(manifest.targets).sort()).toEqual(Object.keys(MOLI_TARGETS).sort());
    for (const key of Object.keys(MOLI_TARGETS)) {
      const entry = releases.get(NEW_VERSION).files.get(MOLI_RELEASE_BASE + "/download/v" + NEW_VERSION + "/" + MOLI_ARCHIVES[key].archive);
      const gz = fs.readFileSync(gzipFile(NEW_VERSION, key));
      expect(manifest.targets[key].binarySha256).toBe(moliSha256(entry.binary));
      expect(manifest.targets[key].gzipSha256).toBe(moliSha256(gz));
      expect(manifest.targets[key].gzipSize).toBe(gz.length);
      expect(manifest.targets[key].binary).toBe(MOLI_TARGETS[key].binary);
      expect(zlib.gunzipSync(gz)).toEqual(entry.binary);
      expect(manifest.targets[key].archiveSha256).toBe(moliSha256(entry.archive));
      expect(manifest.targets[key].archiveSize).toBe(entry.archive.length);
    }
    const state = JSON.parse(fs.readFileSync(path.join(runtimeRoot(), "moli-update-state.json"), "utf8"));
    expect(state.current).toBe(NEW_VERSION); expect(state.previous).toBe(MOLI_VERSION);
    expect(state.lastUpdate).toMatchObject({ from: MOLI_VERSION, to: NEW_VERSION, reason: "upgrade" });
    expect(app.db.query("SELECT version FROM plugins WHERE id = ?").get(MOLI_PLUGIN_ID).version).toBe(NEW_VERSION);
    const installedPkg = JSON.parse(fs.readFileSync(path.join(dataDir, "plugins", "installed", MOLI_PLUGIN_ID, "package.json"), "utf8"));
    expect(installedPkg.version).toBe(NEW_VERSION);
    expect(fs.readFileSync(path.join(dataDir, "plugins", "installed", MOLI_PLUGIN_ID, "index.mjs"), "utf8")).toBe(MOLI_PLUGIN_SOURCE);
    r = await api.request("/api/admin/plugins", { token: adminToken });
    expect(r.data.moliUpdate.current).toBe(NEW_VERSION);
    expect(r.data.catalog.find((p) => p.id === MOLI_PLUGIN_ID).version).toBe(NEW_VERSION);
    expect(r.data.plugins.find((p) => p.id === MOLI_PLUGIN_ID).version).toBe(NEW_VERSION);
    r = await api.request("/api/plugins/marketplace", { token: aliceToken });
    expect(r.data.plugins.find((p) => p.id === MOLI_PLUGIN_ID).version).toBe(NEW_VERSION);
    if (target) {
      const ready = await app.pluginService.ensureMoliRuntime();
      expect(ready.version).toBe(NEW_VERSION); expect(ready.target).toBe(target); expect(ready.source).toBe("downloaded");
      const entry = releases.get(NEW_VERSION).files.get(MOLI_RELEASE_BASE + "/download/v" + NEW_VERSION + "/" + MOLI_ARCHIVES[target].archive);
      expect(fs.readFileSync(ready.binaryPath)).toEqual(entry.binary);
      expect(fs.readFileSync(ready.patchPath, "utf8")).toBe(JSON.stringify([{ insert: [{ id: "lanlink-plugin-" + MOLI_PLUGIN_ID, name: path.join(ready.pluginDir, "index.mjs") }] }], null, 2));
    }
    const reloaded = new PluginService({ db: app.db, dataDir, broadcast: null });
    expect(reloaded.moliRuntimeVersion()).toBe(NEW_VERSION);
    expect(reloaded.adminList().plugins.find((p) => p.id === MOLI_PLUGIN_ID).version).toBe(NEW_VERSION);
    expect(reloaded.moliUpdateStatus().canRollback).toBe(true);
  });

  test("remote employee hosts must advertise download support, receive pinned metadata and verify the upgraded runtime", async () => {
    if (!target) return;
    let r = await api.request("/api/ai/hosts", { method: "POST", token: aliceToken, json: { name: "升级测试电脑", platform: "win32", version: "1.10.0" } });
    expect(r.status).toBe(200);
    const host = r.data.host; const hostToken = r.data.token;
    hostWs = await connectHost(hostToken);
    await hostWs.next("host:welcome");
    r = await api.request("/api/admin/ai/hosts/" + host.id + "/employee", { method: "POST", token: adminToken, json: { name: "升级测试员工", persona: "你负责验证服务器下发的新版 Moli 浏览器运行时。" } });
    expect(r.status).toBe(200); const agent = r.data.agent;
    r = await api.request("/api/conversations/direct", { method: "POST", token: aliceToken, json: { userId: agent.userId } });
    expect(r.status).toBe(200); const conversationId = r.data.conversation.id;
    r = await api.request("/api/plugins/" + MOLI_PLUGIN_ID + "/install", { method: "POST", token: aliceToken });
    expect(r.status).toBe(200);
    r = await api.request("/api/conversations/" + conversationId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "请使用 Moli 查询 WebAssembly 的官方资料" } });
    expect(r.status).toBe(200);
    const failedRun = await waitFor(() => {
      const row = app.db.query("SELECT * FROM ai_runs WHERE conversation_id = ? ORDER BY id DESC LIMIT 1").get(conversationId);
      return row && row.status === "failed" ? row : null;
    }, 5000, "old host is rejected for lacking upgrade capability");
    expect(failedRun.error).toContain("不支持在线获取新版 Moli 运行时");
    expect(hostWs.inbox.some((m) => m.type === "host:run")).toBe(false);
    hostWs.send({ type: "host:hello", clientVersion: "1.11.0", platform: "win32", arch: "x64", moliTarget: target, capabilities: ["moli-runtime-download"] });
    await waitFor(() => app.aiService.hostConnections.get(host.id)?.moliTarget === target, 2000, "host capability handshake");
    r = await api.request("/api/conversations/" + conversationId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "请再次使用 Moli 查询资料" } });
    expect(r.status).toBe(200);
    const hostRun = await hostWs.next("host:run", 8000);
    expect(Array.isArray(hostRun.job.hostFeatures) && hostRun.job.hostFeatures.includes("moli")).toBe(true);
    expect(hostRun.job.moliRuntimeVersion).toBe(NEW_VERSION);
    expect(hostRun.job.moliRuntime).toMatchObject({ version: NEW_VERSION, target, binary: MOLI_TARGETS[target].binary, bundled: false });
    expect(hostRun.job.moliRuntime.binarySha256).toMatch(/^[0-9a-f]{64}$/);
    expect(hostRun.job.moliRuntime.gzipSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(hostRun.job.moliRuntime.gzipSize).toBeGreaterThan(0);
    expect(hostRun.job.moliBinaryPath).toBeUndefined();
    expect(hostRun.job.pluginPatchPaths).toEqual([]); expect(hostRun.job.pluginModuleDirs).toEqual([]);
    const expectedGz = fs.readFileSync(gzipFile(NEW_VERSION, target));
    expect(hostRun.job.moliRuntime.gzipSha256).toBe(moliSha256(expectedGz));
    let raw = await fetch(base + "/api/ai/hosts/moli-runtime?version=" + NEW_VERSION + "&target=" + target, { headers: { Authorization: "Bearer " + hostToken } });
    expect(raw.status).toBe(200);
    expect(raw.headers.get("content-type")).toContain("application/gzip");
    expect(raw.headers.get("x-lanlink-moli-version")).toBe(NEW_VERSION);
    expect(raw.headers.get("x-lanlink-moli-target")).toBe(target);
    expect(Buffer.from(await raw.arrayBuffer())).toEqual(expectedGz);
    r = await api.request("/api/ai/hosts/moli-runtime?version=" + NEW_VERSION + "&target=" + target);
    expect(r.status).toBe(401); expect(r.data.error.code).toBe("BAD_HOST_TOKEN");
    r = await api.request("/api/ai/hosts/moli-runtime?version=9.9.9&target=" + target, { token: hostToken });
    expect(r.status).toBe(404); expect(r.data.error.code).toBe("MOLI_RUNTIME_NOT_FOUND");
    r = await api.request("/api/ai/hosts/moli-runtime?version=" + MOLI_VERSION + "&target=" + target, { token: hostToken });
    expect(r.status).toBe(409); expect(r.data.error.code).toBe("MOLI_RUNTIME_BUNDLED");
    r = await api.request("/api/ai/hosts/moli-runtime?version=" + NEW_VERSION + "&target=android-arm64", { token: hostToken });
    expect(r.status).toBe(400); expect(r.data.error.code).toBe("MOLI_BAD_TARGET");
    try {
      const bad = Buffer.from(expectedGz); bad[bad.length - 1] ^= 0xff; fs.writeFileSync(gzipFile(NEW_VERSION, target), bad);
      r = await api.request("/api/ai/hosts/moli-runtime?version=" + NEW_VERSION + "&target=" + target, { token: hostToken });
      expect(r.status).toBe(500); expect(r.data.error.code).toBe("MOLI_RUNTIME_CORRUPT");
    } finally { fs.writeFileSync(gzipFile(NEW_VERSION, target), expectedGz); }
    const remoteTemp = makeTempDir("lanlink-moli-upgrade-host-");
    try {
      let fetches = 0; let captured = null;
      const manager = new AiHostManager({
        filePath: path.join(remoteTemp, "ai-hosts.json"), dataDir: path.join(remoteTemp, "data"),
        moliGzipPath: "", platform: "win32", arch: "x64", moliTarget: target, clientVersion: "1.11.0",
        fetchImpl: async (...args) => { fetches++; return await fetch(...args); },
        runJob: async (job) => { captured = job; return { finalResponse: "已使用新版 Moli。", dshSessionId: "moli-upgrade-host-session", finishReason: "completed" }; },
      });
      const entry = { id: host.id, serverUrl: base, token: hostToken };
      await manager.executeJob(entry, hostRun.job);
      expect(fetches).toBe(1); expect(captured).not.toBeNull();
      const runtimeDir = path.join(remoteTemp, "data", "features", NEW_VERSION, target);
      expect(captured.moliBinaryPath).toBe(path.join(runtimeDir, MOLI_TARGETS[target].binary));
      const fakeBinary = releases.get(NEW_VERSION).files.get(MOLI_RELEASE_BASE + "/download/v" + NEW_VERSION + "/" + MOLI_ARCHIVES[target].archive).binary;
      expect(fs.readFileSync(captured.moliBinaryPath)).toEqual(fakeBinary);
      expect(captured.pluginPatchPaths.length).toBe(1);
      expect(captured.pluginModuleDirs).toEqual([path.join(runtimeDir, "plugin")]);
      const patch = JSON.parse(fs.readFileSync(captured.pluginPatchPaths[0], "utf8"));
      expect(patch[0].insert[0].name).toBe(path.join(runtimeDir, "plugin", "index.mjs"));
      expect(fs.readFileSync(path.join(runtimeDir, "plugin", "index.mjs"), "utf8")).toBe(MOLI_PLUGIN_SOURCE);
      expect(JSON.parse(fs.readFileSync(path.join(runtimeDir, "plugin", "package.json"), "utf8")).version).toBe(NEW_VERSION);
      const localGz = path.join(remoteTemp, "data", "features", "packages", NEW_VERSION, target, "moli-" + target + ".gz");
      expect(fs.readFileSync(localGz)).toEqual(expectedGz);
      const secondCaptured = captured;
      await manager.executeJob(entry, hostRun.job);
      expect(fetches).toBe(1);
      expect(captured.moliBinaryPath).toBe(secondCaptured.moliBinaryPath);
      const noPinDir = makeTempDir("lanlink-moli-nopin-");
      try {
        let fetchedBad = 0; let pinErr = null;
        const noPin = new AiHostManager({
          filePath: path.join(noPinDir, "ai-hosts.json"), dataDir: path.join(noPinDir, "data"),
          moliGzipPath: "", moliTarget: target,
          fetchImpl: async () => { fetchedBad++; return new Response("no", { status: 500 }); },
          runJob: async () => { throw new Error("must not run"); },
        });
        const badJob = { ...hostRun.job }; delete badJob.moliRuntime;
        try { await noPin.executeJob(entry, badJob); } catch (e) { pinErr = e; }
        expect(String(pinErr && pinErr.message)).toContain("运行时校验信息");
        expect(fetchedBad).toBe(0);
      } finally { rmDir(noPinDir); }
    } finally { rmDir(remoteTemp); }
    hostWs.send({ type: "host:result", runId: hostRun.runId, ok: true, result: { finalResponse: "已使用新版 Moli。", dshSessionId: "moli-upgrade-host-session", finishReason: "completed" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(hostRun.runId)?.status === "done", 5000, "upgraded host run completes");
  });

  test("rollback restores the previous bundled runtime and removes the rollback point", async () => {
    let r = await api.request("/api/admin/plugins/moli/rollback", { method: "POST", token: adminToken });
    expect(r.status).toBe(200);
    expect(r.data.current).toBe(MOLI_VERSION);
    expect(r.data.previous).toBe(null);
    expect(r.data.latest.version).toBe(NEW_VERSION);
    expect(r.data.updateAvailable).toBe(true); expect(r.data.canUpdate).toBe(true);
    expect(r.data.canRollback).toBe(false);
    expect(app.pluginService.moliRuntimeVersion()).toBe(MOLI_VERSION);
    expect(app.db.query("SELECT version FROM plugins WHERE id = ?").get(MOLI_PLUGIN_ID).version).toBe(MOLI_VERSION);
    const installedPkg = JSON.parse(fs.readFileSync(path.join(dataDir, "plugins", "installed", MOLI_PLUGIN_ID, "package.json"), "utf8"));
    expect(installedPkg.version).toBe(MOLI_VERSION);
    r = await api.request("/api/admin/plugins", { token: adminToken });
    expect(r.data.moliUpdate.current).toBe(MOLI_VERSION);
    expect(r.data.catalog.find((p) => p.id === MOLI_PLUGIN_ID).version).toBe(MOLI_VERSION);
    expect(fs.existsSync(manifestFile(NEW_VERSION))).toBe(true); // cached package kept for a later upgrade
    r = await api.request("/api/admin/plugins/moli/rollback", { method: "POST", token: adminToken });
    expect(r.status).toBe(409); expect(r.data.error.code).toBe("MOLI_NO_PREVIOUS");
  });

  test("rollback re-verifies a file-backed previous runtime and fails closed when it is corrupt", async () => {
    activeRelease = NEW_VERSION;
    let r = await api.request("/api/admin/plugins/moli/check", { method: "POST", token: adminToken });
    expect(r.status).toBe(200); expect(r.data.latest.version).toBe(NEW_VERSION);
    r = await api.request("/api/admin/plugins/moli/upgrade", { method: "POST", token: adminToken, json: { expectedVersion: NEW_VERSION } });
    expect(r.status).toBe(200); expect(r.data.current).toBe(NEW_VERSION); expect(r.data.previous).toBe(MOLI_VERSION);
    activeRelease = NEXT_VERSION;
    r = await api.request("/api/admin/plugins/moli/check", { method: "POST", token: adminToken });
    expect(r.status).toBe(200); expect(r.data.latest.version).toBe(NEXT_VERSION);
    r = await api.request("/api/admin/plugins/moli/upgrade", { method: "POST", token: adminToken, json: { expectedVersion: NEXT_VERSION } });
    expect(r.status).toBe(200); expect(r.data.current).toBe(NEXT_VERSION); expect(r.data.previous).toBe(NEW_VERSION);
    const previousGz = gzipFile(NEW_VERSION, Object.keys(MOLI_TARGETS)[0]);
    const original = fs.readFileSync(previousGz);
    try {
      const bad = Buffer.from(original); bad[bad.length - 1] ^= 0xff; fs.writeFileSync(previousGz, bad);
      r = await api.request("/api/admin/plugins/moli/rollback", { method: "POST", token: adminToken });
      expect(r.status).toBe(409); expect(r.data.error.code).toBe("MOLI_PREVIOUS_CORRUPT");
      expect(app.pluginService.moliRuntimeVersion()).toBe(NEXT_VERSION);
    } finally { fs.writeFileSync(previousGz, original); }
    r = await api.request("/api/admin/plugins/moli/rollback", { method: "POST", token: adminToken });
    expect(r.status).toBe(200); expect(r.data.current).toBe(NEW_VERSION); expect(r.data.previous).toBe(null);
    expect(app.pluginService.moliRuntimeVersion()).toBe(NEW_VERSION);
    expect(app.pluginService.moliUpdateStatus().latest.version).toBe(NEXT_VERSION);
    expect(app.pluginService.moliUpdateStatus().updateAvailable).toBe(true);
  });
});
