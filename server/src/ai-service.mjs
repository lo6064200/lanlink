import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { runDshJob } from "../../shared/dsh-proc.mjs";
import { AiVault, apiKeyHint, validateApiKey } from "./ai-vault.mjs";
import { HttpError, now } from "./util.mjs";
import { hashPassword, hashToken, newToken } from "./security.mjs";
import { MOLI_VERSION } from "../../shared/moli-feature.mjs";

const SERVER_HOST = "server";
const RUN_TIMEOUT_MS = 660000;
const MAX_RUN_ERROR = 2000;
const MAX_PROMPT_HISTORY = 16000;
const MAX_GROUP_CHAIN = 8;

function text(value, max) { return String(value ?? "").trim().slice(0, max); }
function asBool(value) { return value === true || value === 1 || value === "1" || value === "true"; }
function readRow(db, key) { return db.query("SELECT value FROM settings WHERE key = ?").get(key)?.value; }
function putRow(db, key, value) {
  db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value));
}

function agentDto(row, opts = {}) {
  const dto = {
    id: row.id, userId: row.user_id, name: row.nickname, username: row.username || "",
    avatar: row.avatar || "", description: row.description || "", greeting: row.greeting || "",
    skills: row.skills || "",
    enabled: !!row.enabled, createdAt: row.created_at, updatedAt: row.updated_at,
  };
  if (opts.admin) dto.persona = row.persona || "";
  return dto;
}

function runDto(row) {
  if (!row) return null;
  return {
    id: row.id, conversationId: row.conversation_id, agentId: row.agent_id, userId: row.user_id,
    promptMessageId: row.prompt_message_id ?? null, status: row.status, detail: row.detail || "",
    error: row.error || "", hostId: row.host_id || "", createdAt: row.created_at,
    startedAt: row.started_at ?? null, finishedAt: row.finished_at ?? null, updatedAt: row.updated_at,
  };
}

function hostDto(row, online) {
  return {
    id: row.id, name: row.name, platform: row.platform || "", version: row.version || "",
    online: !!online, createdAt: row.created_at, lastSeenAt: row.last_seen_at || null,
  };
}

/** AI agent, credentials, host scheduling and persistent conversation service. */
export class AiService {
  constructor({ db, dataDir, vault, plugins, org, sendToUser, broadcast, sendToConversation, insertMessage, insertSystemMessage }) {
    this.db = db;
    this.dataDir = dataDir;
    this.vault = vault || new AiVault(dataDir);
    this.plugins = plugins || null;
    this.org = org || null;
    this.sendToUser = sendToUser;
    this.broadcast = broadcast;
    this.sendToConversation = sendToConversation;
    this.insertMessage = insertMessage;
    this.insertSystemMessage = insertSystemMessage;
    this.stopping = false;
    this.queue = [];
    this.activeRuns = new Set();
    this.activeConvs = new Set();
    this.hostBusy = new Map();
    this.hostConnections = new Map();
    this.waiting = new Map();
    this.workSeq = new Map();
    this._recoverStaleRuns();
  }

  _recoverStaleRuns() {
    try {
      this.db.query("UPDATE ai_runs SET status = 'failed', error = '服务已重启，本次运行已中断', finished_at = ?, updated_at = ? WHERE status IN ('queued','running')").run(now(), now());
    } catch {}
  }

  getSettings() {
    const db = this.db;
    return {
      enabled: readRow(db, "ai_enabled") !== "0",
      allowPersonalKeys: readRow(db, "ai_allow_personal_keys") !== "0",
      model: readRow(db, "ai_model") || "deepseek-flash",
      provider: readRow(db, "ai_provider") || "deepseek-official",
      baseUrl: readRow(db, "ai_api_base_url") || "",
      dshCommand: readRow(db, "ai_dsh_command") || "",
      dshEntry: readRow(db, "ai_dsh_entry") || "",
      dshProfile: readRow(db, "ai_dsh_profile") || "sdk-minimal",
      reasoningEffort: readRow(db, "ai_reasoning_effort") || "high",
    };
  }

  setSettings(input) {
    const db = this.db;
    if (input.enabled !== undefined) putRow(db, "ai_enabled", asBool(input.enabled) ? "1" : "0");
    if (input.allowPersonalKeys !== undefined) putRow(db, "ai_allow_personal_keys", asBool(input.allowPersonalKeys) ? "1" : "0");
    if (input.model !== undefined) {
      const model = text(input.model, 100);
      if (!model || !/^[A-Za-z0-9._:/-]+$/.test(model)) throw new HttpError(400, "模型名称格式不正确", "BAD_MODEL");
      putRow(db, "ai_model", model);
    }
    if (input.provider !== undefined) {
      const provider = text(input.provider, 100);
      if (!provider || !/^[A-Za-z0-9._:/-]+$/.test(provider)) throw new HttpError(400, "提供方名称格式不正确", "BAD_PROVIDER");
      putRow(db, "ai_provider", provider);
    }
    if (input.baseUrl !== undefined) {
      const value = text(input.baseUrl, 500);
      if (value) { let u; try { u = new URL(value); } catch { throw new HttpError(400, "API 地址不是有效 URL", "BAD_BASE_URL"); } if (!["http:", "https:"].includes(u.protocol)) throw new HttpError(400, "API 地址仅支持 http/https", "BAD_BASE_URL"); }
      putRow(db, "ai_api_base_url", value.replace(/\/+$/, ""));
    }
    if (input.dshCommand !== undefined) {
      const value = text(input.dshCommand, 1000);
      if (/[\r\n\0]/.test(value)) throw new HttpError(400, "DSH 运行时命令包含非法字符", "BAD_DSH_COMMAND");
      // Empty command selects the Node + DSH runtime bundled in the LANLink distributables.
      putRow(db, "ai_dsh_command", value);
    }
    if (input.dshEntry !== undefined) putRow(db, "ai_dsh_entry", text(input.dshEntry, 1500));
    if (input.dshProfile !== undefined) {
      const value = text(input.dshProfile, 100);
      if (!value || !/^[A-Za-z0-9._-]+$/.test(value)) throw new HttpError(400, "DSH profile 名称格式不正确", "BAD_DSH_PROFILE");
      putRow(db, "ai_dsh_profile", value);
    }
    if (input.reasoningEffort !== undefined) {
      const effort = text(input.reasoningEffort, 20);
      if (!["off", "low", "high", "max"].includes(effort)) throw new HttpError(400, "深度思考强度应为 off、low、high 或 max", "BAD_REASONING_EFFORT");
      putRow(db, "ai_reasoning_effort", effort);
    }
    this.broadcast?.({ type: "ai:update" });
    return this.getSettings();
  }

  _agentRows() {
    return this.db.query("SELECT a.*, u.nickname, u.username, u.avatar FROM ai_agents a JOIN users u ON u.id = a.user_id ORDER BY a.id").all();
  }
  _agentRow(id) { return this.db.query("SELECT a.*, u.nickname, u.username, u.avatar FROM ai_agents a JOIN users u ON u.id = a.user_id WHERE a.id = ?").get(id); }
  _agentByUserId(userId) { return this.db.query("SELECT a.*, u.nickname, u.username, u.avatar FROM ai_agents a JOIN users u ON u.id = a.user_id WHERE a.user_id = ?").get(userId); }
  listAgents(admin = false) {
    const hostIds = new Map(this.db.query("SELECT employee_agent_id, id FROM ai_hosts WHERE employee_agent_id IS NOT NULL").all().map((h) => [h.employee_agent_id, h.id]));
    return this._agentRows().map((r) => ({
      ...agentDto(r, { admin }),
      employeeHostId: hostIds.get(r.id) || null,
      employeeOnline: !!(hostIds.has(r.id) && this.hostConnections.has(hostIds.get(r.id))),
    }));
  }

