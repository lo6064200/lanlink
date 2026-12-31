import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { makeTempDir, rmDir, apiClient } from "./helpers.mjs";
import { createLanLinkServer } from "../server/src/app.mjs";
import { AiHostManager } from "../shared/ai-host.mjs";
import { ensurePluginDependencyLink } from "../shared/dsh-proc.mjs";
import {
  MOLI_VERSION, MOLI_PLUGIN_ID, MOLI_PLUGIN_NAME, MOLI_PLUGIN_SOURCE, MOLI_SKILL_PROMPT,
  MOLI_TARGETS, moliGzipAsset, moliTargetFor, materializeMoliFeature,
} from "../shared/moli-feature.mjs";

let app, api, base, dataDir;
let adminToken, aliceToken, alice, host, hostWs, agent;
let conversationId = 0;
const target = moliTargetFor();
const assetPath = target ? path.resolve(import.meta.dir, "..", "assets", "moli", moliGzipAsset(target)) : "";
const hasAsset = !!assetPath && fs.existsSync(assetPath);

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
      close() { return new Promise((res) => { if (ws.readyState === WebSocket.CLOSED) return res(); ws.addEventListener("close", () => res(), { once: true }); try { ws.close(); } catch { res(); } }); },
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

beforeAll(async () => {
  dataDir = makeTempDir("lanlink-moli-");
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false });
  base = "http://127.0.0.1:" + app.port;
  api = apiClient(base);
  let r = await api.request("/api/auth/login", { method: "POST", json: { username: "admin", password: "Admin#123", deviceName: "admin-moli-test" } });
  expect(r.status).toBe(200); adminToken = r.data.token;
  r = await api.request("/api/admin/ai/company-key", { method: "PUT", token: adminToken, json: { apiKey: "sk-moli-company-secret-123456" } });
  expect(r.status).toBe(200);
  r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "moli_alice", password: "alice123", nickname: "小艾" } });
  expect(r.status).toBe(200); alice = r.data.user;
  r = await api.request("/api/auth/login", { method: "POST", json: { username: "moli_alice", password: "alice123", deviceName: "alice-moli-pc" } });
  expect(r.status).toBe(200); aliceToken = r.data.token;
});

afterAll(async () => {
  try { await hostWs?.close(); } catch {}
  if (app) await app.stop();
  if (dataDir) rmDir(dataDir);
});

