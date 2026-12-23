import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { makeTempDir, rmDir, apiClient, connectWs } from "./helpers.mjs";
import { createLanLinkServer } from "../server/src/app.mjs";

let app, api, base, dataDir;
let adminToken, aliceToken, alice, agent, host1, host2;
let aliceWs, h1ws, h2ws;
const companyKey = "sk-company-secret-9876";
const personalKey = "sk-personal-secret-4321";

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
      ws,
      inbox,
      next(pred, timeout = 4000) {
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
  dataDir = makeTempDir("lanlink-ai-");
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false });
  base = "http://127.0.0.1:" + app.port;
  api = apiClient(base);
  let r = await api.request("/api/auth/login", { method: "POST", json: { username: "admin", password: "Admin#123", deviceName: "admin-ai-test" } });
  expect(r.status).toBe(200); adminToken = r.data.token;
  r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "alice", password: "alice123", nickname: "小艾", title: "产品经理" } });
  expect(r.status).toBe(200); alice = r.data.user;
  r = await api.request("/api/auth/login", { method: "POST", json: { username: "alice", password: "alice123", deviceName: "alice-pc" } });
  expect(r.status).toBe(200); aliceToken = r.data.token;
});

afterAll(async () => {
  try { await aliceWs?.close(); } catch {}
  try { await h1ws?.close(); } catch {}
  try { await h2ws?.close(); } catch {}
  if (app) await app.stop();
  if (dataDir) rmDir(dataDir);
});