  createAgent(input) {
    const db = this.db;
    const name = text(input.name, 40);
    if (!name) throw new HttpError(400, "请填写 AI 助手名称", "BAD_AGENT_NAME");
    const persona = text(input.persona, 8000);
    if (!persona) throw new HttpError(400, "请填写 AI 助手的人格设定", "BAD_PERSONA");
    const description = text(input.description, 1000);
    const greeting = text(input.greeting, 1000);
    const skills = text(input.skills, 12000);
    let username = "";
    for (let i = 0; i < 5; i++) {
      username = "ai_" + crypto.randomBytes(4).toString("hex");
      if (!db.query("SELECT 1 AS x FROM users WHERE username = ? COLLATE NOCASE").get(username)) break;
      username = "";
    }
    if (!username) throw new HttpError(500, "无法生成 AI 助手账号", "AGENT_USERNAME_FAILED");
    const ts = now();
    const userRes = db.query("INSERT INTO users (username, password_hash, nickname, signature, role, is_agent, created_at) VALUES (?, ?, ?, ?, 'member', 1, ?)").run(username, hashPassword(crypto.randomBytes(24).toString("hex")), name, description.slice(0, 200), ts);
    const agentRes = db.query("INSERT INTO ai_agents (user_id, description, persona, greeting, skills, enabled, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(Number(userRes.lastInsertRowid), description, persona, greeting, skills, input.enabled === false ? 0 : 1, input.createdBy || null, ts, ts);
    const created = this._agentRow(Number(agentRes.lastInsertRowid));
    this.broadcast?.({ type: "ai:update" });
    return agentDto(created, { admin: true });
  }

  updateAgent(id, input) {
    const db = this.db;
    const row = this._agentRow(id);
    if (!row) throw new HttpError(404, "AI 助手不存在", "AGENT_NOT_FOUND");
    const name = input.name !== undefined ? text(input.name, 40) : row.nickname;
    if (!name) throw new HttpError(400, "请填写 AI 助手名称", "BAD_AGENT_NAME");
    const persona = input.persona !== undefined ? text(input.persona, 8000) : row.persona;
    if (!persona) throw new HttpError(400, "请填写 AI 助手的人格设定", "BAD_PERSONA");
    const description = input.description !== undefined ? text(input.description, 1000) : row.description;
    const greeting = input.greeting !== undefined ? text(input.greeting, 1000) : row.greeting;
    const skills = input.skills !== undefined ? text(input.skills, 12000) : (row.skills || "");
    const enabled = input.enabled !== undefined ? (asBool(input.enabled) ? 1 : 0) : row.enabled;
    const ts = now();
    db.query("UPDATE ai_agents SET description = ?, persona = ?, greeting = ?, skills = ?, enabled = ?, updated_at = ? WHERE id = ?").run(description, persona, greeting, skills, enabled, ts, id);
    db.query("UPDATE users SET nickname = ?, signature = ? WHERE id = ?").run(name, description.slice(0, 200), row.user_id);
    this.broadcast?.({ type: "ai:update" });
    this.broadcast?.({ type: "user:update", user: { id: row.user_id, nickname: name, signature: description.slice(0, 200) } });
    return agentDto(this._agentRow(id), { admin: true });
  }

  _credential(userId) { return this.db.query("SELECT * FROM ai_credentials WHERE user_id = ?").get(userId) || null; }
  _companyCredential() { return this._credential(0); }
  _decryptSafe(enc) { try { return this.vault.decrypt(enc || ""); } catch { return ""; } }

  companyKeyStatus() {
    const row = this._companyCredential();
    return { set: !!(row && row.company_key_enc), hint: row?.company_key_hint || "", updatedAt: row?.company_key_updated_at || null };
  }
  personalKeyStatus(userId) {
    const row = this._credential(userId);
    return { set: !!(row && row.personal_key_enc), hint: row?.personal_key_hint || "", updatedAt: row?.personal_key_updated_at || null };
  }

  setCompanyKey(adminId, value) {
    const db = this.db;
    const key = value === null || value === undefined ? "" : validateApiKey(value);
    if (key === null) throw new HttpError(400, "API key 格式不正确（8–512 位，不能含空白）", "BAD_API_KEY");
    const ts = now();
    if (!key) {
      db.query("UPDATE ai_credentials SET company_key_enc = '', company_key_hint = '', company_key_updated_at = ?, company_key_updated_by = ? WHERE user_id = 0").run(ts, adminId || null);
    } else {
      db.query("INSERT INTO ai_credentials (user_id, company_key_enc, company_key_hint, company_key_updated_at, company_key_updated_by) VALUES (0, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET company_key_enc = excluded.company_key_enc, company_key_hint = excluded.company_key_hint, company_key_updated_at = excluded.company_key_updated_at, company_key_updated_by = excluded.company_key_updated_by").run(this.vault.encrypt(key), apiKeyHint(key), ts, adminId || null);
    }
    this.broadcast?.({ type: "ai:update" });
    return this.companyKeyStatus();
  }

  setPersonalKey(userId, value) {
    const db = this.db;
    const settings = this.getSettings();
    if (!settings.allowPersonalKeys) throw new HttpError(403, "管理员未开放个人 API key", "PERSONAL_KEY_DISABLED");
    const key = value === null || value === undefined ? "" : validateApiKey(value);
    if (key === null) throw new HttpError(400, "API key 格式不正确（8–512 位，不能含空白）", "BAD_API_KEY");
    const ts = now();
    if (!key) {
      db.query("UPDATE ai_credentials SET personal_key_enc = '', personal_key_hint = '', personal_key_updated_at = ? WHERE user_id = ?").run(ts, userId);
    } else {
      db.query("INSERT INTO ai_credentials (user_id, personal_key_enc, personal_key_hint, personal_key_updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET personal_key_enc = excluded.personal_key_enc, personal_key_hint = excluded.personal_key_hint, personal_key_updated_at = excluded.personal_key_updated_at").run(userId, this.vault.encrypt(key), apiKeyHint(key), ts);
    }
    this.sendToUser?.(userId, { type: "ai:update" });
    return this.personalKeyStatus(userId);
  }

  resolveCredential(userId) {
    const settings = this.getSettings();
    const company = this._decryptSafe(this._companyCredential()?.company_key_enc);
    const own = this._credential(userId);
    const personal = settings.allowPersonalKeys ? this._decryptSafe(own?.personal_key_enc) : "";
    const prefer = own?.prefer === "personal" ? "personal" : "company";
    if (prefer === "personal") {
      if (personal) return { apiKey: personal, source: "personal" };
      if (company) return { apiKey: company, source: "company" };
    } else {
      if (company) return { apiKey: company, source: "company" };
      if (personal) return { apiKey: personal, source: "personal" };
    }
    return null;
  }

  statusFor(userId) {
    const settings = this.getSettings();
    const own = this._credential(userId);
    const pref = this.db.query("SELECT host_id FROM ai_user_prefs WHERE user_id = ?").get(userId);
    return {
      enabled: settings.enabled, allowPersonalKeys: settings.allowPersonalKeys,
      model: settings.model, provider: settings.provider,
      hasCompanyKey: this.companyKeyStatus().set,
      companyKey: this.companyKeyStatus(), personalKey: this.personalKeyStatus(userId),
      prefer: own?.prefer === "personal" ? "personal" : "company",
      selectedHostId: pref?.host_id || "", hosts: this.listHosts(userId),
      reasoningEffort: settings.reasoningEffort,
      capabilities: { images: true, webSearch: true, deepThinking: true, bundledRuntime: !settings.dshCommand },
      serverHost: { id: SERVER_HOST, name: settings.dshCommand ? "服务器内置" : "服务器内置 DSH", online: true, platform: "server", version: "" },
      agents: this.listAgents(false).filter((a) => a.enabled),
    };
  }

  setPreference(userId, input) {
    const db = this.db;
    const ts = now();
    if (input.prefer !== undefined) {
      if (!["company", "personal"].includes(input.prefer)) throw new HttpError(400, "优先密钥设置不正确", "BAD_PREFER");
      const cur = this._credential(userId);
      if (cur) db.query("UPDATE ai_credentials SET prefer = ? WHERE user_id = ?").run(input.prefer, userId);
      else db.query("INSERT INTO ai_credentials (user_id, prefer) VALUES (?, ?)").run(userId, input.prefer);
    }
    if (input.hostId !== undefined) {
      const hostId = text(input.hostId, 100);
      if (hostId && hostId !== SERVER_HOST) {
        const h = db.query("SELECT id FROM ai_hosts WHERE id = ? AND user_id = ?").get(hostId, userId);
        if (!h) throw new HttpError(400, "所选 AI 主机不存在", "BAD_HOST");
      }
      db.query("INSERT INTO ai_user_prefs (user_id, host_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET host_id = excluded.host_id, updated_at = excluded.updated_at").run(userId, hostId, ts);
    }
    this.sendToUser?.(userId, { type: "ai:update" });
    return this.statusFor(userId);
  }

  listHosts(userId) {
    const rows = this.db.query("SELECT * FROM ai_hosts WHERE user_id = ? ORDER BY created_at").all(userId);
    const agents = new Map(this._agentRows().map((a) => [a.id, a]));
    return rows.map((r) => ({
      ...hostDto(r, this.hostConnections.has(r.id)),
      employeeAgentId: r.employee_agent_id || null,
      employeeName: r.employee_agent_id ? agents.get(r.employee_agent_id)?.nickname || "" : "",
    }));
  }

  listAdminHosts() {
    const rows = this.db.query("SELECT h.*, u.username AS owner_username, u.nickname AS owner_name FROM ai_hosts h JOIN users u ON u.id = h.user_id ORDER BY h.created_at DESC").all();
    const agents = new Map(this._agentRows().map((a) => [a.id, a]));
    return rows.map((r) => ({
      ...hostDto(r, this.hostConnections.has(r.id)),
      userId: r.user_id, ownerUsername: r.owner_username || "", ownerName: r.owner_name || "",
      employeeAgentId: r.employee_agent_id || null,
      employeeName: r.employee_agent_id ? agents.get(r.employee_agent_id)?.nickname || "" : "",
    }));
  }

  _employeeHostForAgent(agentId) {
    return this.db.query("SELECT * FROM ai_hosts WHERE employee_agent_id = ?").get(agentId) || null;
  }

  _employeeHostAvailable(agentId) {
    const host = this._employeeHostForAgent(agentId);
    if (!host) return true;
    const c = this.hostConnections.get(host.id);
    return !!(c && c.userId === host.user_id);
  }

  employeeHostForUser(userId) {
    const row = this.db.query("SELECT h.id, h.employee_agent_id FROM ai_hosts h JOIN ai_agents a ON a.id = h.employee_agent_id WHERE a.user_id = ?").get(userId);
    if (!row) return null;
    return { agentId: row.employee_agent_id, hostId: row.id, online: this.hostConnections.has(row.id) };
  }

  bindEmployeeHost(hostId, input = {}) {
    const db = this.db;
    const host = db.query("SELECT * FROM ai_hosts WHERE id = ?").get(hostId);
    if (!host) throw new HttpError(404, "AI 主机不存在", "HOST_NOT_FOUND");
    if (host.employee_agent_id) return this.updateEmployeeHost(hostId, input);
    const name = text(input.name, 40);
    if (!name) throw new HttpError(400, "请填写员工 Agent 名称", "BAD_AGENT_NAME");
    const persona = text(input.persona, 8000);
    if (!persona) throw new HttpError(400, "请填写员工 Agent 的岗位人格与职责", "BAD_PERSONA");
    const agent = this.createAgent({
      name, persona, skills: text(input.skills, 12000), description: text(input.description, 1000),
      greeting: text(input.greeting, 1000), enabled: input.enabled !== false, createdBy: input.createdBy || null,
    });
    db.query("UPDATE ai_hosts SET employee_agent_id = ? WHERE id = ?").run(agent.id, hostId);
    this.broadcast?.({ type: "ai:update" });
    this.broadcast?.({ type: "directory:update" });
    this.pump();
    return { host: this.listAdminHosts().find((h) => h.id === hostId) || null, agent };
  }

  updateEmployeeHost(hostId, input = {}) {
    const host = this.db.query("SELECT * FROM ai_hosts WHERE id = ?").get(hostId);
    if (!host) throw new HttpError(404, "AI 主机不存在", "HOST_NOT_FOUND");
    if (!host.employee_agent_id) throw new HttpError(400, "该主机尚未绑定员工 Agent", "EMPLOYEE_NOT_BOUND");
    const agent = this._agentRow(host.employee_agent_id);
    if (!agent) throw new HttpError(404, "员工 Agent 不存在", "AGENT_NOT_FOUND");
    const patch = {};
    for (const key of ["name", "persona", "skills", "description", "greeting", "enabled"]) {
      if (input[key] !== undefined) patch[key] = input[key];
    }
    const updated = this.updateAgent(agent.id, patch);
    this.broadcast?.({ type: "directory:update" });
    return { host: this.listAdminHosts().find((h) => h.id === hostId) || null, agent: updated };
  }

  unbindEmployeeHost(hostId) {
    const host = this.db.query("SELECT * FROM ai_hosts WHERE id = ?").get(hostId);
    if (!host) throw new HttpError(404, "AI 主机不存在", "HOST_NOT_FOUND");
    if (!host.employee_agent_id) return { ok: true, host: this.listAdminHosts().find((h) => h.id === hostId) || null };
    this.db.query("UPDATE ai_hosts SET employee_agent_id = NULL WHERE id = ?").run(hostId);
    this.updateAgent(host.employee_agent_id, { enabled: false });
    this.broadcast?.({ type: "directory:update" });
    this.pump();
    return { ok: true, host: this.listAdminHosts().find((h) => h.id === hostId) || null };
  }
  registerHost(userId, input) {
    const db = this.db;
    const count = db.query("SELECT COUNT(*) AS n FROM ai_hosts WHERE user_id = ?").get(userId).n;
    if (count >= 20) throw new HttpError(400, "最多注册 20 个 AI 主机", "TOO_MANY_HOSTS");
    const name = text(input.name, 60) || "我的设备";
    const id = crypto.randomUUID();
    const token = newToken();
    const ts = now();
    db.query("INSERT INTO ai_hosts (id, user_id, name, token_hash, platform, version, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, userId, name, hashToken(token), text(input.platform, 40), text(input.version, 40), ts, null);
    this.sendToUser?.(userId, { type: "ai:update" });
    return { host: hostDto(db.query("SELECT * FROM ai_hosts WHERE id = ?").get(id), false), token };
  }
  deleteHost(userId, id) {
    const h = this.db.query("SELECT * FROM ai_hosts WHERE id = ? AND user_id = ?").get(id, userId);
    if (!h) throw new HttpError(404, "AI 主机不存在", "HOST_NOT_FOUND");
    const conn = this.hostConnections.get(id);
    try { conn?.ws?.close(4001, "host removed"); } catch {}
    this.db.query("DELETE FROM ai_hosts WHERE id = ?").run(id);
    if (h.employee_agent_id) {
      this.db.query("UPDATE ai_agents SET enabled = 0, updated_at = ? WHERE id = ?").run(now(), h.employee_agent_id);
      this.broadcast?.({ type: "ai:update" });
      this.broadcast?.({ type: "directory:update" });
    }
    this.db.query("UPDATE ai_user_prefs SET host_id = '', updated_at = ? WHERE user_id = ? AND host_id = ?").run(now(), userId, id);
    this.sendToUser?.(userId, { type: "ai:update" });
    return { ok: true };
  }

  hostConnected(ws, host) {
    const old = this.hostConnections.get(host.id);
    if (old && old.ws !== ws) { try { old.ws.close(4001, "replaced by a newer connection"); } catch {} }
    this.hostConnections.set(host.id, { ws, userId: host.user_id, capabilities: [], clientVersion: "", platform: "", arch: "", moliTarget: "" });
    this.db.query("UPDATE ai_hosts SET last_seen_at = ? WHERE id = ?").run(now(), host.id);
    try { ws.send(JSON.stringify({ type: "host:welcome", hostId: host.id, serverTime: now() })); } catch {}
    this.notifyUser(host.user_id);
    this.broadcast?.({ type: "directory:update" });
    this.pump();
  }

  notifyUser(userId) { this.sendToUser?.(userId, { type: "ai:update" }); }

  hostMessage(ws, msg) {
    const host = [...this.hostConnections.entries()].find(([, c]) => c.ws === ws);
    if (!host) return;
    const [hostId] = host;
    if (msg.type === "host:hello") {
      // Capabilities are advertised by the host after the WebSocket opens.
      // They are connection-local (never persisted for another connection).
      const conn = this.hostConnections.get(hostId);
      if (conn && conn.ws === ws) {
        conn.capabilities = Array.isArray(msg.capabilities) ? msg.capabilities.map((v) => String(v).slice(0, 60)).slice(0, 30) : [];
        conn.clientVersion = text(msg.clientVersion, 40);
        conn.platform = text(msg.platform, 30);
        conn.arch = text(msg.arch, 30);
        conn.moliTarget = text(msg.moliTarget, 30);
      }
      return;
    }
    if (msg.type === "host:ping") { try { ws.send(JSON.stringify({ type: "host:pong", time: now() })); } catch {} return; }
    if (msg.type === "host:progress") {
      const runId = Number(msg.runId);
      const wait = this.waiting.get(runId);
      if (!wait || wait.ws !== ws || wait.hostId !== hostId || !msg.item) return;
      this._recordWork(runId, msg.item);
      return;
    }
    if (msg.type !== "host:result") return;
    const runId = Number(msg.runId);
    const wait = this.waiting.get(runId);
    if (!wait || wait.ws !== ws || wait.hostId !== hostId) return;
    clearTimeout(wait.timer);
    this.waiting.delete(runId);
    if (msg.ok) this._finishSuccess(runId, hostId, msg.result || {});
    else this._failRun(runId, hostId, new Error(String(msg.error?.message || msg.error || "AI 主机执行失败")));
    this._release(runId, hostId);
  }

  hostDisconnected(ws) {
    let hostId = null;
    for (const [id, c] of this.hostConnections) if (c.ws === ws) { hostId = id; break; }
    if (!hostId) return;
    const conn = this.hostConnections.get(hostId);
    this.hostConnections.delete(hostId);
    this.notifyUser(conn.userId);
    this.broadcast?.({ type: "directory:update" });
    for (const [runId, wait] of [...this.waiting]) {
      if (wait.ws !== ws) continue;
      clearTimeout(wait.timer);
      this.waiting.delete(runId);
      this._failRun(runId, hostId, new Error("AI 工作主机已离线，请让该设备重新上线或切换主机"));
      this._release(runId, hostId);
    }
    this.pump();
  }

  closeHostsForUser(userId, reason = "logout") {
    for (const [id, c] of [...this.hostConnections]) {
      if (c.userId !== userId) continue;
      try { c.ws.close(4002, reason); } catch {}
    }
  }

  _onlineHostsForUser(userId) {
    const out = [];
    for (const [id, c] of this.hostConnections) {
      if (c.userId !== userId) continue;
      const row = this.db.query("SELECT * FROM ai_hosts WHERE id = ?").get(id);
      if (row) out.push({ id, row });
    }
    out.sort((a, b) => (b.row.last_seen_at || 0) - (a.row.last_seen_at || 0));
    return out;
  }

  _chooseHost(run) {
    // A host bound as an employee Agent is dedicated to that employee. Its
    // owner's personal host preference or the server fallback must never move
    // the employee's work onto another computer.
    const employeeHost = this._employeeHostForAgent(run.agent_id);
    if (employeeHost) {
      const conn = this.hostConnections.get(employeeHost.id);
      if (!conn || conn.userId !== employeeHost.user_id) return null;
      return this.hostBusy.has(employeeHost.id) ? null : employeeHost.id;
    }
    // Server plugins contain local code/prompt files that an independent host
    // cannot read. Run such conversations on the server only; if it is busy,
    // return null so the run waits in the queue instead of losing its plugins.
    if (this.plugins?.hasForUser(run.user_id)) return this.hostBusy.has(SERVER_HOST) ? null : SERVER_HOST;
    const settings = this.getSettings();
    const prefRow = this.db.query("SELECT host_id FROM ai_user_prefs WHERE user_id = ?").get(run.user_id);
    const pref = prefRow?.host_id || "";
    if (pref === SERVER_HOST) return this.hostBusy.has(SERVER_HOST) ? null : SERVER_HOST;
    if (pref) {
      const c = this.hostConnections.get(pref);
      if (!c || c.userId !== run.user_id) return null;
      return this.hostBusy.has(pref) ? null : pref;
    }
    for (const h of this._onlineHostsForUser(run.user_id)) {
      if (!this.hostBusy.has(h.id)) return h.id;
    }
    // The server host uses the embedded DSH bundle unless a custom command overrides it.
    if (!this.hostBusy.has(SERVER_HOST)) return SERVER_HOST;
    return null;
  }

  _buildHistory(run, agent) {
    const rows = this.db.query("SELECT m.content, m.sender_id, u.nickname, u.is_agent FROM messages m LEFT JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = ? AND m.id < ? AND m.revoked_at IS NULL AND m.type = 'text' AND m.sender_id IS NOT NULL ORDER BY m.id DESC LIMIT 24").all(run.conversation_id, run.prompt_message_id || 0).reverse();
    const lines = rows.map((r) => "[" + (r.is_agent ? "AI" : "用户") + "] " + (r.nickname || "") + ": " + String(r.content || "").slice(0, 2000));
    let out = lines.join("\n");
    if (out.length > MAX_PROMPT_HISTORY) out = out.slice(-MAX_PROMPT_HISTORY);
    return out;
  }

  _imagesForPrompt(promptRow) {
    if (!promptRow || promptRow.type !== "image") return { images: [], error: "" };
    const attachmentId = promptRow.file_id ?? promptRow.fileId;
    if (!attachmentId) return { images: [], error: "图片附件不存在，请重新上传。" };
    const file = this.db.query("SELECT * FROM files WHERE id = ?").get(attachmentId);
    if (!file) return { images: [], error: "图片附件不存在，请重新上传。" };
    let mime = String(file.mime || "").toLowerCase();
    if (mime === "image/jpg") mime = "image/jpeg";
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mime)) return { images: [], error: "AI 助手目前仅支持 PNG、JPEG、WebP 或 GIF 图片。" };
    if (Number(file.size || 0) > 12 * 1024 * 1024) return { images: [], error: "图片过大，AI 助手目前支持 12 MB 以内的图片。" };
    try {
      const data = fs.readFileSync(path.join(this.dataDir, "uploads", file.storage_name));
      if (!data.length || data.length > 12 * 1024 * 1024) return { images: [], error: "图片为空或超过大小限制。" };
      return { images: [{ type: "image", data: data.toString("base64"), mimeType: mime, name: String(file.name || "image").slice(0, 120) }], error: "" };
    } catch { return { images: [], error: "读取图片附件失败。" }; }
  }

