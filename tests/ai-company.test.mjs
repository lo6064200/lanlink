import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { makeTempDir, rmDir, apiClient } from "./helpers.mjs";
import { createLanLinkServer } from "../server/src/app.mjs";

let app, api, base, dataDir;
let adminToken, aliceToken, bobToken, alice, bob, agent;
const keyA = "sk-relay-secret-a";
const keyB = "sk-relay-secret-b";
const calls = [];
const chatCalls = () => calls.filter((c) => c.url.endsWith("/chat/completions"));
const ok = (data) => new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
const fail = (status, message) => new Response(JSON.stringify({ error: { message } }), { status, headers: { "Content-Type": "application/json" } });

async function mockFetch(url, opts = {}) {
  const u = String(url);
  const headers = opts.headers || {};
  const body = opts.body ? JSON.parse(String(opts.body)) : null;
  calls.push({ url: u, method: opts.method || "GET", headers, body });
  if (u === "https://relay-a.test/v1/models") {
    return headers.Authorization === "Bearer " + keyA ? ok({ data: [{ id: "alpha-1" }, { id: "alpha-2" }] }) : fail(401, "invalid relay key");
  }
  if (u === "https://relay-b.test/v1/models") {
    return headers.Authorization === "Bearer " + keyB ? ok({ data: [{ id: "beta-1" }] }) : fail(401, "invalid relay key");
  }
  if (u === "https://relay-a.test/v1/chat/completions") {
    if (body.model === "alpha-1") return fail(400, "model rejected, invalid key " + keyA);
    if (body.model === "alpha-2") return fail(500, "upstream overloaded");
  }
  if (u === "https://relay-b.test/v1/chat/completions" && body.model === "beta-1") {
    const users = body.messages.filter((m) => m.role === "user").length;
    return ok({ choices: [{ message: { role: "assistant", content: "来自模型B的回答（第" + users + "条用户消息）" } }] });
  }
  return fail(404, "unknown mock route " + u);
}

async function waitFor(fn, timeout = 5000, label = "condition") {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("Timed out waiting for " + label);
}

async function conversationMessages(token, convId) {
  const r = await api.request("/api/conversations/" + convId + "/messages?limit=100", { token });
  expect(r.status).toBe(200);
  return r.data.messages;
}

async function sendAndWaitForNext(token, convId, content) {
  const before = (await conversationMessages(token, convId)).length;
  const r = await api.request("/api/conversations/" + convId + "/messages", { method: "POST", token, json: { type: "text", content } });
  expect(r.status).toBe(200);
  return waitFor(async () => { const ms = await conversationMessages(token, convId); return ms.length >= before + 2 ? ms[ms.length - 1] : null; }, 6000, "AI reply for: " + content);
}

async function createDirect(token, agentUserId) {
  const r = await api.request("/api/conversations/direct", { method: "POST", token, json: { userId: agentUserId } });
  expect(r.status).toBe(200);
  return r.data.conversation.id;
}

beforeAll(async () => {
  dataDir = makeTempDir("lanlink-ai-company-");
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false, aiFetchImpl: mockFetch });
  base = "http://127.0.0.1:" + app.port;
  api = apiClient(base);
  let r = await api.request("/api/auth/login", { method: "POST", json: { username: "admin", password: "Admin#123", deviceName: "admin-company-test" } });
  expect(r.status).toBe(200); adminToken = r.data.token;
  for (const name of ["alice", "bob"]) {
    const u = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: name, password: name + "12345", nickname: name === "alice" ? "小艾" : "小博" } });
    expect(u.status).toBe(200);
    if (name === "alice") alice = u.data.user; else bob = u.data.user;
    const login = await api.request("/api/auth/login", { method: "POST", json: { username: name, password: name + "12345", deviceName: name + "-pc" } });
    expect(login.status).toBe(200);
    if (name === "alice") aliceToken = login.data.token; else bobToken = login.data.token;
  }
  r = await api.request("/api/admin/ai/agents", { method: "POST", token: adminToken, json: { name: "公司小助手", description: "负责日常答疑", persona: "岗位人格：回答简洁、准确，始终使用中文。" } });
  expect(r.status).toBe(200); agent = r.data.agent;
});

afterAll(async () => {
  if (app) await app.stop();
  if (dataDir) rmDir(dataDir);
});

