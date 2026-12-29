import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { makeTempDir, rmDir, apiClient, connectWs } from "./helpers.mjs";
import { createLanLinkServer } from "../server/src/app.mjs";
import { DshUpgradeService } from "../server/src/dsh-upgrade.mjs";
import { BUNDLED_DSH_VERSION } from "../shared/dsh-bundle.mjs";
import { nodeExecutableName } from "../shared/platform.mjs";

let app, api, base, dataDir;
let adminToken, aliceToken, bobToken, alice, bob;
let hostA, hostB, tokenA, tokenB, agentA, agentB;
let hAws, hBws, aliceWs, adminWs;
let posChair, posGM, posDirector, posStaff;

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
  dataDir = makeTempDir("lanlink-v18-");
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false });
  base = "http://127.0.0.1:" + app.port;
  api = apiClient(base);
  let r = await api.request("/api/auth/login", { method: "POST", json: { username: "admin", password: "Admin#123", deviceName: "admin-v18-test" } });
  expect(r.status).toBe(200); adminToken = r.data.token;
  r = await api.request("/api/admin/ai/company-key", { method: "PUT", token: adminToken, json: { apiKey: "sk-v18-company-secret-123456" } });
  expect(r.status).toBe(200);
  r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "alice", password: "alice123", nickname: "小艾", title: "总经理" } });
  expect(r.status).toBe(200); alice = r.data.user;
  r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "bob", password: "bob123", nickname: "小博", title: "员工" } });
  expect(r.status).toBe(200); bob = r.data.user;
  r = await api.request("/api/auth/login", { method: "POST", json: { username: "alice", password: "alice123", deviceName: "alice-v18-pc" } });
  expect(r.status).toBe(200); aliceToken = r.data.token;
  r = await api.request("/api/auth/login", { method: "POST", json: { username: "bob", password: "bob123", deviceName: "bob-v18-pc" } });
  expect(r.status).toBe(200); bobToken = r.data.token;
  for (const [name, rank, canManage] of [["董事长", 100, true], ["总经理", 80, true], ["部长", 60, true], ["员工", 10, false]]) {
    r = await api.request("/api/admin/positions", { method: "POST", token: adminToken, json: { name, rank, canManage } });
    expect(r.status).toBe(200);
    if (name === "董事长") posChair = r.data.position; else if (name === "总经理") posGM = r.data.position; else if (name === "部长") posDirector = r.data.position; else posStaff = r.data.position;
  }
  r = await api.request("/api/admin/users/" + alice.id + "/position", { method: "PUT", token: adminToken, json: { positionId: posGM.id } });
  expect(r.status).toBe(200); expect(r.data.user.positionName).toBe("总经理");
  r = await api.request("/api/admin/users/" + bob.id + "/position", { method: "PUT", token: adminToken, json: { positionId: posStaff.id } });
  expect(r.status).toBe(200); expect(r.data.user.positionName).toBe("员工");
  r = await api.request("/api/ai/hosts", { method: "POST", token: aliceToken, json: { name: "小艾的销售电脑", platform: "win32", version: "1.8.0" } });
  expect(r.status).toBe(200); hostA = r.data.host; tokenA = r.data.token;
  hAws = await connectHost(tokenA); await hAws.next("host:welcome");
  r = await api.request("/api/ai/hosts", { method: "POST", token: bobToken, json: { name: "小博的交付电脑", platform: "win32", version: "1.8.0" } });
  expect(r.status).toBe(200); hostB = r.data.host; tokenB = r.data.token;
  hBws = await connectHost(tokenB); await hBws.next("host:welcome");
  // Pretend both owners had previously turned off remote assistance/control; binding a host as an employee must default both back on.
  const ts = Date.now();
  app.db.query("INSERT INTO remote_devices (device_id,user_id,name,platform,app_version,capable,allow_assist,allow_control,created_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run("u" + alice.id + "_alicepc001", alice.id, "Alice PC", "win32", "1.8.0", 1, 0, 0, ts, ts);
  app.db.query("INSERT INTO remote_devices (device_id,user_id,name,platform,app_version,capable,allow_assist,allow_control,created_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run("u" + bob.id + "_bobpc0001", bob.id, "Bob PC", "win32", "1.8.0", 1, 0, 0, ts, ts);
  r = await api.request("/api/admin/ai/hosts/" + hostA.id + "/employee", { method: "POST", token: adminToken, json: { name: "部长·小艾", persona: "你是销售部长小艾，负责管理销售与交付协作。", skills: "先核对需求，再分派给下级并验收。", description: "销售部长" } });
  expect(r.status).toBe(200); agentA = r.data.agent;
  r = await api.request("/api/admin/ai/hosts/" + hostB.id + "/employee", { method: "POST", token: adminToken, json: { name: "员工·小博", persona: "你是交付员工小博，负责确认排期并反馈。", skills: "收到任务后确认排期并给出结论。", description: "交付员工" } });
  expect(r.status).toBe(200); agentB = r.data.agent;
  const devA = app.db.query("SELECT allow_assist, allow_control FROM remote_devices WHERE device_id = ?").get("u" + alice.id + "_alicepc001");
  expect(devA.allow_assist).toBe(1); expect(devA.allow_control).toBe(1);
  r = await api.request("/api/admin/users/" + agentA.userId + "/position", { method: "PUT", token: adminToken, json: { positionId: posDirector.id } });
  expect(r.status).toBe(200);
  r = await api.request("/api/admin/users/" + agentB.userId + "/position", { method: "PUT", token: adminToken, json: { positionId: posStaff.id } });
  expect(r.status).toBe(200);
  aliceWs = await connectWs(base, aliceToken);
  adminWs = await connectWs(base, adminToken);
});