describe("LANLink AI assistants", () => {
  test("admin AI settings, encrypted company key and personal BYOK", async () => {
    expect((await api.request("/api/admin/ai", { token: aliceToken })).status).toBe(403);
    expect((await api.request("/api/ai/status")).status).toBe(401);
    let r = await api.request("/api/admin/ai", { token: adminToken });
    expect(r.status).toBe(200);
    expect(r.data.settings.enabled).toBe(true);
    expect(r.data.settings.model).toBe("deepseek-v4-flash");
    expect(r.data.agents.length).toBe(0);
    expect(r.data.companyKey.set).toBe(false);

    r = await api.request("/api/admin/ai/company-key", { method: "PUT", token: adminToken, json: { apiKey: "bad key with spaces" } });
    expect(r.status).toBe(400);
    r = await api.request("/api/admin/ai/company-key", { method: "PUT", token: adminToken, json: { apiKey: companyKey } });
    expect(r.status).toBe(200); expect(r.data.companyKey.set).toBe(true); expect(r.data.companyKey.hint).toBe("••••9876");
    expect(JSON.stringify(r.data)).not.toContain(companyKey);

    r = await api.request("/api/ai/status", { token: aliceToken });
    expect(r.status).toBe(200); expect(r.data.hasCompanyKey).toBe(true); expect(r.data.companyKey.hint).toBe("••••9876");
    expect(JSON.stringify(r.data)).not.toContain(companyKey);
    expect(r.data.personalKey.set).toBe(false);

    r = await api.request("/api/ai/me/key", { method: "PUT", token: aliceToken, json: { apiKey: personalKey } });
    expect(r.status).toBe(200); expect(r.data.personalKey.set).toBe(true); expect(r.data.personalKey.hint).toBe("••••4321");
    expect(JSON.stringify(r.data)).not.toContain(personalKey);
    r = await api.request("/api/ai/me/preferences", { method: "PUT", token: aliceToken, json: { prefer: "personal" } });
    expect(r.status).toBe(200); expect(r.data.prefer).toBe("personal");

    const companyRow = app.db.query("SELECT company_key_enc FROM ai_credentials WHERE user_id = 0").get();
    const personalRow = app.db.query("SELECT personal_key_enc FROM ai_credentials WHERE user_id = ?").get(alice.id);
    expect(companyRow.company_key_enc).not.toBe(companyKey);
    expect(companyRow.company_key_enc).not.toContain(companyKey);
    expect(personalRow.personal_key_enc).not.toContain(personalKey);
    expect(companyRow.company_key_enc.startsWith("v1.")).toBe(true);
    expect(personalRow.personal_key_enc.startsWith("v1.")).toBe(true);
    expect(app.db.query("SELECT company_key_enc FROM ai_credentials WHERE user_id=0").get().company_key_enc).not.toContain(personalKey);

    r = await api.request("/api/public/config");
    expect(r.data.ai).toEqual({ enabled: true, allowPersonalKeys: true, model: "deepseek-v4-flash" });
  });

  test("admin creates persona agents; agents are hidden shadow users", async () => {
    let r = await api.request("/api/admin/ai/agents", { method: "POST", token: aliceToken, json: { name: "X", persona: "Y" } });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/ai/agents", { method: "POST", token: adminToken, json: { name: "写作助手", persona: "你是公司里的资深文案，回答简洁、具体，始终用中文。", description: "负责文案与沟通草稿", greeting: "你好，我是写作助手。" } });
    expect(r.status).toBe(200); agent = r.data.agent;
    expect(agent.name).toBe("写作助手"); expect(agent.enabled).toBe(true);
    expect(agent.username.startsWith("ai_")).toBe(true); expect(agent.persona).toContain("资深文案");
    r = await api.request("/api/ai/status", { token: aliceToken });
    expect(r.data.agents.length).toBe(1); expect(r.data.agents[0].name).toBe("写作助手");
    expect(r.data.agents[0].persona).toBeUndefined();
    r = await api.request("/api/org", { token: aliceToken });
    expect(r.data.users.some((u) => u.id === agent.userId)).toBe(false);
    expect(r.data.users.some((u) => u.isAgent)).toBe(false);
    expect((await api.request("/api/org", { token: adminToken })).data.users.some((u) => u.id === agent.userId)).toBe(false);
    r = await api.request("/api/auth/login", { method: "POST", json: { username: agent.username, password: "whatever123" } });
    expect(r.status).toBe(401);
    r = await api.request("/api/conversations/group", { method: "POST", token: adminToken, json: { name: "不应含AI的群", memberIds: [agent.userId] } });
    expect(r.status).toBe(400);
    expect(r.data.error.code).toBe("TOO_FEW_MEMBERS");
  });

  test("device host runs jobs with persona and user key; session resumes and survives offline queue", async () => {
    let r = await api.request("/api/ai/hosts", { method: "POST", token: aliceToken, json: { name: "Alice 的工作电脑", platform: "win32", version: "1.0.0" } });
    expect(r.status).toBe(200); host1 = r.data.host; const token1 = r.data.token;
    expect(host1.online).toBe(false); expect(token1.length).toBeGreaterThan(20);
    h1ws = await connectHost(token1);
    await h1ws.next("host:welcome");
    r = await api.request("/api/ai/status", { token: aliceToken });
    expect(r.data.hosts.find((h) => h.id === host1.id).online).toBe(true);

    r = await api.request("/api/conversations/direct", { method: "POST", token: aliceToken, json: { userId: agent.userId } });
    expect(r.status).toBe(200); const convId = r.data.conversation.id;
    expect(r.data.conversation.peer.isAgent).toBe(true);
    r = await api.request("/api/ai/me/preferences", { method: "PUT", token: aliceToken, json: { hostId: host1.id, prefer: "personal" } });
    expect(r.status).toBe(200); expect(r.data.selectedHostId).toBe(host1.id); expect(r.data.prefer).toBe("personal");

    aliceWs = await connectWs(base, aliceToken);
    let m = await api.request("/api/conversations/" + convId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "请帮我写一段新品发布开场白" } });
    expect(m.status).toBe(200);
    let jobMsg = await h1ws.next("host:run", 5000);
    expect(jobMsg.job.prompt).toBe("请帮我写一段新品发布开场白");
    expect(jobMsg.job.persona).toContain("资深文案");
    expect(jobMsg.job.agentName).toBe("写作助手");
    expect(jobMsg.job.apiKey).toBe(personalKey);
    expect(jobMsg.job.apiKeySource).toBe("personal");
    expect(jobMsg.job.resume).toBe(false);
    expect(jobMsg.job.dshSessionId).toBe("");
    expect(jobMsg.job.agentUserId).toBe(agent.userId);
    const running = await aliceWs.next((x) => x.type === "ai:run" && x.run.id === jobMsg.runId && x.run.status === "running", 3000);
    expect(running.run.hostId).toBe(host1.id);
    const replyP = aliceWs.next((x) => x.type === "message:new" && x.message.senderId === agent.userId, 5000);
    h1ws.send({ type: "host:result", runId: jobMsg.runId, ok: true, result: { finalResponse: "大家好，欢迎参加我们的新品发布会。", finishReason: "completed", dshSessionId: "dsh-host1-session" } });
    const reply = await replyP;
    expect(reply.message.content).toContain("新品发布会");
    let run = app.db.query("SELECT * FROM ai_runs WHERE id = ?").get(jobMsg.runId);
    expect(run.status).toBe("done"); expect(run.host_id).toBe(host1.id);
    let sess = app.db.query("SELECT * FROM ai_sessions WHERE conversation_id = ?").get(convId);
    expect(sess.dsh_session_id).toBe("dsh-host1-session"); expect(sess.host_id).toBe(host1.id);

    r = await api.request("/api/ai/me/preferences", { method: "PUT", token: aliceToken, json: { prefer: "company" } });
    expect(r.data.prefer).toBe("company");
    m = await api.request("/api/conversations/" + convId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "再精简一点，给出三个标题" } });
    expect(m.status).toBe(200);
    jobMsg = await h1ws.next("host:run", 5000);
    expect(jobMsg.job.apiKey).toBe(companyKey); expect(jobMsg.job.apiKeySource).toBe("company");
    expect(jobMsg.job.resume).toBe(true); expect(jobMsg.job.dshSessionId).toBe("dsh-host1-session");
    expect(jobMsg.job.history).toContain("请帮我写一段新品发布开场白");
    expect(jobMsg.job.history).toContain("新品发布会");
    h1ws.send({ type: "host:result", runId: jobMsg.runId, ok: true, result: { finalResponse: "1. 相见即未来 2. 新品，新日常 3. 把想象力交付", finishReason: "completed", dshSessionId: "dsh-host1-session" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(jobMsg.runId)?.status === "done", 5000, "second AI reply done");
    r = await api.request("/api/conversations/" + convId + "/messages?limit=3", { token: aliceToken });
    expect(r.data.messages[r.data.messages.length - 1].content).toContain("相见即未来");

    // Disabling the agent produces an explanatory system message instead of calling a host.
    r = await api.request("/api/admin/ai/agents/" + agent.id, { method: "PUT", token: adminToken, json: { enabled: false } });
    expect(r.status).toBe(200); expect(r.data.agent.enabled).toBe(false);
    expect((await api.request("/api/ai/status", { token: aliceToken })).data.agents.length).toBe(0);
    m = await api.request("/api/conversations/" + convId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "停用期间发消息" } });
    expect(m.status).toBe(200);
    r = await api.request("/api/conversations/" + convId + "/messages?limit=2", { token: aliceToken });
    expect(r.data.messages[r.data.messages.length - 1].type).toBe("system");
    expect(r.data.messages[r.data.messages.length - 1].content).toContain("已停用");
    r = await api.request("/api/admin/ai/agents/" + agent.id, { method: "PUT", token: adminToken, json: { enabled: true } });
    expect(r.data.agent.enabled).toBe(true);

    // A different device host cannot resume the old DSH session; it gets server-side history instead.
    r = await api.request("/api/ai/hosts", { method: "POST", token: aliceToken, json: { name: "Alice 的笔记本", platform: "win32", version: "1.0.0" } });
    expect(r.status).toBe(200); host2 = r.data.host; const token2 = r.data.token;
    h2ws = await connectHost(token2); await h2ws.next("host:welcome");
    r = await api.request("/api/ai/me/preferences", { method: "PUT", token: aliceToken, json: { hostId: host2.id } });
    expect(r.data.selectedHostId).toBe(host2.id);
    m = await api.request("/api/conversations/" + convId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "换到笔记本继续，润色第一条标题" } });
    jobMsg = await h2ws.next("host:run", 5000);
    expect(jobMsg.job.resume).toBe(false); expect(jobMsg.job.dshSessionId).toBe("");
    expect(jobMsg.job.history).toContain("请帮我写一段新品发布开场白");
    h2ws.send({ type: "host:result", runId: jobMsg.runId, ok: true, result: { finalResponse: "润色后：预见未来，从此开始。", finishReason: "completed", dshSessionId: "dsh-host2-session" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(jobMsg.runId)?.status === "done", 5000, "host2 AI reply done");
    sess = app.db.query("SELECT * FROM ai_sessions WHERE conversation_id = ?").get(convId);
    expect(sess.dsh_session_id).toBe("dsh-host2-session"); expect(sess.host_id).toBe(host2.id);

    await h2ws.close(); h2ws = null;
    await waitFor(async () => (await api.request("/api/ai/status", { token: aliceToken })).data.hosts.find((h) => h.id === host2.id).online === false, 3000, "host2 offline");
    m = await api.request("/api/conversations/" + convId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "离线排队的任务" } });
    const queued = await aliceWs.next((x) => x.type === "ai:run" && x.run.status === "queued" && x.run.detail === "", 3000);
    expect(queued.run.hostId).toBe("");
    h2ws = await connectHost(token2); await h2ws.next("host:welcome");
    jobMsg = await h2ws.next("host:run", 5000);
    expect(jobMsg.job.prompt).toBe("离线排队的任务");
    expect(jobMsg.job.resume).toBe(true); expect(jobMsg.job.dshSessionId).toBe("dsh-host2-session");
    h2ws.send({ type: "host:result", runId: jobMsg.runId, ok: true, result: { finalResponse: "离线期间的任务已经补跑。", finishReason: "completed", dshSessionId: "dsh-host2-session" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(jobMsg.runId)?.status === "done", 5000, "queued AI reply done");
    r = await api.request("/api/conversations/" + convId + "/messages?limit=1", { token: aliceToken });
    expect(r.data.messages[0].content).toContain("离线期间");
  });

  test("deleting a host revokes its connection; removing personal key and disabling agent work", async () => {
    const hosts = (await api.request("/api/ai/hosts", { token: aliceToken })).data.hosts;
    expect(hosts.length).toBe(2);
    let r = await api.request("/api/ai/hosts/" + host1.id, { method: "DELETE", token: aliceToken });
    expect(r.status).toBe(200); expect(r.data.ok).toBe(true);
    r = await api.request("/api/ai/hosts/" + host1.id, { method: "DELETE", token: aliceToken });
    expect(r.status).toBe(404);
    await waitFor(async () => (await api.request("/api/ai/status", { token: aliceToken })).data.hosts.length === 1, 3000, "host list after delete");
    r = await api.request("/api/ai/me/key", { method: "DELETE", token: aliceToken });
    expect(r.status).toBe(200); expect(r.data.personalKey.set).toBe(false);
    r = await api.request("/api/ai/me/preferences", { method: "PUT", token: aliceToken, json: { prefer: "company" } });
    expect(r.status).toBe(200);
    r = await api.request("/api/admin/ai/agents/" + agent.id, { method: "DELETE", token: adminToken });
    expect(r.status).toBe(200); expect(r.data.agent.enabled).toBe(false);
    r = await api.request("/api/admin/ai/company-key", { method: "DELETE", token: adminToken });
    expect(r.status).toBe(200); expect(r.data.companyKey.set).toBe(false);
  });
});