describe("LANLink unified company model", () => {
  test("admin configures third-party providers, discovers models, verifies keys and orders routes", async () => {
    expect((await api.request("/api/admin/ai", { token: aliceToken })).status).toBe(403);
    expect((await api.request("/api/admin/ai/providers/discover", { method: "POST", token: aliceToken, json: {} })).status).toBe(403);
    let r = await api.request("/api/admin/ai/providers/discover", { method: "POST", token: adminToken, json: { protocol: "openai", baseUrl: "https://relay-a.test", apiKey: "wrong-relay-key" } });
    expect(r.status).toBe(400);
    expect(r.data.error.code).toBe("UPSTREAM_VERIFY_FAILED");
    expect(JSON.stringify(r.data)).not.toContain("wrong-relay-key");
    r = await api.request("/api/admin/ai/providers/discover", { method: "POST", token: adminToken, json: { protocol: "openai", baseUrl: "https://relay-a.test", apiKey: keyA } });
    expect(r.status).toBe(200);
    expect(r.data.baseUrl).toBe("https://relay-a.test/v1");
    expect(r.data.models).toEqual([{ id: "alpha-1", displayName: "alpha-1" }, { id: "alpha-2", displayName: "alpha-2" }]);

    r = await api.request("/api/admin/ai/providers", { method: "POST", token: adminToken, json: { providerId: "relay-a", displayName: "中转站 A", protocol: "openai", baseUrl: "https://relay-a.test/v1/chat/completions", apiKey: keyA, models: [{ modelId: "alpha-1" }, { modelId: "alpha-2" }] } });
    expect(r.status).toBe(200);
    const providerA = r.data.provider;
    expect(providerA.hasKey).toBe(true);
    expect(providerA.keyHint).toBe("••••et-a");
    expect(JSON.stringify(r.data)).not.toContain(keyA);
    expect(providerA.baseUrl).toBe("https://relay-a.test/v1");
    expect(providerA.models.map((m) => m.modelId)).toEqual(["alpha-1", "alpha-2"]);
    const stored = app.db.query("SELECT api_key_enc FROM ai_providers WHERE provider_id = ?").get("relay-a");
    expect(stored.api_key_enc).not.toContain(keyA);

    r = await api.request("/api/admin/ai/providers", { method: "POST", token: adminToken, json: { providerId: "relay-b", displayName: "中转站 B", protocol: "openai", baseUrl: "https://relay-b.test", apiKey: keyB } });
    expect(r.status).toBe(200);
    const providerB = r.data.provider;
    expect(providerB.models.map((m) => m.modelId)).toEqual(["beta-1"]);

    const a1 = providerA.models.find((m) => m.modelId === "alpha-1");
    const a2 = providerA.models.find((m) => m.modelId === "alpha-2");
    const b1 = providerB.models[0];
    r = await api.request("/api/admin/ai/models/reorder", { method: "POST", token: adminToken, json: { ids: [a1.id, b1.id, a2.id] } });
    expect(r.status).toBe(200);
    r = await api.request("/api/admin/ai/models/" + a2.id, { method: "PUT", token: adminToken, json: { enabled: false } });
    expect(r.status).toBe(200); expect(r.data.model.enabled).toBe(false);
    r = await api.request("/api/admin/ai", { token: adminToken });
    expect(r.status).toBe(200);
    const text = JSON.stringify(r.data);
    expect(text).not.toContain(keyA); expect(text).not.toContain(keyB);
    expect(r.data.companyModel).toEqual({ active: true, name: "公司统一模型", modelCount: 2, providerCount: 2 });
    expect(r.data.settings.keywordRules).toEqual([]);
    const providers = r.data.providers;
    expect(providers.length).toBe(2);
    const aModels = providers.find((p) => p.providerId === "relay-a").models;
    const bModels = providers.find((p) => p.providerId === "relay-b").models;
    expect(aModels.find((m) => m.modelId === "alpha-1").sortOrder).toBeLessThan(bModels[0].sortOrder);
    expect(aModels.find((m) => m.modelId === "alpha-2").enabled).toBe(false);
  });

  test("clients see only one unified company model and cannot select an upstream", async () => {
    const r = await api.request("/api/ai/status", { token: aliceToken });
    expect(r.status).toBe(200);
    expect(r.data.model).toBe("company"); expect(r.data.provider).toBe("company");
    expect(r.data.companyModel).toEqual({ active: true, name: "公司统一模型", ready: true, blocked: false });
    const text = JSON.stringify(r.data);
    for (const forbidden of [keyA, keyB, "relay-a", "relay-b", "relay-a.test", "relay-b.test", "alpha-1", "alpha-2", "beta-1"]) expect(text).not.toContain(forbidden);
  });

  test("failing upstream models are skipped automatically, errors are hidden and context is carried", async () => {
    const convId = await createDirect(aliceToken, agent.userId);
    const before = chatCalls().length;
    const first = await sendAndWaitForNext(aliceToken, convId, "第一个问题：介绍一下产品");
    expect(first.senderId).toBe(agent.userId);
    expect(first.content).toContain("来自模型B的回答");
    let chats = chatCalls().slice(before);
    expect(chats.map((c) => c.body.model)).toEqual(["alpha-1", "beta-1"]);
    expect(chats[0].url).toBe("https://relay-a.test/v1/chat/completions");
    expect(chats[1].url).toBe("https://relay-b.test/v1/chat/completions");
    expect(chats[1].headers.Authorization).toBe("Bearer " + keyB);
    const visible1 = JSON.stringify(await conversationMessages(aliceToken, convId));
    for (const forbidden of [keyA, keyB, "alpha-1", "beta-1", "relay-a.test", "上游", "HTTP 400"]) expect(visible1).not.toContain(forbidden);

    let admin = await api.request("/api/admin/ai", { token: adminToken });
    expect(admin.data.upstreamLogs.length).toBeGreaterThanOrEqual(1);
    const log = admin.data.upstreamLogs.find((l) => l.modelId === "alpha-1");
    expect(log.status).toBe(400);
    expect(log.providerKey).toBe("relay-a");
    expect(log.message).toContain("model rejected");
    expect(log.message).not.toContain(keyA);
    expect(JSON.stringify(admin.data)).not.toContain(keyA);

    const second = await sendAndWaitForNext(aliceToken, convId, "第二个问题：继续上一个话题");
    expect(second.content).toContain("第2条用户消息");
    chats = chatCalls().slice(before);
    const fallback = chats[chats.length - 1];
    expect(fallback.body.model).toBe("beta-1");
    const roles = fallback.body.messages.map((m) => m.role);
    expect(roles[0]).toBe("system");
    expect(roles.slice(1)).toEqual(["user", "assistant", "user"]);
    expect(fallback.body.messages[1].content).toContain("第一个问题：介绍一下产品");
    expect(fallback.body.messages[2].content).toContain("来自模型B的回答");
    expect(fallback.body.messages[3].content).toContain("第二个问题：继续上一个话题");
    expect(fallback.body.messages[0].content).toContain("岗位人格：回答简洁、准确");
  });

  test("when every upstream fails clients only receive a friendly message while server logs keep details", async () => {
    const convId = await createDirect(aliceToken, agent.userId);
    const b1 = (await api.request("/api/admin/ai", { token: adminToken })).data.providers.find((p) => p.providerId === "relay-b").models[0];
    let r = await api.request("/api/admin/ai/models/" + b1.id, { method: "PUT", token: adminToken, json: { enabled: false } });
    expect(r.status).toBe(200);
    const failuresBefore = app.db.query("SELECT COUNT(*) AS n FROM ai_upstream_logs").get().n;
    const last = await sendAndWaitForNext(aliceToken, convId, "第三个问题：所有线路都失败");
    expect(last.content).toContain("公司统一模型暂时不可用，请稍后重试");
    expect(last.content).not.toContain("HTTP");
    expect(last.content).not.toContain("400");
    expect(last.content).not.toContain("alpha-1");
    expect(last.content).not.toContain(keyA);
    expect(app.db.query("SELECT COUNT(*) AS n FROM ai_upstream_logs").get().n).toBe(failuresBefore + 1);
    const logs = (await api.request("/api/admin/ai", { token: adminToken })).data.upstreamLogs;
    expect(logs[0].modelId).toBe("alpha-1"); expect(logs[0].status).toBe(400);
    expect(logs[0].message).not.toContain(keyA);
    r = await api.request("/api/admin/ai/models/" + b1.id, { method: "PUT", token: adminToken, json: { enabled: true } });
    expect(r.status).toBe(200);
  });

  test("blocked members cannot call the company model and do not trigger upstream requests", async () => {
    let r = await api.request("/api/admin/ai/settings", { method: "PUT", token: adminToken, json: { companyBlockedUsers: [bob.id] } });
    expect(r.status).toBe(200);
    expect(r.data.settings.companyBlockedUsers).toEqual([bob.id]);
    r = await api.request("/api/ai/status", { token: bobToken });
    expect(r.status).toBe(200);
    expect(r.data.companyModel).toEqual({ active: true, name: "公司统一模型", ready: false, blocked: true });
    expect((await api.request("/api/ai/status", { token: aliceToken })).data.companyModel.ready).toBe(true);
    const convId = await createDirect(bobToken, agent.userId);
    const callsBefore = chatCalls().length;
    const last = await sendAndWaitForNext(bobToken, convId, "你好，帮我写一段文案");
    expect(last.content).toContain("管理员已限制");
    expect(chatCalls().length).toBe(callsBefore);
    r = await api.request("/api/admin/ai/settings", { method: "PUT", token: adminToken, json: { companyBlockedUsers: [] } });
    expect(r.status).toBe(200);
    expect((await api.request("/api/ai/status", { token: bobToken })).data.companyModel.blocked).toBe(false);
  });

  test("global persona, identity reply and keyword rules answer before any upstream call", async () => {
    let r = await api.request("/api/admin/ai/settings", { method: "PUT", token: adminToken, json: {
      globalPersona: "公司总人格：你代表云途视界飞讯，回答需简洁、专业。",
      identityReply: "我是云途视界飞讯的官方 AI 助手。",
      keywordRules: [
        { keyword: "*发票", reply: "发票问题请联系财务部。", enabled: true },
        { keyword: "营业时间", reply: "工作日 9:00-18:00。", enabled: true },
        { keyword: "*禁用词", reply: "这条规则不应触发。", enabled: false },
      ],
    } });
    expect(r.status).toBe(200);
    expect(r.data.settings.globalPersona).toContain("云途视界飞讯");
    expect(r.data.settings.keywordRules.length).toBe(3);
    const convId = await createDirect(aliceToken, agent.userId);
    let before = chatCalls().length;
    let last = await sendAndWaitForNext(aliceToken, convId, "你是谁？");
    expect(last.content).toBe("我是云途视界飞讯的官方 AI 助手。");
    expect(chatCalls().length).toBe(before);
    last = await sendAndWaitForNext(aliceToken, convId, "请问发票怎么开？");
    expect(last.content).toBe("发票问题请联系财务部。");
    expect(chatCalls().length).toBe(before);
    last = await sendAndWaitForNext(aliceToken, convId, "营业时间");
    expect(last.content).toBe("工作日 9:00-18:00。");
    expect(chatCalls().length).toBe(before);

    before = chatCalls().length;
    last = await sendAndWaitForNext(aliceToken, convId, "营业时间是什么时候？");
    expect(last.content).toContain("来自模型B的回答");
    const chats = chatCalls().slice(before);
    expect(chats.length).toBe(2);
    const system = chats[chats.length - 1].body.messages[0].content;
    expect(system).toContain("公司总人格：你代表云途视界飞讯");
    expect(system).toContain("岗位人格：回答简洁、准确");
    expect(system).toContain("公司小助手");
    const visible = JSON.stringify(await conversationMessages(aliceToken, convId));
    expect(visible).toContain("我是云途视界飞讯的官方 AI 助手。");
    expect(visible).not.toContain("alpha-1");

    before = chatCalls().length;
    last = await sendAndWaitForNext(aliceToken, convId, "这里包含禁用词吗？");
    expect(last.content).toContain("来自模型B的回答");
    expect(chatCalls().length).toBe(before + 2);

    r = await api.request("/api/admin/ai/settings", { method: "PUT", token: adminToken, json: { keywordRules: [{ keyword: "*", reply: "x" }] } });
    expect(r.status).toBe(200);
    expect(r.data.settings.keywordRules).toEqual([]);
  });
});

