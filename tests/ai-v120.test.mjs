import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { makeTempDir, rmDir, apiClient } from "./helpers.mjs";
import { createLanLinkServer } from "../server/src/app.mjs";
import { openDatabase, closeDatabase } from "../server/src/db.mjs";
import { makeDshPatch } from "../shared/dsh-proc.mjs";
import { appendRuntimeArchive, inspectBundledRuntime, hashFileSync } from "../shared/dsh-bundle.mjs";

let app, api, base, dataDir, adminToken, agent, convId, hostWs;
const companyKey = "sk-company-v120-secret-12345678";

function connectHost(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, "ws") + "/api/ai/hosts/ws?token=" + encodeURIComponent(token));
    const inbox = []; const waiters = []; let opened = false;
    ws.addEventListener("message", (ev) => {
      let msg; try { msg = JSON.parse(String(ev.data)); } catch { return; }
      const i = waiters.findIndex((w) => w.pred(msg));
      if (i >= 0) { const w = waiters.splice(i, 1)[0]; clearTimeout(w.timer); w.resolve(msg); } else inbox.push(msg);
    });
    const client = {
      inbox,
      next(pred, timeout = 5000) {
        const fn = typeof pred === "string" ? (m) => m.type === pred : pred;
        const i = inbox.findIndex(fn);
        if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
        return new Promise((res, rej) => { const w = { pred: fn, resolve: res }; w.timer = setTimeout(() => { const j = waiters.indexOf(w); if (j >= 0) waiters.splice(j, 1); rej(new Error("Timed out waiting for host message")); }, timeout); waiters.push(w); });
      },
      send(obj) { ws.send(JSON.stringify(obj)); },
      close() { return new Promise((res) => { if (ws.readyState === WebSocket.CLOSED) return res(); ws.addEventListener("close", () => res(), { once: true }); try { ws.close(); } catch { res(); } }); },
    };
    ws.addEventListener("open", () => { opened = true; resolve(client); });
    ws.addEventListener("error", () => { if (!opened) reject(new Error("host websocket failed")); });
    setTimeout(() => { if (!opened) reject(new Error("host websocket timeout")); }, 4000);
  });
}

async function waitFor(fn, timeout = 5000, label = "condition") {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error("Timed out waiting for " + label);
}

beforeAll(async () => {
  dataDir = makeTempDir("lanlink-ai-v120-");
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false });
  base = "http://127.0.0.1:" + app.port; api = apiClient(base);
  let r = await api.request("/api/auth/login", { method: "POST", json: { username: "admin", password: "Admin#123", deviceName: "ai-v120-admin" } });
  expect(r.status).toBe(200); adminToken = r.data.token;
  r = await api.request("/api/admin/ai/company-key", { method: "PUT", token: adminToken, json: { apiKey: companyKey } });
  expect(r.status).toBe(200);
});

afterAll(async () => { try { await hostWs?.close(); } catch {} if (app) await app.stop(); if (dataDir) rmDir(dataDir); });

