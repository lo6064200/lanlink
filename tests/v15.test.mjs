import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { makeTempDir, rmDir, apiClient, connectWs } from "./helpers.mjs";
import { createLanLinkServer } from "../server/src/app.mjs";

let app, api, base, dataDir;
let adminToken, aliceToken, bobToken, alice, bob;
let hostA, hostB, tokenA, tokenB, agentA, agentB;
let hAws, hBws, aliceWs;
let groupId = 0;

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
  dataDir = makeTempDir("lanlink-v15-");
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false });
  base = "http://127.0.0.1:" + app.port;
  api = apiClient(base);
  let r = await api.request("/api/auth/login", { method: "POST", json: { username: "admin", password: "Admin#123", deviceName: "admin-v15-test" } });
  expect(r.status).toBe(200); adminToken = r.data.token;
  r = await api.request("/api/admin/ai/company-key", { method: "PUT", token: adminToken, json: { apiKey: "sk-v15-company-secret-123456" } });
  expect(r.status).toBe(200);
  r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "alice", password: "alice123", nickname: "小艾", title: "销售" } });
  expect(r.status).toBe(200); alice = r.data.user;
  r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "bob", password: "bob123", nickname: "小博", title: "交付" } });
  expect(r.status).toBe(200); bob = r.data.user;
  r = await api.request("/api/auth/login", { method: "POST", json: { username: "alice", password: "alice123", deviceName: "alice-v15-pc" } });
  expect(r.status).toBe(200); aliceToken = r.data.token;
  r = await api.request("/api/auth/login", { method: "POST", json: { username: "bob", password: "bob123", deviceName: "bob-v15-pc" } });
  expect(r.status).toBe(200); bobToken = r.data.token;
});

afterAll(async () => {
  try { await aliceWs?.close(); } catch {}
  try { await hAws?.close(); } catch {}
  try { await hBws?.close(); } catch {}
  if (app) await app.stop();
  if (dataDir) rmDir(dataDir);
});

describe("LANLink v1.5 registration review", () => {
  test("admin chooses closed, approval or open registration; approved accounts can log in", async () => {
    let r = await api.request("/api/public/config");
    expect(r.data.registrationMode).toBe("closed"); expect(r.data.allowRegistration).toBe(false);
    r = await api.request("/api/auth/register", { method: "POST", json: { username: "dave", password: "dave123", nickname: "大卫", note: "销售部" } });
    expect(r.status).toBe(403); expect(r.data.error.code).toBe("REGISTRATION_CLOSED");
    r = await api.request("/api/admin/settings", { method: "PUT", token: adminToken, json: { registrationMode: "approval" } });
    expect(r.status).toBe(200); expect(r.data.registrationMode).toBe("approval"); expect(r.data.allowRegistration).toBe(false);
    r = await api.request("/api/public/config");
    expect(r.data.registrationMode).toBe("approval"); expect(r.data.allowRegistration).toBe(false);
    r = await api.request("/api/auth/register", { method: "POST", json: { username: "dave", password: "dave123", nickname: "大卫", note: "销售部" } });
    expect(r.status).toBe(200); expect(r.data.pending).toBe(true); expect(r.data.token).toBeUndefined();
    const daveReq = r.data.request; expect(daveReq.username).toBe("dave"); expect(daveReq.status).toBe("pending");
    r = await api.request("/api/auth/register", { method: "POST", json: { username: "dave", password: "dave123", nickname: "大卫" } });
    expect(r.status).toBe(409); expect(r.data.error.code).toBe("REGISTRATION_PENDING");
    r = await api.request("/api/auth/login", { method: "POST", json: { username: "dave", password: "dave123" } });
    expect(r.status).toBe(401);
    r = await api.request("/api/admin/registration-requests?status=pending", { token: adminToken });
    expect(r.status).toBe(200); expect(r.data.requests.some((x) => x.id === daveReq.id)).toBe(true); expect(r.data.pendingCount).toBe(1);
    expect((await api.request("/api/admin/registration-requests", { token: aliceToken })).status).toBe(403);
    r = await api.request("/api/admin/registration-requests/" + daveReq.id + "/approve", { method: "POST", token: adminToken, json: { reviewNote: "已核实" } });
    expect(r.status).toBe(200); expect(r.data.ok).toBe(true); expect(r.data.user.username).toBe("dave"); expect(r.data.request.status).toBe("approved");
    r = await api.request("/api/admin/registration-requests/" + daveReq.id + "/approve", { method: "POST", token: adminToken, json: {} });
    expect(r.status).toBe(409); expect(r.data.error.code).toBe("ALREADY_REVIEWED");
    r = await api.request("/api/auth/login", { method: "POST", json: { username: "dave", password: "dave123" } });
    expect(r.status).toBe(200); expect(r.data.token.length).toBeGreaterThan(20);
    r = await api.request("/api/auth/register", { method: "POST", json: { username: "eve", password: "eve123", nickname: "伊芙" } });
    expect(r.status).toBe(200); expect(r.data.pending).toBe(true); const eveReq = r.data.request;
    r = await api.request("/api/admin/registration-requests/" + eveReq.id + "/reject", { method: "POST", token: adminToken, json: { reviewNote: "非公司成员" } });
    expect(r.status).toBe(200); expect(r.data.request.status).toBe("rejected");
    r = await api.request("/api/auth/login", { method: "POST", json: { username: "eve", password: "eve123" } });
    expect(r.status).toBe(401);
    r = await api.request("/api/admin/settings", { method: "PUT", token: adminToken, json: { registrationMode: "open" } });
    expect(r.status).toBe(200); expect(r.data.allowRegistration).toBe(true);
    r = await api.request("/api/auth/register", { method: "POST", json: { username: "frank", password: "frank123", nickname: "弗兰克" } });
    expect(r.status).toBe(200); expect(r.data.token.length).toBeGreaterThan(20); expect(r.data.user.username).toBe("frank");
    r = await api.request("/api/auth/register", { method: "POST", json: { username: "frank", password: "frank123", nickname: "弗兰克" } });
    expect(r.status).toBe(409); expect(r.data.error.code).toBe("USERNAME_TAKEN");
    r = await api.request("/api/admin/settings", { method: "PUT", token: adminToken, json: { registrationMode: "closed" } });
    expect(r.status).toBe(200); expect(r.data.allowRegistration).toBe(false);
    r = await api.request("/api/auth/register", { method: "POST", json: { username: "grace", password: "grace123" } });
    expect(r.status).toBe(403); expect(r.data.error.code).toBe("REGISTRATION_CLOSED");
  });
});