describe("LANLink upstream protocol adapters", () => {
  test("normalizes base URLs and supports OpenAI, Anthropic and Gemini discovery and chat", async () => {
    const { discoverUpstreamModels, chatUpstream, normalizeUpstreamBase } = await import("../server/src/ai-upstream.mjs");
    expect(normalizeUpstreamBase("openai", "https://gateway.example")).toBe("https://gateway.example/v1");
    expect(normalizeUpstreamBase("openai", "https://gateway.example/v1/chat/completions")).toBe("https://gateway.example/v1");
    expect(normalizeUpstreamBase("anthropic", "https://gateway.example/v1/messages")).toBe("https://gateway.example/v1");
    expect(normalizeUpstreamBase("gemini", "https://gateway.example")).toBe("https://gateway.example/v1beta");
    expect(normalizeUpstreamBase("gemini", "https://gateway.example/v1beta/models/gemini-x:generateContent")).toBe("https://gateway.example/v1beta");

    const seen = [];
    const protoFetch = async (url, opts = {}) => {
      const body = opts.body ? JSON.parse(String(opts.body)) : null;
      seen.push({ url: String(url), headers: opts.headers || {}, body });
      if (String(url).endsWith("/models")) return ok({ data: [{ id: "m-openai" }] });
      if (String(url).startsWith("https://api.anthropic.test/v1/models")) return ok({ data: [{ id: "claude-x", display_name: "Claude X" }] });
      if (String(url).startsWith("https://gemini.test/v1beta/models?pageSize")) return ok({ models: [{ name: "models/gemini-x", displayName: "Gemini X" }] });
      if (String(url).endsWith("/chat/completions")) return ok({ choices: [{ message: { role: "assistant", content: "openai-reply" } }] });
      if (String(url).endsWith("/messages")) return ok({ content: [{ type: "text", text: "anthropic-reply" }] });
      if (String(url).includes(":generateContent")) return ok({ candidates: [{ content: { parts: [{ text: "gemini-reply" }] } }] });
      return fail(404, "unknown");
    };
    const openaiModels = await discoverUpstreamModels({ protocol: "openai", baseUrl: "https://openai.test", apiKey: "sk-openai-key", fetchImpl: protoFetch });
    expect(openaiModels).toEqual([{ id: "m-openai", displayName: "m-openai" }]);
    expect(seen.at(-1).url).toBe("https://openai.test/v1/models");
    expect(seen.at(-1).headers.Authorization).toBe("Bearer sk-openai-key");
    const anthropicModels = await discoverUpstreamModels({ protocol: "anthropic", baseUrl: "https://api.anthropic.test", apiKey: "sk-ant-key", fetchImpl: protoFetch });
    expect(anthropicModels).toEqual([{ id: "claude-x", displayName: "Claude X" }]);
    expect(seen.at(-1).url).toBe("https://api.anthropic.test/v1/models?limit=1000");
    expect(seen.at(-1).headers["x-api-key"]).toBe("sk-ant-key");
    const geminiModels = await discoverUpstreamModels({ protocol: "gemini", baseUrl: "https://gemini.test", apiKey: "gem-key", fetchImpl: protoFetch });
    expect(geminiModels).toEqual([{ id: "gemini-x", displayName: "Gemini X" }]);
    expect(seen.at(-1).url).toBe("https://gemini.test/v1beta/models?pageSize=1000&key=gem-key");

    const turns = [{ role: "user", content: "hello" }, { role: "assistant", content: "hi" }, { role: "user", content: "again" }];
    const image = { mimeType: "image/png", data: "aGVsbG8=" };
    const a = await chatUpstream({ protocol: "openai", baseUrl: "https://openai.test", apiKey: "sk-openai-key", model: "m-openai", system: "sys", turns, images: [image], fetchImpl: protoFetch });
    expect(a.text).toBe("openai-reply");
    expect(seen.at(-1).url).toBe("https://openai.test/v1/chat/completions");
    expect(seen.at(-1).body.messages[0]).toEqual({ role: "system", content: "sys" });
    expect(seen.at(-1).body.messages[3].content.at(-1).image_url.url).toBe("data:image/png;base64,aGVsbG8=");
    const b = await chatUpstream({ protocol: "anthropic", baseUrl: "https://api.anthropic.test/v1/messages", apiKey: "sk-ant-key", model: "claude-x", system: "sys", turns, images: [image], fetchImpl: protoFetch });
    expect(b.text).toBe("anthropic-reply");
    expect(seen.at(-1).url).toBe("https://api.anthropic.test/v1/messages");
    expect(seen.at(-1).headers["anthropic-version"]).toBe("2023-06-01");
    expect(seen.at(-1).body.system).toBe("sys");
    expect(seen.at(-1).body.messages[2].content.at(-1).source.data).toBe("aGVsbG8=");
    const c = await chatUpstream({ protocol: "gemini", baseUrl: "https://gemini.test", apiKey: "gem-key", model: "gemini-x", system: "sys", turns, images: [image], fetchImpl: protoFetch });
    expect(c.text).toBe("gemini-reply");
    expect(seen.at(-1).url).toBe("https://gemini.test/v1beta/models/gemini-x:generateContent?key=gem-key");
    expect(seen.at(-1).body.systemInstruction.parts[0].text).toBe("sys");
    expect(seen.at(-1).body.contents.map((m) => m.role)).toEqual(["user", "model", "user"]);
    expect(seen.at(-1).body.contents[2].parts.at(-1).inlineData.data).toBe("aGVsbG8=");

    let caught = null;
    try { await chatUpstream({ protocol: "openai", baseUrl: "https://openai.test", apiKey: "sk-openai-key", model: "m-openai", turns, fetchImpl: async () => fail(401, "bad key sk-openai-key") }); } catch (err) { caught = err; }
    expect(caught?.status).toBe(401);
    expect(caught.message).toContain("***");
    expect(caught.message).not.toContain("sk-openai-key");
  });
});