afterAll(async () => {
  try { await aliceWs?.close(); } catch {}
  try { await adminWs?.close(); } catch {}
  try { await hAws?.close(); } catch {}
  try { await hBws?.close(); } catch {}
  try { await app?.stop(); } catch {}
  if (dataDir) rmDir(dataDir);
});

describe("LANLink v1.8 positions and hierarchy", () => {
  test("admin defines custom positions/ranks; higher ranks manage lower agent employees only", async () => {
    let r = await api.request("/api/org/positions", { token: aliceToken });
    expect(r.status).toBe(200);
    expect(r.data.positions.map((p) => p.name)).toEqual(expect.arrayContaining(["董事长", "总经理", "部长", "员工"]));
    expect(r.data.positions.find((p) => p.id === posDirector.id).rank).toBe(60);
    r = await api.request("/api/admin/positions", { method: "POST", token: aliceToken, json: { name: "越权职位", rank: 99 } });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/positions", { method: "POST", token: adminToken, json: { name: "实习生", rank: 5, canManage: false } });
    expect(r.status).toBe(200); const temp = r.data.position;
    r = await api.request("/api/admin/positions/" + temp.id, { method: "PUT", token: adminToken, json: { name: "实习助理", rank: 6, canManage: false } });
    expect(r.status).toBe(200); expect(r.data.position.name).toBe("实习助理"); expect(r.data.position.rank).toBe(6);
    r = await api.request("/api/admin/positions/" + temp.id, { method: "DELETE", token: adminToken });
    expect(r.status).toBe(200); expect(r.data.ok).toBe(true);
    r = await api.request("/api/org/agents", { token: aliceToken });
    expect(r.status).toBe(200);
    const forAlice = new Map(r.data.agents.map((a) => [a.id, a]));
    expect(forAlice.get(agentA.id).canManage).toBe(true); expect(forAlice.get(agentA.id).persona).toContain("销售部长小艾");
    expect(forAlice.get(agentB.id).canManage).toBe(true);
    r = await api.request("/api/org/agents", { token: bobToken });
    expect(r.status).toBe(200);
    const forBob = new Map(r.data.agents.map((a) => [a.id, a]));
    expect(forBob.get(agentA.id).canManage).toBe(false); expect(forBob.get(agentA.id).persona).toBeUndefined();
    expect(forBob.get(agentB.id).canManage).toBe(false);
    r = await api.request("/api/org/agents/" + agentB.id, { method: "PUT", token: bobToken, json: { description: "越权修改" } });
    expect(r.status).toBe(403);
    r = await api.request("/api/org/agents/" + agentA.id, { method: "PUT", token: aliceToken, json: { description: "销售与交付部长" } });
    expect(r.status).toBe(200); expect(r.data.agent.description).toBe("销售与交付部长");
    r = await api.request("/api/org/agents/" + agentA.id + "/dispatch", { method: "POST", token: bobToken, json: { message: "越权派工" } });
    expect(r.status).toBe(403);
  });

  test("agent thinking/tool progress is visible to managers and can be dispatched at any time", async () => {
    let r = await api.request("/api/org/agents/" + agentA.id + "/work", { token: bobToken });
    expect(r.status).toBe(403);
    r = await api.request("/api/org/agents/" + agentA.id + "/work", { token: aliceToken });
    expect(r.status).toBe(200); expect(r.data.agent.position.name).toBe("部长");
    r = await api.request("/api/conversations/direct", { method: "POST", token: aliceToken, json: { userId: agentA.userId } });
    expect(r.status).toBe(200); const convId = r.data.conversation.id;
    r = await api.request("/api/conversations/" + convId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "请整理客户报价并说明依据" } });
    expect(r.status).toBe(200);
    const job = await hAws.next("host:run", 5000);
    expect(job.job.agentName).toBe("部长·小艾");
    expect(job.job.skillPrompt).toContain("【组织职位】你是「部长」（职级 60）");
    expect(job.job.skillPrompt).toContain("你拥有向下管理权限"); expect(job.job.skillPrompt).toContain("员工·小博");
    const workKinds = ["thinking", "tool_call", "tool_result"];
    const workItems = [
      { kind: "thinking", content: "先核对客户需求与数量，再准备报价。" },
      { kind: "tool_call", content: "web_search({\"query\":\"客户需求报价规范\"})" },
      { kind: "tool_result", content: "已检索到三条报价规范，需要核对单价和交付周期。" },
    ];
    for (const item of workItems) hAws.send({ type: "host:progress", runId: job.runId, item });
    for (const kind of workKinds) {
      const ev = await aliceWs.next((m) => m.type === "ai:work" && m.event.runId === job.runId && m.event.kind === kind, 5000);
      expect(ev.event.agentId).toBe(agentA.id); expect(ev.event.content.length).toBeGreaterThan(0);
    }
    // Admins are not members of this direct conversation, yet must still see live work.
    const adminEv = await adminWs.next((m) => m.type === "ai:work" && m.event.runId === job.runId && m.event.kind === "thinking", 5000);
    expect(adminEv.event.agentId).toBe(agentA.id);
    r = await api.request("/api/conversations/" + convId + "/work?limit=200", { token: aliceToken });
    expect(r.status).toBe(200);
    expect(r.data.events.filter((e) => e.runId === job.runId).map((e) => e.kind)).toEqual(expect.arrayContaining(["thinking", "tool_call", "tool_result"]));
    expect(r.data.events.some((e) => e.kind === "status" && e.content.includes("开始执行任务"))).toBe(true);
    hAws.send({ type: "host:result", runId: job.runId, ok: true, result: { finalResponse: "报价依据已整理完成。", finishReason: "completed", dshSessionId: "v18-work-direct" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(job.runId)?.status === "done", 5000, "work run done");
    r = await api.request("/api/org/agents/" + agentA.id + "/work", { token: aliceToken });
    expect(r.status).toBe(200); expect(r.data.latestRun.status).toBe("done");
    expect(r.data.events.some((e) => e.runId === job.runId && e.content.includes("先核对客户需求"))).toBe(true);
    r = await api.request("/api/org/agents/" + agentA.id + "/dispatch", { method: "POST", token: aliceToken, json: { message: "请把整理好的报价发给客户，并抄送老板" } });
    expect(r.status).toBe(200); expect(r.data.conversation.id).toBe(convId); expect(r.data.message.content).toContain("请把整理好的报价");
    const job2 = await hAws.next("host:run", 5000);
    expect(job2.job.prompt).toContain("请把整理好的报价发给客户"); expect(job2.runId).not.toBe(job.runId);
    hAws.send({ type: "host:result", runId: job2.runId, ok: true, result: { finalResponse: "已发送并抄送老板。", finishReason: "completed", dshSessionId: "v18-work-direct" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(job2.runId)?.status === "done", 5000, "dispatched run done");
  });

  test("agent supervisors can assign work to lower-ranked agents; upward or peer mentions do not trigger", async () => {
    let r = await api.request("/api/conversations/group", { method: "POST", token: adminToken, json: { name: "v18 管理协作群", memberIds: [alice.id, bob.id, agentA.userId, agentB.userId] } });
    expect(r.status).toBe(200); const groupId = r.data.conversation.id;
    r = await api.request("/api/conversations/" + groupId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "@部长·小艾 请安排员工复核报价并给出结论", mentions: [agentA.userId] } });
    expect(r.status).toBe(200);
    const jobA = await hAws.next("host:run", 5000);
    expect(jobA.job.agentName).toBe("部长·小艾");
    expect(jobA.job.skillPrompt).toContain("你拥有向下管理权限"); expect(jobA.job.skillPrompt).toContain("员工·小博");
    hAws.send({ type: "host:progress", runId: jobA.runId, item: { kind: "thinking", content: "先拆分任务：让员工·小博复核报价。" } });
    const ev = await aliceWs.next((m) => m.type === "ai:work" && m.event.runId === jobA.runId && m.event.kind === "thinking", 5000);
    expect(ev.event.content).toContain("先拆分任务");
    hAws.send({ type: "host:result", runId: jobA.runId, ok: true, result: { finalResponse: "@员工·小博 请复核报价并反馈结论。", finishReason: "completed", dshSessionId: "v18-group-a" } });
    const jobB = await hBws.next("host:run", 5000);
    expect(jobB.job.agentName).toBe("员工·小博");
    expect(jobB.job.skillPrompt).toContain("【组织职位】你是「员工」（职级 10）");
    expect(jobB.job.skillPrompt).toContain("这是非管理岗位");
    expect(jobB.job.skillPrompt).not.toContain("你拥有向下管理权限");
    hBws.send({ type: "host:progress", runId: jobB.runId, item: { kind: "thinking", content: "逐项核对单价、总价和交付周期。" } });
    hBws.send({ type: "host:result", runId: jobB.runId, ok: true, result: { finalResponse: "@部长·小艾 已完成复核，结论无误。", finishReason: "completed", dshSessionId: "v18-group-b" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(jobB.runId)?.status === "done", 5000, "group run B done");
    await expect(hAws.next("host:run", 500)).rejects.toThrow();
    expect(app.db.query("SELECT COUNT(*) AS n FROM ai_runs WHERE conversation_id = ?").get(groupId).n).toBe(2);
    r = await api.request("/api/conversations/" + groupId + "/work?limit=200", { token: aliceToken });
    expect(r.status).toBe(200);
    expect(r.data.events.filter((e) => e.kind === "thinking").map((e) => e.content).join(" ")).toContain("逐项核对单价");
    r = await api.request("/api/conversations/" + groupId + "/messages?limit=10", { token: aliceToken });
    expect(r.data.messages[r.data.messages.length - 1].content).toContain("已完成复核");
    // A supervisor agent's next task carries the subordinate's recorded thinking/tool work,
    // so agent managers can review progress without a human copy/pasting it.
    r = await api.request("/api/conversations/" + groupId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "@部长·小艾 请查看员工·小博 的工作记录并汇报复核结论" } });
    expect(r.status).toBe(200);
    const jobA2 = await hAws.next("host:run", 5000);
    expect(jobA2.job.skillPrompt).toContain("【下级员工最近工作记录】");
    expect(jobA2.job.skillPrompt).toContain("逐项核对单价");
    hAws.send({ type: "host:result", runId: jobA2.runId, ok: true, result: { finalResponse: "已查看员工·小博 的复核记录，结论无误。", finishReason: "completed", dshSessionId: "v18-group-a2" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(jobA2.runId)?.status === "done", 5000, "supervisor review done");
  }, 30000);
});

describe("LANLink v1.8 server-managed DSH upgrade", () => {
  test("admin checks npm metadata, stages a version, activates it, and rolls back", async () => {
    let r = await api.request("/api/admin/dsh-upgrade", { token: aliceToken });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/dsh-upgrade", { token: adminToken });
    expect(r.status).toBe(200); expect(r.data.bundledVersion).toBe(BUNDLED_DSH_VERSION);
    r = await api.request("/api/admin/dsh-upgrade/install", { method: "POST", token: adminToken, json: { version: "not a version" } });
    expect(r.status).toBe(400); expect(r.data.error.code).toBe("BAD_DSH_VERSION");
    const oldEnv = process.env.LANLINK_DSH_RUNTIME_DIR;
    const runtimeDir = path.resolve("runtime/build");
    expect(fs.existsSync(path.join(runtimeDir, nodeExecutableName()))).toBe(true);
    process.env.LANLINK_DSH_RUNTIME_DIR = runtimeDir;
    const events = [];
    const fetchImpl = async (url) => ({ ok: true, status: 200, json: async () => ({ version: "0.4.0-rc.1", dist: { tarball: "https://example.invalid/dsh.tgz", integrity: "" }, engines: { node: ">=26.13.1" } }) });
    const spawnImpl = (cmd, args) => {
      const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
      const prefix = args[args.indexOf("--prefix") + 1];
      setImmediate(() => {
        try {
          const pkg = path.join(prefix, "node_modules", "@deepseek-ai", "dsh");
          fs.mkdirSync(path.join(pkg, "lib"), { recursive: true });
          fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.4.0-rc.1" }));
          fs.writeFileSync(path.join(pkg, "lib", "bin.js"), "// fake dsh entry for upgrade test\n");
          child.stdout.write("fake npm install complete\n"); child.emit("close", 0);
        } catch (err) { child.emit("error", err); }
      });
      return child;
    };
    const svc = new DshUpgradeService({ db: app.db, dataDir: path.join(dataDir, "dsh-upgrade-test"), broadcast: (e) => events.push(e), fetchImpl, spawnImpl, npmCommand: "npm.cmd", env: process.env, registry: "https://registry.example.invalid" });
    try {
      let status = svc.status();
      expect(status.current).toBe(BUNDLED_DSH_VERSION); expect(status.source).toBe("bundled");
      status = await svc.check();
      expect(status.latest).toBe("0.4.0-rc.1"); expect(status.updateAvailable).toBe(true); expect(status.checkedAt).toBeGreaterThan(0);
      expect(events.some((e) => e.type === "ai:dsh-update")).toBe(true);
      await svc.startUpgrade("0.4.0-rc.1");
      await waitFor(() => svc.status().job?.status === "done", 8000, "fake DSH upgrade");
      status = svc.status();
      expect(status.current).toBe("0.4.0-rc.1"); expect(status.source).toBe("custom"); expect(status.updateAvailable).toBe(false);
      expect(status.canRollback).toBe(true); expect(status.rollbackVersion).toBe(BUNDLED_DSH_VERSION);
      expect(status.job.log.join("\n")).toContain("已启用 DSH 0.4.0-rc.1");
      expect(fs.existsSync(app.db.query("SELECT value FROM settings WHERE key = ?").get("ai_dsh_entry").value)).toBe(true);
      r = await api.request("/api/admin/dsh-upgrade", { token: adminToken });
      expect(r.status).toBe(200); expect(r.data.current).toBe("0.4.0-rc.1"); expect(r.data.source).toBe("custom");
      status = svc.rollback();
      expect(status.current).toBe(BUNDLED_DSH_VERSION); expect(status.source).toBe("bundled"); expect(status.canRollback).toBe(false);
      expect(app.db.query("SELECT value FROM settings WHERE key = ?").get("ai_dsh_command").value).toBe("");
      expect(app.db.query("SELECT value FROM settings WHERE key = ?").get("ai_dsh_entry").value).toBe("");
    } finally {
      if (oldEnv === undefined) delete process.env.LANLINK_DSH_RUNTIME_DIR; else process.env.LANLINK_DSH_RUNTIME_DIR = oldEnv;
    }
  }, 30000);
});