  _buildJob(run, hostId, credential) {
    const settings = this.getSettings();
    // Skill prompts and host features apply to both the built-in host and the
    // bound employee's computer. Only the built-in host receives server-local
    // plugin files; a remote host materializes its own trusted feature files.
    const pluginCtx = this.plugins
      ? this.plugins.runContextForUser(run.user_id)
      : { patchPaths: [], moduleDirs: [], skillPrompt: "", hostFeatures: [] };
    const hostFeatures = Array.isArray(pluginCtx.hostFeatures) ? pluginCtx.hostFeatures : [];
    const pluginPatchPaths = hostId === SERVER_HOST ? pluginCtx.patchPaths : [];
    const pluginModuleDirs = hostId === SERVER_HOST ? pluginCtx.moduleDirs : [];
    const agent = this._agentByUserId(this.db.query("SELECT sender_id FROM messages WHERE id = ?").get(run.prompt_message_id)?.sender_id || 0) || this._agentRow(run.agent_id);
    const promptRow = this.db.query("SELECT * FROM messages WHERE id = ?").get(run.prompt_message_id);
    const agentRow = this._agentRow(run.agent_id);
    const conv = this.db.query("SELECT * FROM conversations WHERE id = ?").get(run.conversation_id);
    const isGroup = conv?.type === "group";
    // Group conversations are shared by several employees. Use the shared
    // transcript each time so every employee sees the latest group messages;
    // direct chats keep their private resumable DSH session.
    const session = isGroup ? null : this.db.query("SELECT * FROM ai_sessions WHERE conversation_id = ?").get(run.conversation_id);
    const resume = !isGroup && !!(session && session.dsh_session_id && session.host_id === hostId);
    let skillPrompt = pluginCtx.skillPrompt || "";
    if (agentRow.skills) skillPrompt += "\n\n【岗位技能与工作规范】\n" + agentRow.skills;
    const agentPosition = this.org?.positionOfUser(agentRow.user_id);
    if (agentPosition) {
      skillPrompt += "\n\n【组织职位】你是「" + agentPosition.name + "」（职级 " + agentPosition.rank + "）。";
      if (agentPosition.canManage) {
        const subs = this.org.subordinatesForAgent(agentRow.user_id);
        skillPrompt += "\n你拥有向下管理权限。你的下级 Agent 员工：" + (subs.length ? subs.map((s) => s.nickname + (s.position_name ? "（" + s.position_name + "）" : "")).join("、") : "（暂无）") + "。你可以用 @昵称 给下级员工派活、要求其汇报；不得越级指挥同级或上级。";
        skillPrompt += this._subordinateWorkContext(agentRow);
      } else skillPrompt += "\n这是非管理岗位，请专注于本职工作。";
    }
    if (isGroup) skillPrompt += "\n\n" + this._groupContext(conv, agentRow);
    let prompt = String(promptRow?.content || "");
    if (isGroup && promptRow?.sender_id) {
      const sender = this.db.query("SELECT nickname FROM users WHERE id = ?").get(promptRow.sender_id);
      prompt = "【群聊消息】" + (sender?.nickname || "成员") + "：\n" + prompt;
    }
    const hostRow = hostId === SERVER_HOST ? null : this.db.query("SELECT * FROM ai_hosts WHERE id = ?").get(hostId);
    const jobUserId = hostRow && hostRow.employee_agent_id === run.agent_id ? hostRow.user_id : run.user_id;
    return {
      runId: run.id, conversationId: run.conversation_id, agentId: run.agent_id, userId: jobUserId,
      prompt, history: this._buildHistory(run, agentRow),
      resume, dshSessionId: resume ? session.dsh_session_id : "", newSessionId: crypto.randomUUID(),
      persona: agentRow.persona, description: agentRow.description, agentName: agentRow.nickname,
      agentUserId: agentRow.user_id,
      runtime: { command: settings.dshCommand, entry: settings.dshEntry, profile: settings.dshProfile },
      provider: settings.provider, model: settings.model, apiBaseUrl: settings.baseUrl,
      images: this._imagesForPrompt(promptRow).images,
      reasoningEffort: settings.reasoningEffort,
      timeoutMs: RUN_TIMEOUT_MS - 60000, apiKey: credential.apiKey, apiKeySource: credential.source,
      pluginPatchPaths, pluginModuleDirs, hostFeatures, skillPrompt,
    };
  }