describe("LANLink v1.5 employee computer agents", () => {
  test("admin binds computers as named employees with persona and skills; work goes only to the bound host", async () => {
    let r = await api.request("/api/ai/hosts", { method: "POST", token: aliceToken, json: { name: "小艾的销售电脑", platform: "win32", version: "1.5.0" } });
    expect(r.status).toBe(200); hostA = r.data.host; tokenA = r.data.token;
    hAws = await connectHost(tokenA); await hAws.next("host:welcome");
    r = await api.request("/api/ai/hosts", { method: "POST", token: bobToken, json: { name: "小博的交付电脑", platform: "win32", version: "1.5.0" } });
    expect(r.status).toBe(200); hostB = r.data.host; tokenB = r.data.token;
    hBws = await connectHost(tokenB); await hBws.next("host:welcome");
    r = await api.request("/api/admin/ai/hosts", { token: adminToken });
    expect(r.status).toBe(200); expect(r.data.hosts.find((h) => h.id === hostA.id).userId).toBe(alice.id);
    r = await api.request("/api/admin/ai/hosts/" + hostA.id + "/employee", { method: "POST", token: aliceToken, json: { name: "越权员工", persona: "越权" } });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/ai/hosts/" + hostA.id + "/employee", { method: "POST", token: adminToken, json: {
      name: "销售员工·小艾",
      persona: "你是销售员工小艾，对客户耐心、报价严谨，所有承诺都要有依据。",
      skills: "先核对客户需求与数量，再整理报价；报价要列出单价、总价和交付周期。",
      description: "销售电脑上的岗位员工",
    } });
    expect(r.status).toBe(200); agentA = r.data.agent; expect(agentA.userId).toBeGreaterThan(0); expect(agentA.skills).toContain("核对客户需求");
    expect(r.data.host.employeeAgentId).toBe(agentA.id); expect(r.data.host.employeeName).toBe("销售员工·小艾");
    r = await api.request("/api/admin/ai/hosts/" + hostB.id + "/employee", { method: "POST", token: adminToken, json: {
      name: "交付员工·小博",
      persona: "你是交付员工小博，负责确认排期并把交付结果说清楚。",
      skills: "收到交接后确认人员与日期，明确给出排期是否可行；完成后回复排期已确认。",
    } });
    expect(r.status).toBe(200); agentB = r.data.agent;
    r = await api.request("/api/org", { token: aliceToken });
    expect(r.status).toBe(200);
    const orgA = r.data.users.find((u) => u.id === agentA.userId);
    expect(orgA).toBeTruthy(); expect(orgA.isEmployeeAgent).toBe(true); expect(orgA.online).toBe(true); expect(orgA.employeeHostId).toBe(hostA.id);
    expect(orgA.nickname).toBe("销售员工·小艾");
    const orgB = r.data.users.find((u) => u.id === agentB.userId);
    expect(orgB.isEmployeeAgent).toBe(true); expect(orgB.online).toBe(true);
    r = await api.request("/api/admin/ai", { token: adminToken });
    expect(r.data.agents.find((a) => a.id === agentA.id).employeeOnline).toBe(true);
    r = await api.request("/api/ai/me/preferences", { method: "PUT", token: aliceToken, json: { hostId: "server", prefer: "company" } });
    expect(r.status).toBe(200); expect(r.data.selectedHostId).toBe("server");
    r = await api.request("/api/conversations/direct", { method: "POST", token: aliceToken, json: { userId: agentA.userId } });
    expect(r.status).toBe(200); const convId = r.data.conversation.id;
    expect(r.data.conversation.peer.isEmployeeAgent).toBe(true);
    aliceWs = await connectWs(base, aliceToken);
    r = await api.request("/api/conversations/" + convId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "请帮我准备一份客户报价单" } });
    expect(r.status).toBe(200);
    const jobMsg = await hAws.next("host:run", 5000);
    expect(jobMsg.job.agentName).toBe("销售员工·小艾");
    expect(jobMsg.job.persona).toContain("销售员工小艾");
    expect(jobMsg.job.skillPrompt).toContain("岗位技能与工作规范"); expect(jobMsg.job.skillPrompt).toContain("核对客户需求与数量");
    expect(jobMsg.job.userId).toBe(alice.id);
    expect(jobMsg.job.prompt).toBe("请帮我准备一份客户报价单");
    expect(hBws.inbox.some((m) => m.type === "host:run")).toBe(false);
    const replyP = aliceWs.next((x) => x.type === "message:new" && x.message.senderId === agentA.userId, 5000);
    hAws.send({ type: "host:result", runId: jobMsg.runId, ok: true, result: { finalResponse: "报价单已按客户需求整理完成，请查收。", finishReason: "completed", dshSessionId: "v15-direct-session-a" } });
    const reply = await replyP; expect(reply.message.content).toContain("报价单已按客户需求整理完成");
    expect(app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(jobMsg.runId).status).toBe("done");
    expect(app.db.query("SELECT * FROM ai_sessions WHERE conversation_id = ?").get(convId).host_id).toBe(hostA.id);
  });

  test("admin adds employee agents to a group; @mention runs their computers and replies hand work to colleagues", async () => {
    let r = await api.request("/api/conversations/group", { method: "POST", token: adminToken, json: { name: "交付协作群", memberIds: [alice.id, bob.id, agentA.userId, agentB.userId] } });
    expect(r.status).toBe(200); groupId = r.data.conversation.id;
    r = await api.request("/api/conversations/" + groupId, { token: adminToken });
    const members = r.data.members.map((m) => m.id);
    expect(members).toContain(agentA.userId); expect(members).toContain(agentB.userId);
    r = await api.request("/api/conversations/group", { method: "POST", token: aliceToken, json: { name: "普通员工群", memberIds: [bob.id, agentA.userId] } });
    expect(r.status).toBe(200); const plainGroupId = r.data.conversation.id;
    r = await api.request("/api/conversations/" + plainGroupId, { token: aliceToken });
    expect(r.data.members.some((m) => m.id === agentA.userId)).toBe(false);
    r = await api.request("/api/conversations/" + groupId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "@销售员工·小艾 请整理客户报价，完成后交给交付同事确认排期", mentions: [agentA.userId] } });
    expect(r.status).toBe(200); const humanMsg = r.data.message;
    const jobA = await hAws.next("host:run", 5000);
    expect(jobA.job.agentName).toBe("销售员工·小艾");
    expect(jobA.job.prompt).toContain("【群聊消息】小艾："); expect(jobA.job.prompt).toContain("请整理客户报价");
    expect(jobA.job.skillPrompt).toContain("核对客户需求与数量");
    expect(jobA.job.skillPrompt).toContain("交付员工·小博");
    expect(jobA.job.skillPrompt).toContain("群聊协作");
    expect(jobA.job.userId).toBe(alice.id); expect(jobA.job.resume).toBe(false);
    const pA = aliceWs.next((x) => x.type === "message:new" && x.message.senderId === agentA.userId, 5000);
    hAws.send({ type: "host:result", runId: jobA.runId, ok: true, result: { finalResponse: "报价已整理，@交付员工·小博 请确认排期。", finishReason: "completed", dshSessionId: "v15-group-session-a" } });
    await pA;
    const jobB = await hBws.next("host:run", 5000);
    expect(jobB.job.agentName).toBe("交付员工·小博");
    expect(jobB.job.prompt).toContain("【群聊消息】销售员工·小艾："); expect(jobB.job.prompt).toContain("报价已整理");
    expect(jobB.job.history).toContain("请整理客户报价");
    expect(jobB.job.skillPrompt).toContain("确认人员与日期");
    expect(jobB.job.userId).toBe(bob.id); expect(jobB.job.resume).toBe(false);
    hBws.send({ type: "host:result", runId: jobB.runId, ok: true, result: { finalResponse: "排期已确认，交付完成。", finishReason: "completed", dshSessionId: "v15-group-session-b" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(jobB.runId)?.status === "done", 5000, "group run B done");
    r = await api.request("/api/conversations/" + groupId + "/messages?limit=10", { token: aliceToken });
    expect(r.data.messages[r.data.messages.length - 1].content).toContain("排期已确认");
    const sessions = app.db.query("SELECT * FROM ai_agent_sessions WHERE conversation_id = ? ORDER BY agent_id").all(groupId);
    expect(sessions.length).toBe(2); expect(sessions.map((s) => s.dsh_session_id).sort()).toEqual(["v15-group-session-a", "v15-group-session-b"]);
    expect(app.db.query("SELECT content FROM messages WHERE id = ?").get(humanMsg.id).content).toContain("@销售员工·小艾");
    await hBws.close(); hBws = null;
    await waitFor(async () => (await api.request("/api/org", { token: aliceToken })).data.users.find((u) => u.id === agentB.userId)?.online === false, 3000, "employee B offline");
    r = await api.request("/api/conversations/" + groupId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "@交付员工·小博 请再看一下排期", mentions: [agentB.userId] } });
    expect(r.status).toBe(200);
    await waitFor(() => { const m = app.db.query("SELECT content FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1").get(groupId); return m?.content?.includes("当前离线"); }, 3000, "offline notice");
    expect(app.db.query("SELECT COUNT(*) AS n FROM ai_runs WHERE conversation_id = ? AND agent_id = ?").get(groupId, agentB.id).n).toBe(1);
    hBws = await connectHost(tokenB); await hBws.next("host:welcome");
  });

  test("agent-to-agent handoffs stop after eight automatic messages and a new human message resets the chain", async () => {
    let r = await api.request("/api/conversations/" + groupId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "@销售员工·小艾 请发起新一轮协作，按步骤交接给交付同事", mentions: [agentA.userId] } });
    expect(r.status).toBe(200); const humanId = r.data.message.id;
    let current = hAws, other = hBws;
    for (let i = 0; i < 8; i++) {
      const ev = await current.next("host:run", 5000);
      const job = ev.job;
      expect(job.agentName).toBe(i % 2 === 0 ? "销售员工·小艾" : "交付员工·小博");
      const mention = i % 2 === 0 ? "@交付员工·小博" : "@销售员工·小艾";
      current.send({ type: "host:result", runId: ev.runId, ok: true, result: { finalResponse: "第" + (i + 1) + "步协作完成，" + mention + " 请继续。", finishReason: "completed", dshSessionId: "v15-chain-" + i } });
      const tmp = current; current = other; other = tmp;
    }
    await waitFor(() => app.db.query("SELECT content FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1").get(groupId)?.content?.includes("连续自动协作已达上限"), 4000, "chain cap notice");
    const afterHuman = app.db.query("SELECT COUNT(*) AS n FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = ? AND m.id > ? AND m.revoked_at IS NULL AND u.is_agent = 1").get(groupId, humanId).n;
    expect(afterHuman).toBe(8);
    expect(hAws.inbox.filter((m) => m.type === "host:run").length).toBe(0);
    expect(hBws.inbox.filter((m) => m.type === "host:run").length).toBe(0);
    r = await api.request("/api/conversations/" + groupId + "/messages", { method: "POST", token: aliceToken, json: { type: "text", content: "@销售员工·小艾 新一轮开始了，请给出最终交付确认", mentions: [agentA.userId] } });
    expect(r.status).toBe(200);
    const fresh = await hAws.next("host:run", 5000);
    expect(fresh.job.agentName).toBe("销售员工·小艾");
    hAws.send({ type: "host:result", runId: fresh.runId, ok: true, result: { finalResponse: "最终交付已确认。", finishReason: "completed", dshSessionId: "v15-fresh" } });
    await waitFor(() => app.db.query("SELECT status FROM ai_runs WHERE id = ?").get(fresh.runId)?.status === "done", 5000, "fresh chain run done");
    await waitFor(() => app.db.query("SELECT content FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1").get(groupId)?.content === "最终交付已确认。", 3000, "fresh chain reply");
  }, 30000);
});