describe("LANLink v1.2 embedded DSH capabilities", () => {
  test("ships reasoning effort defaults, capability flags and old-settings migration", async () => {
    let r = await api.request("/api/admin/ai", { token: adminToken });
    expect(r.status).toBe(200);
    expect(r.data.settings.dshCommand).toBe("");
    expect(r.data.settings.model).toBe("deepseek-flash");
    expect(r.data.settings.reasoningEffort).toBe("high");
    r = await api.request("/api/ai/status", { token: adminToken });
    expect(r.status).toBe(200);
    expect(r.data.reasoningEffort).toBe("high");
    expect(r.data.serverHost.online).toBe(true);
    expect(r.data.capabilities).toEqual({ images: true, webSearch: true, deepThinking: true, bundledRuntime: true });
    r = await api.request("/api/admin/ai/settings", { method: "PUT", token: adminToken, json: { reasoningEffort: "ultimate" } });
    expect(r.status).toBe(400); expect(r.data.error.code).toBe("BAD_REASONING_EFFORT");
    r = await api.request("/api/admin/ai/settings", { method: "PUT", token: adminToken, json: { reasoningEffort: "max", dshCommand: "" } });
    expect(r.status).toBe(200); expect(r.data.settings.reasoningEffort).toBe("max"); expect(r.data.settings.dshCommand).toBe("");
    r = await api.request("/api/ai/status", { token: adminToken });
    expect(r.data.reasoningEffort).toBe("max");
    expect(r.data.serverHost.online).toBe(true);
    expect(r.data.capabilities.bundledRuntime).toBe(true);
    // A non-empty custom command is still an advanced override, but the bundled server host stays eligible.
    r = await api.request("/api/admin/ai/settings", { method: "PUT", token: adminToken, json: { dshCommand: "custom-dsh-path" } });
    expect(r.status).toBe(200); expect(r.data.settings.bundledRuntime).toBeUndefined();
    r = await api.request("/api/ai/status", { token: adminToken });
    expect(r.data.capabilities.bundledRuntime).toBe(false); expect(r.data.serverHost.online).toBe(true);
    r = await api.request("/api/admin/ai/settings", { method: "PUT", token: adminToken, json: { dshCommand: "" } });
    expect(r.status).toBe(200);

    // v1.1 databases had an implicit ai_dsh_command=dsh default. The one-time migration switches it to the bundled runtime.
    const legacyDir = makeTempDir("lanlink-ai-legacy-");
    try {
      let opened = openDatabase(legacyDir, { adminPassword: "Legacy#123" });
      opened.db.query("UPDATE settings SET value = ? WHERE key = ?").run("dsh", "ai_dsh_command");
      opened.db.query("DELETE FROM settings WHERE key = ?").run("ai_runtime_version");
      opened.db.query("UPDATE settings SET value = ? WHERE key = ?").run("deepseek-v4-flash", "ai_model");
      opened.db.query("DELETE FROM settings WHERE key = ?").run("ai_model_version");
      closeDatabase(opened.db);
      opened = openDatabase(legacyDir, { adminPassword: "Legacy#123" });
      expect(opened.db.query("SELECT value FROM settings WHERE key = ?").get("ai_dsh_command").value).toBe("");
      expect(opened.db.query("SELECT value FROM settings WHERE key = ?").get("ai_model").value).toBe("deepseek-flash");
      expect(opened.db.query("SELECT value FROM settings WHERE key = ?").get("ai_reasoning_effort").value).toBe("high");
      closeDatabase(opened.db);
    } finally { rmDir(legacyDir); }
  });

  test("DSH patch enables web search/fetch with vision and keeps shell/file tools disabled", () => {
    const patch = makeDshPatch("C:/example-workspace");
    const byId = Object.fromEntries(patch.filter((x) => x.id).map((x) => [x.id, x]));
    for (const id of ["session-log-deepseek", "plugin-package-inventory-deepseek", "tool-fs", "terminal-bash", "terminal-pwsh", "persistent-bash", "persistent-pwsh"]) expect(byId[id]?.disabled).toBe(true);
    const insert = patch.find((x) => Array.isArray(x.insert))?.insert || [];
    const names = insert.map((x) => x.name);
    for (const name of ["@deepseek-ai/dsh-web", "@deepseek-ai/dsh-web-search-deepseek", "@deepseek-ai/dsh-web-deepseek-api", "@deepseek-ai/dsh-web-fetch-http", "@deepseek-ai/dsh-tool-web"]) expect(names).toContain(name);
    expect(insert.find((x) => x.id === "web-search-deepseek").config.apiKeyEnv).toBe("DEEPSEEK_API_KEY");
    expect(insert.find((x) => x.id === "tool-web").config).toMatchObject({ fetch: true, searchTimeoutMs: 60000 });
    expect(byId["sandbox-policy"].config.workspaceRoot).toBe("C:/example-workspace");
  });

  test("appended runtime footer round-trips length and SHA-256", () => {
    const dir = makeTempDir("lanlink-bundle-footer-");
    try {
      const exe = path.join(dir, "fake-lanlink-server.exe"); const archive = path.join(dir, "src", "dsh-runtime.tar.gz");
      fs.mkdirSync(path.dirname(archive), { recursive: true });
      fs.writeFileSync(exe, Buffer.from("MZ fake executable bytes"));
      const payload = Buffer.from("fake gzip archive payload for footer test"); fs.writeFileSync(archive, payload);
      const sha = hashFileSync(archive);
      const packed = appendRuntimeArchive(exe, archive);
      expect(packed.sha256).toBe(sha); expect(packed.length).toBe(payload.length);
      const found = inspectBundledRuntime({ executablePath: exe, resourcesPath: "" });
      expect(found.kind).toBe("appended"); expect(found.length).toBe(payload.length); expect(found.sha256).toBe(sha);
      expect(fs.statSync(exe).size).toBe("MZ fake executable bytes".length + payload.length + 48);
    } finally { rmDir(dir); }
  });

  test("image messages are forwarded to the device DSH job with base64 and reasoning effort", async () => {
    let r = await api.request("/api/admin/ai/agents", { method: "POST", token: adminToken, json: { name: "视觉助手", persona: "你是视觉分析助手，请准确描述图片。", description: "理解用户发来的图片" } });
    expect(r.status).toBe(200); agent = r.data.agent;
    r = await api.request("/api/ai/hosts", { method: "POST", token: adminToken, json: { name: "v1.2 测试工位", platform: "win32", version: "1.2.0" } });
    expect(r.status).toBe(200); const hostId = r.data.host.id; hostWs = await connectHost(r.data.token); await hostWs.next("host:welcome");
    r = await api.request("/api/ai/me/preferences", { method: "PUT", token: adminToken, json: { hostId, prefer: "company" } });
    expect(r.status).toBe(200); expect(r.data.selectedHostId).toBe(hostId);
    r = await api.request("/api/conversations/direct", { method: "POST", token: adminToken, json: { userId: agent.userId } });
    expect(r.status).toBe(200); convId = r.data.conversation.id;
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nH0AAAAASUVORK5CYII=", "base64");
    r = await api.request("/api/files", { method: "POST", token: adminToken, headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent("参考图.png"), "X-File-Mime": "image/png" }, body: png });
    expect(r.status).toBe(200); const file = r.data;
    r = await api.request("/api/conversations/" + convId + "/messages", { method: "POST", token: adminToken, json: { type: "image", fileId: file.id, content: "请详细描述这张图片" } });
    expect(r.status).toBe(200); expect(r.data.message.type).toBe("image");
    const jobMsg = await hostWs.next("host:run", 7000); const job = jobMsg.job;
    expect(job.prompt).toBe("请详细描述这张图片");
    expect(job.reasoningEffort).toBe("max");
    expect(job.images.length).toBe(1);
    expect(job.images[0]).toMatchObject({ type: "image", mimeType: "image/png", name: "参考图.png", data: png.toString("base64") });
    expect(job.runtime).toEqual({ command: "", entry: "", profile: "sdk-minimal" });
    expect(job.apiKey).toBe(companyKey); expect(job.apiKeySource).toBe("company");
    hostWs.send({ type: "host:result", runId: jobMsg.runId, ok: true, result: { finalResponse: "图片里是一张用于测试的像素图。", finishReason: "completed", dshSessionId: "dsh-v120-image" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(jobMsg.runId)?.status === "done", 5000, "image AI reply done");
    r = await api.request("/api/conversations/" + convId, { token: adminToken });
    expect(r.status).toBe(200); expect(r.data.aiRun.status).toBe("done");
    r = await api.request("/api/conversations/" + convId + "/messages?limit=3", { token: adminToken });
    expect(r.data.messages[r.data.messages.length - 1].content).toContain("像素图");

    // A subsequent plain-text turn resumes the session and does not resend the old image.
    r = await api.request("/api/conversations/" + convId + "/messages", { method: "POST", token: adminToken, json: { type: "text", content: "谢谢，再写一句图片说明。" } });
    expect(r.status).toBe(200);
    const next = await hostWs.next("host:run", 7000);
    expect(next.job.prompt).toBe("谢谢，再写一句图片说明。");
    expect(next.job.images).toEqual([]); expect(next.job.reasoningEffort).toBe("max");
    expect(next.job.resume).toBe(true); expect(next.job.dshSessionId).toBe("dsh-v120-image");
    hostWs.send({ type: "host:result", runId: next.runId, ok: true, result: { finalResponse: "测试像素图。", finishReason: "completed", dshSessionId: "dsh-v120-image" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(next.runId)?.status === "done", 5000, "text AI reply done");
  }, 20000);
});