  _groupContext(conv, agentRow) {
    const members = this.db.query("SELECT u.nickname, u.is_agent FROM conversation_members cm JOIN users u ON u.id = cm.user_id WHERE cm.conversation_id = ? ORDER BY u.is_agent, cm.joined_at, u.id").all(conv.id);
    const names = members.map((m) => m.nickname + (m.is_agent ? "（Agent 员工）" : "（同事）")).join("、");
    return "【群聊协作规则】\n你正在 LANLink 群聊「" + String(conv.name || "未命名群聊") + "」中与同事和 Agent 员工协作。\n群成员：" + names + "。\n请像真实的团队成员一样简洁回复，只处理与你岗位相关的工作。需要某位成员接续时，在回复正文中写 @昵称；被 @ 的员工 Agent 会自动收到你的消息。不要 @ 自己，也不要反复 @ 没有新信息的成员。";
  }

  /** Give agent supervisors the same subordinate work ledger human managers can open. */
  _subordinateWorkContext(agentRow) {
    const subs = this.org?.subordinatesForAgent(agentRow.user_id) || [];
    if (!subs.length) return "\n【下级员工最近工作记录】暂无下级员工。";
    const ids = subs.map((s) => s.agent_id);
    const rows = this.db.query("SELECT e.*, u.nickname FROM ai_work_events e JOIN ai_agents a ON a.id = e.agent_id JOIN users u ON u.id = a.user_id WHERE e.agent_id IN (" + ids.map(() => "?").join(",") + ") ORDER BY e.id DESC LIMIT 24").all(...ids).reverse();
    if (!rows.length) return "\n【下级员工最近工作记录】暂无工作记录。";
    const labels = { thinking: "思考", text: "正文", tool_call: "调用工具", tool_result: "工具结果", status: "状态" };
    let out = "\n【下级员工最近工作记录】\n以下是下级员工最近的工作记录（含思考、工具调用与结果）。你可以据此验收、追问或安排下一步，但不要凭空编造未记录的内容。\n";
    for (const row of rows) {
      out += "- " + (row.nickname || "员工") + " · " + (labels[row.kind] || row.kind) + "：" + String(row.content || "").replace(/\s+/g, " ").slice(0, 500) + "\n";
    }
    return out.length > 6000 ? out.slice(0, 6000) + "\n…（工作记录过长，已截断）" : out;
  }

