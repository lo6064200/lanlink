import { describe, test, expect } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AiHostManager } from "../shared/ai-host.mjs";

class FakeWebSocket {
  static instances = [];
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; FakeWebSocket.instances.push(this); setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send(text) { this.sent.push(JSON.parse(text)); }
  close(code = 1000) { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code }); }
  server(msg) { this.onmessage?.({ data: JSON.stringify(msg) }); }
}

function tempRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), "lanlink-ai-host-")); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function waitFor(fn, timeout = 3000, label = "condition") {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(10); }
  throw new Error("Timed out waiting for " + label);
}

describe("LANLink device AI host manager", () => {
  test("persists a host token privately, connects, serializes work and overrides runtime paths", async () => {
    FakeWebSocket.instances = [];
    const dir = tempRoot(); const file = path.join(dir, "ai-hosts.json");
    const calls = []; let releaseFirst;
    const runJob = async (job) => {
      calls.push(job);
      if (calls.length === 1) await new Promise((r) => { releaseFirst = r; });
      return { finalResponse: "reply " + calls.length, finishReason: "completed", dshSessionId: "dsh-session-1" };
    };
    const manager = new AiHostManager({ filePath: file, dataDir: path.join(dir, "host"), runJob, WebSocketImpl: FakeWebSocket, now: () => 777 });
    try {
      const list = manager.add({ id: "host-a", serverUrl: "192.168.10.8:3210/ignored?x=1", token: "host-secret-token", name: "Alice 的工作电脑", dshCommand: "node", dshEntry: "C:/dsh/bin.js" });
      expect(list.length).toBe(1);
      expect(list[0]).toMatchObject({ id: "host-a", name: "Alice 的工作电脑", serverUrl: "http://192.168.10.8:3210", hasToken: true, enabled: true, connecting: true });
      expect(JSON.stringify(list)).not.toContain("host-secret-token");
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      expect(saved.version).toBe(1); expect(saved.hosts[0].token).toBe("host-secret-token");
      const ws = await waitFor(() => FakeWebSocket.instances[0], 1000, "socket");
      expect(ws.url).toBe("ws://192.168.10.8:3210/api/ai/hosts/ws?token=host-secret-token");
      await waitFor(() => manager.list()[0].online === true, 1000, "online");
      expect(ws.sent.some((m) => m.type === "host:ping")).toBe(false);
      ws.server({ type: "host:welcome", hostId: "host-a" });
      const job = { userId: 5, conversationId: 11, prompt: "写一句开场白", persona: "文案专家", apiKey: "sk-live-should-not-persist-1234", history: [], resume: false, dshSessionId: "", newSessionId: "new-1", runtime: { command: "dsh", entry: "", profile: "sdk-minimal" }, provider: "deepseek-official", model: "deepseek-v4-flash", timeoutMs: 60000 };
      ws.server({ type: "host:run", runId: 1, job });
      await waitFor(() => calls.length === 1, 1000, "first job");
      ws.server({ type: "host:run", runId: 2, job: { ...job, prompt: "第二个任务" } });
      await sleep(20);
      expect(calls.length).toBe(1);
      expect(ws.sent.filter((m) => m.type === "host:result").length).toBe(0);
      expect(manager.list()[0].busy).toBe(true);
      expect(calls[0].workspace).toBe(path.join(dir, "host", "workspaces", "5", "11"));
      expect(calls[0].dshHome).toBe(path.join(dir, "host", "homes", "5"));
      expect(calls[0].runtime).toEqual({ command: "node", entry: "C:/dsh/bin.js", profile: "sdk-minimal" });
      expect(calls[0].prompt).toBe("写一句开场白"); expect(calls[0].apiKey).toBe("sk-live-should-not-persist-1234");
      expect(fs.existsSync(calls[0].workspace)).toBe(true); expect(fs.existsSync(calls[0].dshHome)).toBe(true);
      expect(fs.readFileSync(file, "utf8")).not.toContain("sk-live-should-not-persist-1234");
      releaseFirst();
      await waitFor(() => ws.sent.filter((m) => m.type === "host:result").length === 2, 2000, "two results");
      const results = ws.sent.filter((m) => m.type === "host:result");
      expect(results[0]).toEqual({ type: "host:result", runId: 1, ok: true, result: { finalResponse: "reply 1", finishReason: "completed", dshSessionId: "dsh-session-1" } });
      expect(results[1].runId).toBe(2); expect(calls[1].prompt).toBe("第二个任务");
      expect(manager.list()[0]).toMatchObject({ busy: false, lastJobAt: 777, lastJobOkAt: 777, lastError: "" });
      manager.setRuntime("host-a", { dshCommand: "", dshEntry: "" });
      expect(JSON.parse(fs.readFileSync(file, "utf8")).hosts[0]).toMatchObject({ dshCommand: "", dshEntry: "" });
    } finally { manager.stopAll(); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test("redacts a failing job, pauses on logout, resumes, and removes a revoked host", async () => {
    FakeWebSocket.instances = [];
    const dir = tempRoot(); const file = path.join(dir, "ai-hosts.json");
    let fail = false;
    const manager = new AiHostManager({ filePath: file, dataDir: path.join(dir, "host"), WebSocketImpl: FakeWebSocket, runJob: async () => {
      if (fail) throw new Error("request failed: bad sk-verysecret12345 key and my-personal-api-key");
      return { finalResponse: "ok", dshSessionId: "s" };
    } });
    try {
      manager.add({ id: "host-b", serverUrl: "https://chat.example.test", token: "tok-b", name: "Notebook", enabled: true });
      const first = await waitFor(() => FakeWebSocket.instances[0], 1000, "first socket");
      await waitFor(() => manager.list()[0].online, 1000, "first online");
      fail = true;
      first.server({ type: "host:run", runId: 5, job: { userId: 2, conversationId: 8, apiKey: "my-personal-api-key", prompt: "x" } });
      const result = await waitFor(() => first.sent.find((m) => m.type === "host:result"), 1000, "failed result");
      expect(result.ok).toBe(false); expect(result.runId).toBe(5);
      expect(result.error.message).not.toContain("my-personal-api-key");
      expect(result.error.message).not.toContain("sk-verysecret12345");
      expect(result.error.message).toContain("***");
      expect(manager.list()[0].lastError).not.toContain("my-personal-api-key");
      expect(manager.list()[0]).toMatchObject({ busy: false, online: true });
      first.close(4002);
      expect(manager.list()[0]).toMatchObject({ online: false, paused: true });
      expect(manager.list()[0].lastError).toContain("登录状态已退出");
      expect(FakeWebSocket.instances.length).toBe(1);
      const n = manager.resume(); expect(n).toBe(1);
      const second = await waitFor(() => FakeWebSocket.instances[1], 1000, "resumed socket");
      await waitFor(() => manager.list()[0].online, 1000, "resumed online");
      expect(manager.list()[0].paused).toBe(false);
      fail = false;
      second.server({ type: "host:ping" });
      second.server({ type: "host:run", runId: 6, job: { userId: 2, conversationId: 8, apiKey: "key-two", prompt: "y" } });
      await waitFor(() => second.sent.some((m) => m.type === "host:result" && m.runId === 6), 1000, "second result");
      expect(manager.list()[0].lastError).toBe("");
      manager.remove("host-b");
      expect(manager.list()).toEqual([]);
      expect(second.readyState).toBe(3);
      expect(JSON.parse(fs.readFileSync(file, "utf8")).hosts).toEqual([]);
      const reloaded = new AiHostManager({ filePath: file, dataDir: path.join(dir, "host"), runJob: async () => ({}), WebSocketImpl: FakeWebSocket });
      expect(reloaded.list()).toEqual([]); reloaded.stopAll();
    } finally { manager.stopAll(); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test("loads persisted hosts and rejects malformed credentials or server URLs", () => {
    const dir = tempRoot(); const file = path.join(dir, "ai-hosts.json");
    try {
      const manager = new AiHostManager({ filePath: file, dataDir: path.join(dir, "host"), WebSocketImpl: null, runJob: async () => ({}) });
      expect(() => manager.add({ serverUrl: "ftp://example.test", token: "x" })).toThrow("http/https");
      expect(() => manager.add({ serverUrl: "http://user:pass@example.test", token: "x" })).toThrow("用户信息");
      expect(() => manager.add({ serverUrl: "http://example.test", token: "  " })).toThrow("凭据");
      manager.add({ id: "h1", serverUrl: "http://10.0.0.2:3210", token: "tok-1", name: "Old", enabled: false, dshCommand: "dsh" });
      expect(manager.list()[0]).toMatchObject({ id: "h1", name: "Old", enabled: false, dshCommand: "dsh", online: false });
      manager.stopAll();
      const again = new AiHostManager({ filePath: file, dataDir: path.join(dir, "host2"), WebSocketImpl: null, runJob: async () => ({}) });
      expect(again.list()).toHaveLength(1); expect(again.list()[0]).toMatchObject({ id: "h1", serverUrl: "http://10.0.0.2:3210", hasToken: true, enabled: false });
      expect(() => again.setEnabled("missing", true)).toThrow("未找到");
      const updated = again.setEnabled("h1", true); expect(updated[0].enabled).toBe(true);
      expect(updated[0].lastError).toContain("WebSocket");
      again.stopAll();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