describe("LANLink v1.10 Moli browser feature", () => {
  test("only the server can install Moli, and users only see installed marketplace entries", async () => {
    let r = await api.request("/api/plugins/marketplace", { token: aliceToken });
    expect(r.status).toBe(200); expect(r.data.plugins).toEqual([]);
    r = await api.request("/api/admin/plugins/install", { method: "POST", token: aliceToken, json: { key: MOLI_PLUGIN_ID } });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/plugins/install", { method: "POST", token: adminToken, json: { key: MOLI_PLUGIN_ID } });
    expect(r.status).toBe(200);
    const rec = r.data.plugins.find((p) => p.id === MOLI_PLUGIN_ID);
    expect(rec && rec.installed).toBe(true); expect(rec.kind).toBe("dsh"); expect(rec.source).toBe("builtin");
    expect(rec.version).toBe(MOLI_VERSION); expect(rec.name).toBe(MOLI_PLUGIN_NAME);
    const installedDir = path.join(dataDir, "plugins", "installed", MOLI_PLUGIN_ID);
    expect(fs.readFileSync(path.join(installedDir, "index.mjs"), "utf8")).toBe(MOLI_PLUGIN_SOURCE);
    const patch = JSON.parse(fs.readFileSync(path.join(dataDir, "plugins", "runtime", MOLI_PLUGIN_ID + ".json"), "utf8"));
    expect(patch[0].insert[0].id).toBe("lanlink-plugin-ll-moli");
    expect(path.isAbsolute(patch[0].insert[0].name)).toBe(true);
    expect(patch[0].insert[0].name.endsWith(path.join("installed", MOLI_PLUGIN_ID, "index.mjs"))).toBe(true);
    r = await api.request("/api/plugins/marketplace", { token: aliceToken });
    expect(r.status).toBe(200);
    expect(r.data.plugins.map((p) => p.id)).toEqual([MOLI_PLUGIN_ID]);
    expect(r.data.plugins[0].installedForMe).toBe(false);
    r = await api.request("/api/plugins/not-there/install", { method: "POST", token: aliceToken });
    expect(r.status).toBe(404); expect(r.data.error.code).toBe("PLUGIN_NOT_AVAILABLE");
    const before = app.pluginService.runContextForUser(alice.id);
    expect(before.hostFeatures).toEqual([]); expect(before.skillPrompt).not.toContain("Moli 智能浏览器");
  });

  test("an employee host only receives Moli after the requester enables the shown plugin", async () => {
    let r = await api.request("/api/ai/hosts", { method: "POST", token: aliceToken, json: { name: "研究电脑", platform: "win32", version: "1.10.0" } });
    expect(r.status).toBe(200); host = r.data.host; const hostToken = r.data.token;
    hostWs = await connectHost(hostToken);
    await hostWs.next("host:welcome");
    r = await api.request("/api/admin/ai/hosts/" + host.id + "/employee", { method: "POST", token: adminToken, json: { name: "研究员工·小艾", persona: "你是研究员工小艾，遇到不了解的事先用 Moli 查资料再回答。", skills: "检索资料时先搜索，再阅读原文并附上来源链接，不确定的内容要标注。" } });
    expect(r.status).toBe(200); agent = r.data.agent; expect(agent.userId).toBeTruthy();
    r = await api.request("/api/conversations/direct", { method: "POST", token: aliceToken, json: { userId: agent.userId } });
    expect(r.status).toBe(200); conversationId = r.data.conversation.id;
    r = await api.request("/api/conversations/" + conversationId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "请解释什么是 WebAssembly，并附上资料来源" } });
    expect(r.status).toBe(200);
    let run = await hostWs.next("host:run", 8000);
    expect(run.job.hostFeatures).toEqual([]);
    expect(run.job.skillPrompt).toContain("检索资料时先搜索");
    expect(run.job.skillPrompt).not.toContain("Moli 智能浏览器");
    expect(run.job.pluginPatchPaths).toEqual([]); expect(run.job.moliBinaryPath).toBeUndefined();
    hostWs.send({ type: "host:result", runId: run.runId, ok: true, result: { finalResponse: "我还没有启用 Moli。", dshSessionId: "moli-test-session-1", finishReason: "completed" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(run.runId)?.status === "done", 5000, "first run done");
    r = await api.request("/api/plugins/" + MOLI_PLUGIN_ID + "/install", { method: "POST", token: aliceToken });
    expect(r.status).toBe(200);
    expect(r.data.plugins.find((p) => p.id === MOLI_PLUGIN_ID)?.installedForMe).toBe(true);
    const ctx = app.pluginService.runContextForUser(alice.id);
    expect(ctx.hostFeatures).toContain("moli");
    expect(ctx.skillPrompt).toContain("Moli 智能浏览器");
    expect(ctx.skillPrompt).toContain(MOLI_SKILL_PROMPT);
    expect(ctx.patchPaths.some((p) => p.endsWith(MOLI_PLUGIN_ID + ".json"))).toBe(true);
    r = await api.request("/api/conversations/" + conversationId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "请用 Moli 查一下 WebAssembly 的官方介绍" } });
    expect(r.status).toBe(200);
    run = await hostWs.next("host:run", 8000);
    expect(run.job.hostFeatures).toEqual(["moli"]);
    expect(run.job.pluginPatchPaths).toEqual([]);
    expect(run.job.pluginModuleDirs).toEqual([]);
    expect(run.job.moliBinaryPath).toBeUndefined();
    expect(run.job.skillPrompt).toContain("Moli 智能浏览器");
    expect(run.job.skillPrompt).toContain("检索资料时先搜索");
    hostWs.send({ type: "host:result", runId: run.runId, ok: true, result: { finalResponse: "已用 Moli 查阅。", dshSessionId: "moli-test-session-1", finishReason: "completed" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(run.runId)?.status === "done", 5000, "second run done");
    r = await api.request("/api/plugins/" + MOLI_PLUGIN_ID + "/install", { method: "DELETE", token: aliceToken });
    expect(r.status).toBe(200);
    expect(r.data.plugins[0].installedForMe).toBe(false);
    expect(app.pluginService.runContextForUser(alice.id).hostFeatures).toEqual([]);
  });

  test("a desktop host materializes a verified Moli runtime and absolute plugin patch locally", async () => {
    const temp = makeTempDir("lanlink-moli-host-");
    try {
      const captured = [];
      const mgr = new AiHostManager({
        filePath: path.join(temp, "ai-hosts.json"),
        dataDir: path.join(temp, "data"),
        moliGzipPath: hasAsset ? assetPath : path.join(temp, "missing-moli.gz"),
        runJob: async (job) => { captured.push(job); return { finalResponse: "ok", dshSessionId: "fake-session" }; },
      });
      const baseJob = { userId: alice.id, conversationId: 9001, prompt: "test", pluginPatchPaths: [], pluginModuleDirs: [], runtime: {} };
      await mgr.executeJob({ id: "h1", serverUrl: "http://127.0.0.1:1", token: "t" }, { ...baseJob, hostFeatures: [] });
      expect(captured[0].moliBinaryPath).toBeUndefined();
      expect(captured[0].pluginPatchPaths).toEqual([]);
      if (hasAsset) {
        await mgr.executeJob({ id: "h1", serverUrl: "http://127.0.0.1:1", token: "t" }, { ...baseJob, hostFeatures: ["moli"] });
        const job = captured[1];
        expect(job.moliBinaryPath.endsWith("moli" + (process.platform === "win32" ? ".exe" : ""))).toBe(true);
        expect(fs.existsSync(job.moliBinaryPath)).toBe(true);
        expect(job.pluginPatchPaths.length).toBe(1);
        expect(job.pluginModuleDirs.length).toBe(1);
        const patch = JSON.parse(fs.readFileSync(job.pluginPatchPaths[0], "utf8"));
        expect(patch[0].insert[0].id).toBe("lanlink-plugin-ll-moli");
        expect(path.isAbsolute(patch[0].insert[0].name)).toBe(true);
        const installedSource = fs.readFileSync(patch[0].insert[0].name, "utf8");
        expect(installedSource).toBe(MOLI_PLUGIN_SOURCE);
        expect(installedSource).toContain("moli_fetch"); expect(installedSource).toContain("moli_search");
        expect(installedSource).toContain("--block-private-networks");
        expect(installedSource).toContain("import { defineTool } from '@deepseek-ai/dsh-tools'");
        await mgr.executeJob({ id: "h1", serverUrl: "http://127.0.0.1:1", token: "t" }, { ...baseJob, hostFeatures: ["moli"] });
        expect(captured[2].moliBinaryPath).toBe(job.moliBinaryPath);
        expect(captured[2].pluginPatchPaths[0]).toBe(job.pluginPatchPaths[0]);
      } else {
        let err = null;
        try { await mgr.executeJob({ id: "h1", serverUrl: "http://127.0.0.1:1", token: "t" }, { ...baseJob, hostFeatures: ["moli"] }); } catch (e) { err = e; }
        expect(String(err && err.message)).toContain("Moli");
      }
    } finally { rmDir(temp); }
  });

  test("Moli assets are hash-pinned per target and tampered bundles or unsupported hosts are rejected", () => {
    expect(Object.keys(MOLI_TARGETS).sort()).toEqual(["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-x64"]);
    for (const [key, info] of Object.entries(MOLI_TARGETS)) {
      expect(info.binarySha256).toMatch(/^[a-f0-9]{64}$/);
      expect(info.gzipSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(moliGzipAsset(key)).toBe("moli-" + key + ".gz");
    }
    expect(moliTargetFor("android", "arm64")).toBe("");
    expect(moliTargetFor("win32", "ia32")).toBe("");
    const temp = makeTempDir("lanlink-moli-bad-");
    try {
      let err = null;
      try { materializeMoliFeature({ root: temp, gzipped: Buffer.from("not a moli runtime"), target }); } catch (e) { err = e; }
      expect(String(err && err.message)).toContain("Moli 浏览器压缩包校验失败");
      expect(MOLI_SKILL_PROMPT).toContain("moli_search"); expect(MOLI_SKILL_PROMPT).toContain("moli_fetch");
      expect(MOLI_SKILL_PROMPT).toContain("不可信");
      expect(MOLI_PLUGIN_SOURCE).not.toContain("--insecure-disable-tls-host-verification");
      expect(MOLI_PLUGIN_SOURCE).not.toContain("DEEPSEEK_API_KEY");
    } finally { rmDir(temp); }
  });

  if (process.env.LANLINK_MOLI_LIVE === "1" && hasAsset) {
    test("live Moli binary via the materialized DSH tool plugin fetches HTTP text and rejects file URLs", async () => {
      const temp = makeTempDir("lanlink-moli-live-");
      const runtimeRoot = path.resolve(import.meta.dir, "..", "runtime", "build");
      const oldBin = process.env.LANLINK_MOLI_BIN;
      try {
        const ready = materializeMoliFeature({ root: temp, gzipped: fs.readFileSync(assetPath), target });
        expect(ensurePluginDependencyLink(ready.pluginDir, runtimeRoot)).toBe(true);
        process.env.LANLINK_MOLI_BIN = ready.binaryPath;
        const mod = await import(pathToFileURL(path.join(ready.pluginDir, "index.mjs")).href + "?smoke=" + Date.now());
        expect(mod.name).toBe("lanlink-moli-browser");
        const defs = new Map();
        mod.apply({ tools: { register(def) { defs.set(def.name, def); return () => {}; } } });
        expect([...defs.keys()].sort()).toEqual(["moli_fetch", "moli_search"]);
        const signal = new AbortController().signal;
        const page = await defs.get("moli_fetch").execute({ url: "http://example.com", format: "markdown", wait: "done", timeout_ms: 30000 }, { signal });
        expect(typeof page).toBe("string");
        expect(page.length).toBeGreaterThan(300);
        expect(page).toMatch(/example|示例|文档|domain|域/i);
        let bad = null;
        try { await defs.get("moli_fetch").execute({ url: "file:///C:/Windows/win.ini" }, { signal }); } catch (e) { bad = e; }
        expect(String(bad && bad.message)).toContain("只允许 http/https 网页 URL");
        const searchBad = await defs.get("moli_search").execute({ query: "test", engines: "nope" }, { signal }).catch((e) => e);
        expect(String(searchBad && searchBad.message)).toContain("不支持的搜索引擎");
      } finally {
        if (oldBin === undefined) delete process.env.LANLINK_MOLI_BIN; else process.env.LANLINK_MOLI_BIN = oldBin;
        rmDir(temp);
      }
    }, 60000);
  }
});