  _emitRun(runId) {
    const row = this.db.query("SELECT * FROM ai_runs WHERE id = ?").get(runId);
    if (row) this.sendToConversation?.(row.conversation_id, { type: "ai:run", run: runDto(row) });
  }

  latestRun(conversationId) {
    const row = this.db.query("SELECT * FROM ai_runs WHERE conversation_id = ? ORDER BY id DESC LIMIT 1").get(conversationId);
    return row ? runDto(row) : null;
  }

  _workDto(row) {
    return { id: row.id, runId: row.run_id, conversationId: row.conversation_id, agentId: row.agent_id, seq: row.seq, kind: row.kind, content: row.content || "", createdAt: row.created_at };
  }

  _recordWork(runId, item) {
    if (!item || typeof item !== "object") return null;
    const kind = String(item.kind || "").slice(0, 30);
    if (!["thinking", "text", "tool_call", "tool_result", "status"].includes(kind)) return null;
    const content = String(item.content || "").replace(/\u0000/g, "").trim().slice(0, 6000);
    if (!content) return null;
    const run = this.db.query("SELECT id, conversation_id, agent_id FROM ai_runs WHERE id = ?").get(runId);
    if (!run) return null;
    let seq = this.workSeq.get(runId);
    if (!seq) seq = Number(this.db.query("SELECT COALESCE(MAX(seq), 0) AS n FROM ai_work_events WHERE run_id = ?").get(runId)?.n || 0);
    seq += 1; this.workSeq.set(runId, seq);
    const res = this.db.query("INSERT INTO ai_work_events (run_id, conversation_id, agent_id, seq, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(runId, run.conversation_id, run.agent_id, seq, kind, content, now());
    const event = this._workDto(this.db.query("SELECT * FROM ai_work_events WHERE id = ?").get(Number(res.lastInsertRowid)));
    this.sendToConversation?.(run.conversation_id, { type: "ai:work", event });
    this._notifyWorkControllers(event);
    return event;
  }

  /** Managers may not be members of the conversation, yet must still see live work. */
  _notifyWorkControllers(event) {
    if (!event || !this.sendToUser) return;
    let rows = [];
    try {
      rows = this.db.query("SELECT u.id, u.role, u.position_id FROM users u WHERE u.banned = 0 AND u.is_agent = 0 AND (u.role = 'admin' OR u.position_id IS NOT NULL)").all();
    } catch { return; }
    for (const row of rows) {
      if (row.role === "admin" || this.org?.canManageAgent(row.id, event.agentId)) {
        try { this.sendToUser(row.id, { type: "ai:work", event }); } catch {}
      }
    }
  }

  _workSnapshot(whereSql, args, limit = 200) {
    const n = Math.max(1, Math.min(1000, Number(limit) || 200));
    const runs = this.db.query("SELECT * FROM ai_runs WHERE " + whereSql + " ORDER BY id DESC LIMIT 8").all(...args).map(runDto);
    const ids = runs.map((r) => r.id);
    let events = [];
    if (ids.length) events = this.db.query("SELECT * FROM ai_work_events WHERE run_id IN (" + ids.map(() => "?").join(",") + ") ORDER BY id DESC LIMIT ?").all(...ids, n).reverse().map((r) => this._workDto(r));
    return { runs, events, latestRun: runs[0] || null };
  }

  workForConversation(conversationId, opts = {}) { return this._workSnapshot("conversation_id = ?", [conversationId], opts.limit); }
  workForAgent(agentId, opts = {}) {
    const agent = this.db.query("SELECT a.*, u.nickname, u.username, u.avatar FROM ai_agents a JOIN users u ON u.id = a.user_id WHERE a.id = ?").get(agentId);
    if (!agent) throw new HttpError(404, "员工 Agent 不存在", "NOT_FOUND");
    const snap = this._workSnapshot("agent_id = ?", [agentId], opts.limit);
    return { agent: { ...agentDto(agent, { admin: true }), position: this.org?.positionOfUser(agent.user_id) || null, employeeHostId: this._employeeHostForAgent(agent.id)?.id || null, online: this._employeeHostAvailable(agent.id) }, ...snap };
  }

  _groupAgentRows(conversationId) {
    return this.db.query("SELECT a.*, u.nickname, u.username, u.avatar FROM conversation_members cm JOIN ai_agents a ON a.user_id = cm.user_id JOIN users u ON u.id = a.user_id WHERE cm.conversation_id = ? ORDER BY a.id").all(conversationId);
  }

  _mentionedAgents(conversationId, content, mentions, excludeUserId = 0) {
    const body = String(content || "");
    const ids = new Set((Array.isArray(mentions) ? mentions : []).map((v) => Number(v)).filter(Boolean));
    const everyone = /@(?:全体|所有)(?:Agent|agent|AI|ai)/.test(body);
    let result = this._groupAgentRows(conversationId).filter((a) => {
      if (!a.enabled || a.user_id === excludeUserId) return false;
      if (everyone || ids.has(a.user_id)) return true;
      if (a.nickname && body.includes("@" + a.nickname)) return true;
      if (a.username && body.includes("@" + a.username)) return true;
      return false;
    });
    // An Agent employee holding a management position may only assign work to
    // lower-ranked Agent employees. Ordinary agents keep the v1.5 peer rules.
    const sender = excludeUserId ? this.db.query("SELECT is_agent FROM users WHERE id = ?").get(excludeUserId) : null;
    if (sender?.is_agent && this.org?.positionOfUser(excludeUserId)) {
      result = result.filter((a) => this.org.canAgentManageAgent(excludeUserId, a.user_id));
    }
    return result;
  }

  _groupChainCount(conversationId, promptMessageId) {
    const lastHuman = this.db.query("SELECT MAX(m.id) AS id FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = ? AND m.revoked_at IS NULL AND u.is_agent = 0 AND m.id <= ?").get(conversationId, promptMessageId);
    return this.db.query("SELECT COUNT(*) AS n FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = ? AND m.revoked_at IS NULL AND u.is_agent = 1 AND m.id > ? AND m.id <= ?").get(conversationId, Number(lastHuman?.id || 0), promptMessageId).n;
  }

  _queuedGroupRuns(conversationId) {
    return this.db.query("SELECT COUNT(*) AS n FROM ai_runs WHERE conversation_id = ? AND status IN ('queued','running')").get(conversationId).n;
  }

  _dispatchGroupAgents(conversationId, message) {
    // Messages sent over HTTP/WS are hydrated DTOs (senderId), while rows read
    // from SQLite use sender_id. Without normalizing, an agent's own reply
    // would look like an anonymous sender and bypass hierarchy filtering.
    const senderUserId = Number(message.senderId ?? message.sender_id ?? message.sender?.id ?? 0) || 0;
    const agents = this._mentionedAgents(conversationId, message.content, message.mentions, senderUserId);
    if (!agents.length) return;
    const settings = this.getSettings();
    if (!settings.enabled) { this.insertSystemMessage(conversationId, "管理员已停用 AI 助手功能。"); return; }
    if (message.type !== "text" && message.type !== "image") { this.insertSystemMessage(conversationId, "员工 Agent 目前仅支持文字和图片消息，请用文字描述任务或发送图片。"); return; }
    if (message.type === "image") {
      const checked = this._imagesForPrompt(message);
      if (checked.error) { this.insertSystemMessage(conversationId, checked.error); return; }
    }
    const latestHuman = this.db.query("SELECT m.sender_id FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = ? AND m.revoked_at IS NULL AND u.is_agent = 0 ORDER BY m.id DESC LIMIT 1").get(conversationId);
    const runUserId = Number(latestHuman?.sender_id || senderUserId || 0);
    let warned = false;
    for (const agent of agents) {
      if (!this._employeeHostAvailable(agent.id)) {
        this.insertSystemMessage(conversationId, "员工 Agent「" + agent.nickname + "」的电脑当前离线，暂时无法接单。请该电脑登录并保持 LANLink 桌面客户端运行。");
        continue;
      }
      const pending = this.db.query("SELECT id FROM ai_runs WHERE conversation_id = ? AND agent_id = ? AND status IN ('queued','running') LIMIT 1").get(conversationId, agent.id);
      if (pending) continue;
      if (this._groupChainCount(conversationId, message.id) + this._queuedGroupRuns(conversationId) >= MAX_GROUP_CHAIN) {
        if (!warned) {
          warned = true;
          this.insertSystemMessage(conversationId, "本群连续自动协作已达上限（" + MAX_GROUP_CHAIN + " 条），请成员发送新消息后再继续。");
        }
        break;
      }
      const ts = now();
      const ins = this.db.query("INSERT INTO ai_runs (conversation_id, agent_id, user_id, prompt_message_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)").run(conversationId, agent.id, runUserId, message.id, ts, ts);
      const runId = Number(ins.lastInsertRowid);
      this.queue.push(runId);
      this._emitRun(runId);
    }
    this.pump();
  }

  onUserMessage(conversationId, message, user) {
    try {
      const conv = this.db.query("SELECT * FROM conversations WHERE id = ?").get(conversationId);
      if (!conv) return;
      if (conv.type === "group") { this._dispatchGroupAgents(conversationId, message); return; }
      if (conv.type !== "direct") return;
      const agent = this.db.query("SELECT a.*, u.nickname, u.username, u.avatar FROM conversation_members cm JOIN ai_agents a ON a.user_id = cm.user_id JOIN users u ON u.id = a.user_id WHERE cm.conversation_id = ? AND cm.user_id <> ?").get(conversationId, user.id);
      if (!agent) return;
      const settings = this.getSettings();
      if (!settings.enabled) { this.insertSystemMessage(conversationId, "管理员已停用 AI 助手功能。"); return; }
      if (!agent.enabled) { this.insertSystemMessage(conversationId, "AI 助手「" + agent.nickname + "」已停用，请联系管理员。"); return; }
      if (this._employeeHostForAgent(agent.id) && !this._employeeHostAvailable(agent.id)) {
        this.insertSystemMessage(conversationId, "员工 Agent「" + agent.nickname + "」的电脑当前离线，暂时无法接单。请该电脑登录并保持 LANLink 桌面客户端运行。");
        return;
      }
      if (message.type !== "text" && message.type !== "image") { this.insertSystemMessage(conversationId, "AI 助手目前仅支持文字和图片消息，请用文字描述你的问题或发送图片。"); return; }
      if (message.type === "image") {
        const checked = this._imagesForPrompt(message);
        if (checked.error) { this.insertSystemMessage(conversationId, checked.error); return; }
      }
      const ts = now();
      const ins = this.db.query("INSERT INTO ai_runs (conversation_id, agent_id, user_id, prompt_message_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)").run(conversationId, agent.id, user.id, message.id, ts, ts);
      const runId = Number(ins.lastInsertRowid);
      this.queue.push(runId);
      this._emitRun(runId);
      this.pump();
    } catch (err) {
      try { this.insertSystemMessage(conversationId, "AI 助手调度失败：" + String(err?.message || err).slice(0, 300)); } catch {}
    }
  }

  pump() {
    if (this.stopping) return;
    for (const runId of [...this.queue]) {
      if (this.stopping) break;
      if (this.activeRuns.has(runId)) continue;
      const run = this.db.query("SELECT * FROM ai_runs WHERE id = ?").get(runId);
      if (!run || run.status !== "queued") { const i = this.queue.indexOf(runId); if (i >= 0) this.queue.splice(i, 1); continue; }
      if (this.activeConvs.has(run.conversation_id)) continue;
      const hostId = this._chooseHost(run);
      if (!hostId) continue;
      const i = this.queue.indexOf(runId); if (i >= 0) this.queue.splice(i, 1);
      this.activeRuns.add(runId);
      this.activeConvs.add(run.conversation_id);
      this.hostBusy.set(hostId, runId);
      Promise.resolve(this._startRun(run, hostId)).catch((err) => {
        console.error("[LANLink ai] start run failed:", err && err.message || err);
        try { this._failRun(run.id, hostId, err); } catch {}
        try { this._release(run.id, hostId); } catch {}
      });
    }
  }

  async _startRun(run, hostId) {
    const failEarly = (message) => { this._failRun(run.id, hostId, new Error(message)); this._release(run.id, hostId); };
    try {
      const settings = this.getSettings();
      if (!settings.enabled) return failEarly("管理员已停用 AI 助手功能");
      const credential = this.resolveCredential(run.user_id);
      if (!credential) return failEarly("尚未配置可用的 AI 密钥。请管理员配置公司密钥，或在个人设置中填写自己的 API key。");
      const start = now();
      this.db.query("UPDATE ai_runs SET status = 'running', host_id = ?, started_at = ?, updated_at = ?, error = '', detail = '' WHERE id = ?").run(hostId, start, start, run.id);
      this._emitRun(run.id);
      this._recordWork(run.id, { kind: "status", content: "开始执行任务" });
      const job = this._buildJob(run, hostId, credential);
      if (hostId === SERVER_HOST) {
        if (Array.isArray(job.hostFeatures) && job.hostFeatures.includes("moli")) {
          if (!this.plugins || typeof this.plugins.ensureMoliRuntime !== "function") throw new Error("服务端插件服务未初始化，无法加载 Moli 浏览器");
          const runtime = await this.plugins.ensureMoliRuntime();
          job.moliBinaryPath = runtime.binaryPath;
          job.moliRuntimeVersion = runtime.version || MOLI_VERSION;
        }
        if (this.stopping) throw new Error("AI 服务正在停止");
        const workspace = path.join(this.dataDir, "ai", "workspaces", String(run.user_id), String(run.conversation_id));
        const dshHome = path.join(this.dataDir, "ai", "homes", String(run.user_id));
        runDshJob({ ...job, workspace, dshHome, onWork: (item) => this._recordWork(run.id, item) }).then((result) => {
          this._finishSuccess(run.id, hostId, result);
        }).catch((err) => {
          this._failRun(run.id, hostId, err);
        }).finally(() => { this._release(run.id, hostId); });
      } else {
        const conn = this.hostConnections.get(hostId);
        if (!conn) return failEarly("AI 工作主机已离线");
        if (Array.isArray(job.hostFeatures) && job.hostFeatures.includes("moli")) {
          const version = this.plugins && typeof this.plugins.moliRuntimeVersion === "function" ? this.plugins.moliRuntimeVersion() : MOLI_VERSION;
          job.moliRuntimeVersion = version;
          if (version !== MOLI_VERSION) {
            if (!Array.isArray(conn.capabilities) || !conn.capabilities.includes("moli-runtime-download")) {
              throw new Error("该电脑的 LANLink 客户端不支持在线获取新版 Moli 运行时，请先把客户端升级到与服务器一致的版本");
            }
            const info = this.plugins && typeof this.plugins.moliRuntimeMeta === "function" ? this.plugins.moliRuntimeMeta(version, conn.moliTarget) : null;
            if (!info || !info.gzipSha256 || !info.binarySha256) throw new Error("服务器上没有适用于该电脑的 Moli " + version + " 运行时（" + (conn.moliTarget || "未知平台") + "）");
            job.moliRuntime = info;
          }
        }
        const timer = setTimeout(() => {
          const wait = this.waiting.get(run.id);
          if (!wait) return;
          this.waiting.delete(run.id);
          this._failRun(run.id, hostId, new Error("AI 工作主机响应超时"));
          this._release(run.id, hostId);
        }, RUN_TIMEOUT_MS);
        this.waiting.set(run.id, { hostId, ws: conn.ws, timer });
        try { conn.ws.send(JSON.stringify({ type: "host:run", runId: run.id, job })); }
        catch (err) { clearTimeout(timer); this.waiting.delete(run.id); return failEarly("无法向 AI 工作主机发送任务：" + err.message); }
      }
    } catch (err) {
      try { this._failRun(run.id, hostId, err); this._release(run.id, hostId); } catch {}
    }
  }

  _finishSuccess(runId, hostId, result) {
    const run = this.db.query("SELECT * FROM ai_runs WHERE id = ?").get(runId);
    if (!run || run.status !== "running" || run.host_id !== hostId) return;
    const reply = String(result.finalResponse || "").trim();
    if (!reply) { this._failRun(runId, hostId, new Error("AI 没有返回文本内容")); return; }
    if (!result.dshSessionId) { this._failRun(runId, hostId, new Error("AI 主机未返回会话标识")); return; }
    const agentRow = this._agentRow(run.agent_id);
    if (!agentRow) { this._failRun(runId, hostId, new Error("AI 助手不存在")); return; }
    try {
      const conv = this.db.query("SELECT type FROM conversations WHERE id = ?").get(run.conversation_id);
      const finalText = reply.slice(0, 24000);
      const mentioned = this._mentionedAgents(run.conversation_id, finalText, [], agentRow.user_id).map((a) => a.user_id);
      const inserted = this.insertMessage(run.conversation_id, agentRow.user_id, finalText, mentioned);
      const ts = now();
      if (conv?.type === "group") {
        this.db.query("INSERT INTO ai_agent_sessions (conversation_id, agent_id, dsh_session_id, host_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(conversation_id, agent_id) DO UPDATE SET dsh_session_id = excluded.dsh_session_id, host_id = excluded.host_id, updated_at = excluded.updated_at").run(run.conversation_id, run.agent_id, String(result.dshSessionId), hostId, ts, ts);
      } else {
        this.db.query("INSERT INTO ai_sessions (conversation_id, agent_id, user_id, dsh_session_id, host_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(conversation_id) DO UPDATE SET agent_id = excluded.agent_id, user_id = excluded.user_id, dsh_session_id = excluded.dsh_session_id, host_id = excluded.host_id, updated_at = excluded.updated_at").run(run.conversation_id, run.agent_id, run.user_id, String(result.dshSessionId), hostId, ts, ts);
      }
      this.db.query("UPDATE ai_runs SET status = 'done', detail = ?, error = '', finished_at = ?, updated_at = ? WHERE id = ? AND status = 'running'").run(text(result.finishReason || "completed", 100), ts, ts, runId);
      const lastTextEvent = this.db.query("SELECT content FROM ai_work_events WHERE run_id = ? AND kind = 'text' ORDER BY seq DESC LIMIT 1").get(runId);
      if (!lastTextEvent || lastTextEvent.content !== finalText.slice(0, 6000)) this._recordWork(runId, { kind: "text", content: finalText });
      this._recordWork(runId, { kind: "status", content: "任务完成" });
      this._emitRun(runId);
      if (conv?.type === "group" && inserted) this._dispatchGroupAgents(run.conversation_id, inserted);
    } catch (err) { this._failRun(runId, hostId, err); }
  }

  _failRun(runId, hostId, err) {
    const run = this.db.query("SELECT * FROM ai_runs WHERE id = ?").get(runId);
    if (!run || !["queued", "running"].includes(run.status)) return;
    if (this.stopping) return;
    const message = String(err?.message || err || "AI 运行失败").slice(0, MAX_RUN_ERROR);
    const ts = now();
    this.db.query("UPDATE ai_runs SET status = 'failed', error = ?, finished_at = ?, updated_at = ? WHERE id = ?").run(message, ts, ts, runId);
    this._recordWork(runId, { kind: "status", content: "任务失败：" + message });
    try { this.insertSystemMessage(run.conversation_id, "⚠️ AI 助手运行失败：" + message); } catch {}
    this._emitRun(runId);
  }

  _release(runId, hostId) {
    if (!this.activeRuns.has(runId)) return;
    const run = this.db.query("SELECT conversation_id FROM ai_runs WHERE id = ?").get(runId);
    this.activeRuns.delete(runId);
    if (run) this.activeConvs.delete(run.conversation_id);
    if (this.hostBusy.get(hostId) === runId) this.hostBusy.delete(hostId);
    try { this.pump(); } catch {}
  }

  stop() {
    this.stopping = true;
    for (const wait of this.waiting.values()) clearTimeout(wait.timer);
    this.waiting.clear();
    this.queue = [];
    for (const c of this.hostConnections.values()) { try { c.ws.close(1001, "server stopping"); } catch {} }
    this.hostConnections.clear();
  }
}
