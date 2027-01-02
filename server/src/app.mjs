import fs from "node:fs";
import path from "node:path";
import { openDatabase, closeDatabase } from "./db.mjs";
import {
  HttpError, json, now, publicSettings, adminSettings, escapeLike, censorText,
  clampInt, normalizeUsername, validateUsername, validatePassword,
  sanitizeFileName, isValidAvatar,
} from "./util.mjs";
import { hashPassword, verifyPassword, newToken, hashToken, newId } from "./security.mjs";
import { AiService } from "./ai-service.mjs";
import { AiVault } from "./ai-vault.mjs";
import { PluginService } from "./plugins.mjs";
import { RemoteService } from "./remote-service.mjs";
import { FrpService } from "./frp-service.mjs";
import { OrgService } from "./org-service.mjs";
import { DshUpgradeService } from "./dsh-upgrade.mjs";
import { UpdateService } from "./updater.mjs";

export const VERSION = "1.12.1";
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2", ".map": "application/json; charset=utf-8",
};

function parseId(value, label = "ID") {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, label + " 无效", "BAD_ID");
  return n;
}
function parseMentions(raw) {
  try {
    const list = JSON.parse(raw || "[]");
    return Array.isArray(list) ? list.filter((n) => Number.isInteger(n)) : [];
  } catch { return []; }
}
function parseBool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  return value === true || value === 1 || value === "1" || value === "true";
}
function contentDisposition(kind, name) {
  const ascii = String(name).replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return kind + "; filename=\"" + ascii + "\"; filename*=UTF-8''" + encoded;
}

export async function createLanLinkServer(options = {}) {
  const dataDir = path.resolve(options.dataDir || path.join(process.cwd(), "lanlink-data"));
  const uploadDir = path.join(dataDir, "uploads");
  fs.mkdirSync(uploadDir, { recursive: true });
  const { db, bootstrap } = openDatabase(dataDir, { adminPassword: options.adminPassword });

  let webSource = null;
  if (options.webDir) {
    const dir = path.resolve(options.webDir);
    if (fs.existsSync(path.join(dir, "index.html"))) webSource = { kind: "disk", dir };
  }
  if (!webSource) {
    try {
      const mod = await import("./embedded-web.mjs");
      webSource = { kind: "embedded", assets: mod.embeddedWeb || {} };
    } catch {
      webSource = { kind: "embedded", assets: {} };
    }
  }

  const socketsByUser = new Map();
  const wsMeta = new Map();
  const calls = new Map();
  let closing = false;

  function onlineSet() { return new Set(socketsByUser.keys()); }
  function sendJson(ws, payload) { try { ws.send(JSON.stringify(payload)); } catch {} }
  function sendToUser(userId, payload, exceptWs = null) {
    const set = socketsByUser.get(Number(userId));
    if (!set) return;
    for (const ws of set) if (ws !== exceptWs) sendJson(ws, payload);
  }
  function broadcast(payload, exceptWs = null) {
    for (const set of socketsByUser.values()) for (const ws of set) if (ws !== exceptWs) sendJson(ws, payload);
  }
  function sendToConversation(convId, payload) {
    const ids = db.query("SELECT user_id FROM conversation_members WHERE conversation_id = ?").all(convId);
    for (const row of ids) sendToUser(row.user_id, payload);
  }
  function closeSessionSockets(sessionId, reason) {
    for (const [ws, meta] of [...wsMeta.entries()]) {
      if (meta.sessionId === sessionId) {
        sendJson(ws, { type: "session:revoked", reason });
        try { ws.close(4002, "logout"); } catch {}
      }
    }
    try { remoteService.closeSession(sessionId, reason); } catch {}
  }
  function closeUserSockets(userId, reason, exceptSessionId = null) {
    for (const [ws, meta] of [...wsMeta.entries()]) {
      if (meta.userId === userId && meta.sessionId !== exceptSessionId) {
        sendJson(ws, { type: "session:revoked", reason });
        try { ws.close(reason === "banned" ? 4001 : 4002, reason === "banned" ? "banned" : "logout"); } catch {}
      }
    }
    try { remoteService.closeUser(userId, reason, exceptSessionId); } catch {}
  }

  function getUserRow(id) {
    return db.query("SELECT u.*, d.name AS department_name FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.id = ?").get(id);
  }
  function getUserByUsername(username) {
    return db.query("SELECT u.*, d.name AS department_name FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.username = ? COLLATE NOCASE").get(username);
  }
  function userDto(row, opts = {}) {
    if (!row) return null;
    const dto = {
      id: row.id, username: row.username, nickname: row.nickname, signature: row.signature || "",
      avatar: row.avatar || "", role: row.role, departmentId: row.department_id ?? null,
      departmentName: row.department_name || null, title: row.title || "", banned: !!row.banned,
      online: onlineSet().has(row.id), createdAt: row.created_at, lastSeenAt: row.last_seen_at || null,
      isAgent: !!row.is_agent,
    };
    const position = orgService.positionOfUser(row.id);
    dto.positionId = position?.id ?? null; dto.positionName = position?.name || "";
    dto.positionRank = position?.rank ?? 0; dto.positionCanManage = !!position?.canManage;
    if (row.is_agent) {
      const employee = aiService.employeeHostForUser(row.id);
      if (employee) { dto.online = !!employee.online; dto.employeeHostId = employee.hostId; dto.isEmployeeAgent = true; }
    }
    if (opts.admin) dto.banReason = row.ban_reason || "";
    return dto;
  }
  function selfDto(row) {
    return {
      ...userDto(row), notifySound: !!row.notify_sound, notifyDesktop: !!row.notify_desktop,
      mustChangePassword: !!row.must_change_password,
    };
  }
  function registrationRequestDto(row) {
    if (!row) return null;
    return {
      id: row.id, username: row.username, nickname: row.nickname, note: row.note || "",
      status: row.status, createdAt: row.created_at, reviewedBy: row.reviewed_by ?? null,
      reviewedAt: row.reviewed_at ?? null, reviewNote: row.review_note || "",
    };
  }
  function getDepartment(id) { return db.query("SELECT * FROM departments WHERE id = ?").get(id); }
  function departmentDto(row) { return { id: row.id, name: row.name, parentId: row.parent_id ?? null, sortOrder: row.sort_order, createdAt: row.created_at }; }

  function getFileRow(id) { return db.query("SELECT * FROM files WHERE id = ?").get(id); }
  function fileDto(row) {
    if (!row) return null;
    return { id: row.id, name: row.name, mime: row.mime, size: row.size, duration: row.duration || 0, uploaderId: row.uploader_id, createdAt: row.created_at };
  }
  function getMemberRow(convId, userId) {
    return db.query("SELECT * FROM conversation_members WHERE conversation_id = ? AND user_id = ?").get(convId, userId);
  }
  function getMemberRows(convId) {
    return db.query("SELECT cm.*, u.username, u.nickname, u.avatar, u.signature, u.title, u.department_id, u.banned, u.last_seen_at, u.role AS global_role, u.is_agent, u.position_id, d.name AS department_name FROM conversation_members cm JOIN users u ON u.id = cm.user_id LEFT JOIN departments d ON d.id = u.department_id WHERE cm.conversation_id = ? ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, cm.joined_at ASC, cm.user_id ASC").all(convId);
  }
  function memberDto(row) {
    const dto = {
      id: row.user_id, role: row.role, joinedAt: row.joined_at, mutedUntil: row.muted_until || 0,
      lastReadId: row.last_read_id || 0, pinned: !!row.pinned, muted: !!row.muted,
      username: row.username, nickname: row.nickname, avatar: row.avatar || "",
      signature: row.signature || "", title: row.title || "", departmentId: row.department_id ?? null,
      departmentName: row.department_name || null, globalRole: row.global_role,
      banned: !!row.banned, online: onlineSet().has(row.user_id), lastSeenAt: row.last_seen_at || null,
      isAgent: !!row.is_agent,
    };
    const position = orgService.positionOfUser(row.user_id);
    dto.positionId = position?.id ?? null; dto.positionName = position?.name || "";
    dto.positionRank = position?.rank ?? 0; dto.positionCanManage = !!position?.canManage;
    if (row.is_agent) {
      const employee = aiService.employeeHostForUser(row.user_id);
      if (employee) { dto.online = !!employee.online; dto.employeeHostId = employee.hostId; dto.isEmployeeAgent = true; }
    }
    return dto;
  }

  function hydrateMessage(row, viewerId, members) {
    let sender = null;
    if (row.sender_id) {
      const s = getUserRow(row.sender_id);
      if (s) sender = { id: s.id, nickname: s.nickname, username: s.username, avatar: s.avatar || "", role: s.role, isAgent: !!s.is_agent };
    }
    let file = null;
    if (row.file_id && !row.revoked_at) {
      const f = getFileRow(row.file_id);
      if (f) file = fileDto(f);
    }
    let reply = null;
    if (row.reply_to_id) {
      const rr = db.query("SELECT m.*, u.nickname AS reply_nickname FROM messages m LEFT JOIN users u ON u.id = m.sender_id WHERE m.id = ? AND m.conversation_id = ?").get(row.reply_to_id, row.conversation_id);
      if (rr) {
        let preview = rr.content || "";
        if (rr.type !== "text" && rr.type !== "system") {
          const f = rr.file_id ? getFileRow(rr.file_id) : null;
          preview = f ? f.name : "[" + rr.type + "]";
        }
        reply = {
          id: rr.id, type: rr.type, content: rr.revoked_at ? "" : String(preview).slice(0, 180),
          revokedAt: rr.revoked_at || null, senderName: rr.reply_nickname || "系统",
        };
      }
    }
    let readCount = 0;
    if (members && row.sender_id) {
      for (const m of members) if (m.id !== row.sender_id && (m.lastReadId || 0) >= row.id) readCount++;
    }
    return {
      id: row.id, conversationId: row.conversation_id, senderId: row.sender_id, sender,
      type: row.type, content: row.revoked_at ? "" : row.content,
      fileId: row.revoked_at ? null : row.file_id, file: row.revoked_at ? null : file,
      replyToId: row.reply_to_id, replyTo: reply, mentions: parseMentions(row.mentions),
      filtered: !!row.filtered, createdAt: row.created_at, revokedAt: row.revoked_at || null,
      revokedBy: row.revoked_by || null, readCount,
    };
  }

  function conversationDto(convId, viewerId) {
    const conv = db.query("SELECT * FROM conversations WHERE id = ?").get(convId);
    if (!conv) throw new HttpError(404, "会话不存在", "NOT_FOUND");
    const rawMembers = getMemberRows(convId);
    const members = rawMembers.map(memberDto);
    const membership = rawMembers.find((m) => m.user_id === viewerId) || null;
    const peer = conv.type === "direct" ? members.find((m) => m.id !== viewerId) || null : null;
    const lastRow = db.query("SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1").get(convId);
    const lastMessage = lastRow ? hydrateMessage(lastRow, viewerId, members) : null;
    let unread = 0;
    if (membership) {
      unread = db.query("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND id > ? AND sender_id IS NOT NULL AND sender_id <> ? AND revoked_at IS NULL").get(convId, membership.last_read_id || 0, viewerId).n;
    }
    return {
      id: conv.id, type: conv.type, name: conv.type === "direct" ? (peer ? peer.nickname : "私聊") : conv.name,
      ownerId: conv.owner_id ?? null, announcement: conv.announcement || "", mutedAll: !!conv.muted_all,
      createdAt: conv.created_at, updatedAt: conv.updated_at, myRole: membership ? membership.role : null,
      pinned: !!(membership && membership.pinned), muted: !!(membership && membership.muted),
      lastReadId: membership ? (membership.last_read_id || 0) : 0, unread,
      lastMessage, peer, memberCount: members.length, onlineCount: members.filter((m) => m.online).length,
      lastActivityAt: lastMessage ? lastMessage.createdAt : conv.updated_at,
    };
  }
  function listConversations(userId) {
    const rows = db.query("SELECT conversation_id FROM conversation_members WHERE user_id = ?").all(userId);
    const list = rows.map((r) => conversationDto(r.conversation_id, userId));
    list.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.lastActivityAt - a.lastActivityAt) || (b.id - a.id));
    return list;
  }
  function insertSystemMessage(convId, content) {
    const ts = now();
    const res = db.query("INSERT INTO messages (conversation_id, sender_id, type, content, created_at) VALUES (?, NULL, 'system', ?, ?)").run(convId, content, ts);
    db.query("UPDATE conversations SET updated_at = ? WHERE id = ?").run(ts, convId);
    const row = db.query("SELECT * FROM messages WHERE id = ?").get(Number(res.lastInsertRowid));
    const msg = hydrateMessage(row, null, getMemberRows(convId));
    sendToConversation(convId, { type: "message:new", message: msg });
    return msg;
  }
  function insertAssistantMessage(convId, senderId, content, mentions = []) {
    const ts = now();
    const mentionJson = JSON.stringify(Array.from(new Set((Array.isArray(mentions) ? mentions : []).map(Number).filter(Boolean))));
    const res = db.query("INSERT INTO messages (conversation_id, sender_id, type, content, mentions, created_at) VALUES (?, ?, 'text', ?, ?, ?)").run(convId, senderId, content, mentionJson, ts);
    db.query("UPDATE conversations SET updated_at = ? WHERE id = ?").run(ts, convId);
    const row = db.query("SELECT * FROM messages WHERE id = ?").get(Number(res.lastInsertRowid));
    const msg = hydrateMessage(row, senderId, getMemberRows(convId).map(memberDto));
    sendToConversation(convId, { type: "message:new", message: msg });
    return msg;
  }
  const pluginService = new PluginService({ db, dataDir, broadcast, moliUpdate: options.moliUpdate || null });
  const orgService = new OrgService({ db });
  const aiService = new AiService({
    db, dataDir, vault: new AiVault(dataDir),
    plugins: pluginService, org: orgService,
    sendToUser, broadcast, sendToConversation,
    insertMessage: insertAssistantMessage, insertSystemMessage,
    fetchImpl: options.aiFetchImpl || globalThis.fetch, upstreamTimeoutMs: options.aiUpstreamTimeoutMs,
  });
  const remoteService = new RemoteService({ db });
  const frpService = new FrpService({ db, dataDir });
  const dshUpgradeService = new DshUpgradeService({ db, dataDir, broadcast });
  const updateService = new UpdateService({
    version: VERSION, standalone: options.updateStandalone !== false, dataDir,
    platform: options.updatePlatform || process.platform, arch: options.updateArch || process.arch,
    keys: options.updateKeys || null, feedUrl: options.updateFeedUrl, env: options.updateEnv || process.env,
    originalPath: options.updateOriginalPath, helper: options.updateHelperPath,
    args: options.updateArgs || process.argv.slice(1), fetchImpl: options.updateFetchImpl,
    spawnHelper: options.updateSpawnHelper, process: options.updateProcess,
    gracefulStop: async () => { await stop(); },
  });
  function isGroupManager(conv, member, user) {
    return user.role === "admin" || (conv.type === "group" && member && (member.role === "owner" || member.role === "admin"));
  }
  function getDirectory(viewer) {
    const includeBanned = viewer.role === "admin";
    const rows = db.query("SELECT u.*, d.name AS department_name FROM users u LEFT JOIN departments d ON d.id = u.department_id ORDER BY u.id").all();
    const employeeIds = new Set(db.query("SELECT a.user_id FROM ai_agents a JOIN ai_hosts h ON h.employee_agent_id = a.id").all().map((r) => r.user_id));
    return rows.filter((r) => (!r.is_agent || employeeIds.has(r.id)) && (includeBanned || !r.banned)).map((r) => userDto(r, { admin: includeBanned }));
  }
  function adminCount() { return db.query("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND banned = 0 AND is_agent = 0").get().n; }
  function employeeAgentUserIds() { return new Set(db.query("SELECT a.user_id FROM ai_agents a JOIN ai_hosts h ON h.employee_agent_id = a.id").all().map((r) => r.user_id)); }
  function createSession(userId, deviceName) {
    const token = newToken();
    const ts = now();
    const res = db.query("INSERT INTO sessions (user_id, token_hash, device, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)").run(userId, hashToken(token), String(deviceName || "").slice(0, 100), ts, ts);
    return { id: Number(res.lastInsertRowid), token };
  }
  function authenticate(req, url, allowQueryToken) {
    let token = "";
    const auth = req.headers.get("authorization") || "";
    if (auth.toLowerCase().startsWith("bearer ")) token = auth.slice(7).trim();
    if (!token && allowQueryToken) token = url.searchParams.get("token") || "";
    if (!token) throw new HttpError(401, "请先登录", "UNAUTHORIZED");
    const row = db.query("SELECT s.id AS session_id, s.device AS session_device, s.last_seen_at AS session_last_seen, u.*, d.name AS department_name FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN departments d ON d.id = u.department_id WHERE s.token_hash = ?").get(hashToken(token));
    if (!row) throw new HttpError(401, "登录已失效，请重新登录", "UNAUTHORIZED");
    if (row.banned) throw new HttpError(403, "账号已被封禁" + (row.ban_reason ? "：" + row.ban_reason : ""), "BANNED");
    if (now() - (row.session_last_seen || 0) > 30000) db.query("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(now(), row.session_id);
    return { user: row, session: { id: row.session_id, device: row.session_device || "" }, token };
  }
  async function readJsonBody(req) {
    const length = Number(req.headers.get("content-length") || 0);
    if (length > MAX_JSON_BYTES) throw new HttpError(413, "请求内容过大", "TOO_LARGE");
    const text = await req.text();
    if (!text.trim()) return {};
    if (Buffer.byteLength(text) > MAX_JSON_BYTES) throw new HttpError(413, "请求内容过大", "TOO_LARGE");
    let data;
    try { data = JSON.parse(text); } catch { throw new HttpError(400, "请求数据不是有效的 JSON", "BAD_JSON"); }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new HttpError(400, "请求数据格式错误", "BAD_JSON");
    return data;
  }

  // ---------- Call signalling relay (WebRTC media stays peer-to-peer) ----------
  function callOther(call, userId) { return call.fromUserId === userId ? call.toUserId : call.fromUserId; }
  function relayCall(call, fromUserId, payload, exceptWs = null) {
    sendToUser(callOther(call, fromUserId), { ...payload, callId: call.callId, fromUserId }, exceptWs);
  }
  function endCallsForUser(userId, reason = "disconnected") {
    for (const [id, call] of [...calls.entries()]) {
      if (call.fromUserId === userId || call.toUserId === userId) {
        const other = call.fromUserId === userId ? call.toUserId : call.fromUserId;
        sendToUser(other, { type: "call:ended", callId: id, reason });
        calls.delete(id);
      }
    }
  }
  function handleCallSignal(ws, msg) {
    const meta = wsMeta.get(ws);
    if (!meta) return;
    const userId = meta.userId;
    const type = String(msg.type || "");
    if (!type.startsWith("call:")) return;
    const callId = String(msg.callId || "").slice(0, 80);
    if (!callId) return;
    if (type === "call:invite") {
      const targetId = Number(msg.toUserId);
      if (!Number.isInteger(targetId) || targetId === userId) return;
      const target = getUserRow(targetId);
      if (!target || target.banned) { sendJson(ws, { type: "call:unavailable", callId, reason: "user" }); return; }
      if (calls.has(callId)) return;
      const call = { callId, fromUserId: userId, toUserId: targetId, mode: msg.mode === "video" ? "video" : "audio", status: "ringing", createdAt: now() };
      calls.set(callId, call);
      if (!socketsByUser.has(targetId)) { calls.delete(callId); sendJson(ws, { type: "call:unavailable", callId, reason: "offline" }); return; }
      const from = getUserRow(userId);
      sendToUser(targetId, { type: "call:invite", callId, fromUserId: userId, mode: call.mode, fromUser: { id: from.id, nickname: from.nickname, avatar: from.avatar || "" } });
      sendJson(ws, { type: "call:ringing", callId });
      return;
    }
    const call = calls.get(callId);
    if (!call) { sendJson(ws, { type: "call:ended", callId, reason: "not_found" }); return; }
    if (call.fromUserId !== userId && call.toUserId !== userId) return;
    if (type === "call:accept") {
      if (call.toUserId !== userId || call.status !== "ringing") return;
      call.status = "accepted";
      sendToUser(call.fromUserId, { type: "call:accepted", callId, fromUserId: userId });
      for (const otherWs of socketsByUser.get(userId) || []) {
        if (otherWs !== ws) sendJson(otherWs, { type: "call:ended", callId, reason: "answered_elsewhere" });
      }
    } else if (type === "call:decline") {
      relayCall(call, userId, { type: "call:declined", reason: "declined" });
      calls.delete(callId);
    } else if (type === "call:end") {
      relayCall(call, userId, { type: "call:ended", reason: String(msg.reason || "hangup") });
      calls.delete(callId);
    } else if (type === "call:offer" || type === "call:answer" || type === "call:ice") {
      if (type === "call:offer" && userId !== call.fromUserId) return;
      if (type === "call:answer" && userId !== call.toUserId) return;
      if (call.status !== "accepted") return;
      relayCall(call, userId, { type, sdp: msg.sdp, candidate: msg.candidate }, ws);
    }
  }

  // ---------- Routing table ----------
  const routes = [];
  function add(method, pattern, handler, opts = {}) {
    const keys = [];
    const source = pattern.split("/").map((seg) => {
      if (seg.startsWith(":")) { keys.push(seg.slice(1)); return "([^/]+)"; }
      return seg.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
    }).join("/");
    routes.push({ method, re: new RegExp("^" + source + "$"), keys, handler, auth: opts.auth !== false, admin: !!opts.admin, queryToken: !!opts.queryToken, parseBody: opts.parseBody !== false });
  }
  function paramsOf(route, match) { const out = {}; route.keys.forEach((k, i) => { out[k] = decodeURIComponent(match[i + 1]); }); return out; }

  add("GET", "/api/health", () => json({ ok: true, name: "LANLink", version: VERSION, time: now() }), { auth: false });
  add("GET", "/api/public/config", () => json({
    ...publicSettings(db), version: VERSION,
    ai: (() => { const s = aiService.getSettings(); return { enabled: s.enabled, allowPersonalKeys: s.allowPersonalKeys, model: s.model }; })(),
    frp: frpService.publicInfo(),
  }), { auth: false });

  add("POST", "/api/auth/register", ({ body }) => {
    const registrationMode = publicSettings(db).registrationMode;
    if (registrationMode === "closed") throw new HttpError(403, "当前未开放自由注册，请联系管理员创建账号", "REGISTRATION_CLOSED");
    const username = validateUsername(body.username);
    const password = validatePassword(body.password);
    const nickname = String(body.nickname || username).trim().slice(0, 30) || username;
    if (getUserByUsername(username)) throw new HttpError(409, "用户名已被占用", "USERNAME_TAKEN");
    if (registrationMode === "approval") {
      if (db.query("SELECT 1 AS x FROM registration_requests WHERE username = ? COLLATE NOCASE AND status = 'pending'").get(username)) {
        throw new HttpError(409, "该用户名的注册申请正在等待管理员审核", "REGISTRATION_PENDING");
      }
      const note = String(body.note || body.reason || "").trim().slice(0, 300);
      const ts = now();
      const res = db.query("INSERT INTO registration_requests (username, password_hash, nickname, note, created_at) VALUES (?, ?, ?, ?, ?)").run(username, hashPassword(password), nickname, note, ts);
      return json({ pending: true, message: "注册申请已提交，管理员审核通过后即可登录", request: registrationRequestDto(db.query("SELECT * FROM registration_requests WHERE id = ?").get(Number(res.lastInsertRowid))) });
    }
    let res;
    try {
      res = db.query("INSERT INTO users (username, password_hash, nickname, created_at) VALUES (?, ?, ?, ?)").run(username, hashPassword(password), nickname, now());
    } catch (e) {
      if (String(e && e.message).includes("UNIQUE")) throw new HttpError(409, "用户名已被占用", "USERNAME_TAKEN");
      throw e;
    }
    const row = getUserRow(Number(res.lastInsertRowid));
    const session = createSession(row.id, body.deviceName);
    broadcast({ type: "directory:update" });
    return json({ token: session.token, user: selfDto(row) });
  }, { auth: false });

  add("POST", "/api/auth/login", ({ body }) => {
    const username = normalizeUsername(body.username);
    const row = getUserByUsername(username);
    if (row && row.is_agent) throw new HttpError(401, "用户名或密码错误", "BAD_CREDENTIALS");
    if (!row || !verifyPassword(body.password, row.password_hash)) throw new HttpError(401, "用户名或密码错误", "BAD_CREDENTIALS");
    if (row.banned) throw new HttpError(403, "账号已被封禁" + (row.ban_reason ? "：" + row.ban_reason : ""), "BANNED");
    const session = createSession(row.id, body.deviceName);
    return json({ token: session.token, user: selfDto(row) });
  }, { auth: false });

  add("POST", "/api/auth/logout", ({ session }) => {
    db.query("DELETE FROM sessions WHERE id = ?").run(session.id);
    closeSessionSockets(session.id, "logout");
    return json({ ok: true });
  });
  add("POST", "/api/auth/logout-all", ({ user }) => {
    db.query("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    closeUserSockets(user.id, "logout");
    aiService.closeHostsForUser(user.id, "logout");
    return json({ ok: true });
  });
  add("POST", "/api/auth/logout-others", ({ user, session }) => {
    db.query("DELETE FROM sessions WHERE user_id = ? AND id <> ?").run(user.id, session.id);
    closeUserSockets(user.id, "logout", session.id);
    aiService.closeHostsForUser(user.id, "logout");
    return json({ ok: true });
  });

  add("GET", "/api/me", ({ user }) => json({ user: selfDto(user) }));
  add("PUT", "/api/me", ({ user, body }) => {
    let nickname = user.nickname;
    let signature = user.signature || "";
    let avatar = user.avatar || "";
    if (body.nickname !== undefined) {
      nickname = String(body.nickname || "").trim();
      if (!nickname || nickname.length > 30) throw new HttpError(400, "昵称需为 1–30 个字符", "BAD_NICKNAME");
    }
    if (body.signature !== undefined) signature = String(body.signature || "").slice(0, 120);
    if (body.avatar !== undefined) {
      if (!isValidAvatar(body.avatar)) throw new HttpError(400, "头像格式不支持（PNG/JPEG/WebP/GIF，且小于 400KB）", "BAD_AVATAR");
      avatar = body.avatar || "";
    }
    db.query("UPDATE users SET nickname = ?, signature = ?, avatar = ? WHERE id = ?").run(nickname, signature, avatar, user.id);
    const row = getUserRow(user.id);
    broadcast({ type: "user:update", user: userDto(row) });
    return json({ user: selfDto(row) });
  });
  add("PUT", "/api/me/preferences", ({ user, body }) => {
    const sound = body.notifySound === undefined ? user.notify_sound : (body.notifySound ? 1 : 0);
    const desktop = body.notifyDesktop === undefined ? user.notify_desktop : (body.notifyDesktop ? 1 : 0);
    db.query("UPDATE users SET notify_sound = ?, notify_desktop = ? WHERE id = ?").run(sound, desktop, user.id);
    return json({ user: selfDto(getUserRow(user.id)) });
  });
  add("PUT", "/api/me/password", ({ user, session, body }) => {
    if (!verifyPassword(body.oldPassword, user.password_hash)) throw new HttpError(400, "原密码不正确", "BAD_PASSWORD");
    const next = validatePassword(body.newPassword);
    db.query("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?").run(hashPassword(next), user.id);
    db.query("DELETE FROM sessions WHERE user_id = ? AND id <> ?").run(user.id, session.id);
    closeUserSockets(user.id, "logout", session.id);
    return json({ ok: true });
  });

  add("GET", "/api/users", ({ user }) => json({ users: getDirectory(user) }));
  add("GET", "/api/org", ({ user }) => {
    const departments = db.query("SELECT * FROM departments ORDER BY sort_order, id").all().map(departmentDto);
    return json({ departments, users: getDirectory(user) });
  });

  // ---------- AI assistants ----------
  add("GET", "/api/ai/status", ({ user }) => json(aiService.statusFor(user.id)));
  add("PUT", "/api/ai/me/key", ({ user, body }) => json({ personalKey: aiService.setPersonalKey(user.id, body.apiKey ?? "") }));
  add("DELETE", "/api/ai/me/key", ({ user }) => json({ personalKey: aiService.setPersonalKey(user.id, "") }));
  add("PUT", "/api/ai/me/preferences", ({ user, body }) => json(aiService.setPreference(user.id, body)));
  add("GET", "/api/ai/hosts", ({ user }) => json({ hosts: aiService.listHosts(user.id) }));
  add("POST", "/api/ai/hosts", ({ user, body }) => json(aiService.registerHost(user.id, body)));
  add("DELETE", "/api/ai/hosts/:id", ({ user, params }) => json(aiService.deleteHost(user.id, String(params.id))));

  // ---------- Server-managed plugin marketplace ----------
  // Members only choose from (and enable) plugins the administrator installed.
  add("GET", "/api/plugins/marketplace", ({ user }) => json(pluginService.marketplace(user.id)));
  add("POST", "/api/plugins/:id/install", ({ user, params }) => json(pluginService.installForUser(user.id, String(params.id))));
  add("DELETE", "/api/plugins/:id/install", ({ user, params }) => json(pluginService.uninstallForUser(user.id, String(params.id))));
  add("GET", "/api/remote/sessions", ({ user }) => json({ sessions: remoteService.historyForUser(user.id) }));

  // ---------- Positions, Agent supervision, and work ledger ----------
  add("GET", "/api/org/positions", () => json({ positions: orgService.listPositions() }));
  add("GET", "/api/org/agents", ({ user }) => {
    const agents = aiService.listAgents(true).filter((a) => a.employeeHostId).map((a) => {
      const canManage = user.role === "admin" || orgService.canManageAgent(user.id, a.id);
      const out = { ...a, position: orgService.positionOfUser(a.userId), canManage };
      if (!canManage) delete out.persona;
      return out;
    });
    return json({ agents });
  });
  add("PUT", "/api/org/agents/:id", ({ user, params, body }) => {
    const id = parseId(params.id, "员工 Agent");
    const agent = aiService.listAgents(true).find((a) => a.id === id && a.employeeHostId);
    if (!agent) throw new HttpError(404, "员工 Agent 不存在", "AGENT_NOT_FOUND");
    if (user.role !== "admin" && !orgService.canManageAgent(user.id, id)) throw new HttpError(403, "你没有管理这位员工的权限", "FORBIDDEN");
    const allowed = {};
    for (const k of ["name", "persona", "skills", "description", "greeting", "enabled"]) if (body[k] !== undefined) allowed[k] = body[k];
    return json({ agent: aiService.updateAgent(id, allowed) });
  });
  add("GET", "/api/org/agents/:id/work", ({ user, params }) => {
    const id = parseId(params.id, "员工 Agent");
    if (user.role !== "admin" && !orgService.canManageAgent(user.id, id)) throw new HttpError(403, "你没有查看这位员工工作的权限", "FORBIDDEN");
    return json(aiService.workForAgent(id));
  });
  add("POST", "/api/org/agents/:id/dispatch", ({ user, params, body }) => {
    const id = parseId(params.id, "员工 Agent");
    const agent = aiService.listAgents(true).find((a) => a.id === id && a.employeeHostId);
    if (!agent) throw new HttpError(404, "员工 Agent 不存在或未绑定电脑", "AGENT_NOT_FOUND");
    if (user.role !== "admin" && !orgService.canManageAgent(user.id, id)) throw new HttpError(403, "你没有管理这位员工的权限", "FORBIDDEN");
    if (!agent.enabled) throw new HttpError(409, "该员工 Agent 已停用", "AGENT_DISABLED");
    const content = String(body.message ?? body.content ?? body.prompt ?? "").trim();
    if (!content) throw new HttpError(400, "派工内容不能为空", "EMPTY_MESSAGE");
    if (content.length > 4000) throw new HttpError(400, "派工内容最多 4000 字", "TOO_LONG");
    const target = getUserRow(agent.userId);
    if (!target || target.banned) throw new HttpError(404, "该员工的账号不可用", "NOT_FOUND");
    const key = [user.id, agent.userId].sort((a, b) => a - b).join(":");
    let conv = db.query("SELECT * FROM conversations WHERE direct_key = ?").get(key);
    let isNew = false;
    if (!conv) {
      const ts = now();
      db.transaction(() => {
        const res = db.query("INSERT INTO conversations (type, name, direct_key, created_at, updated_at) VALUES ('direct', '', ?, ?, ?)").run(key, ts, ts);
        conv = db.query("SELECT * FROM conversations WHERE id = ?").get(Number(res.lastInsertRowid));
        db.query("INSERT INTO conversation_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)").run(conv.id, user.id, ts);
        db.query("INSERT INTO conversation_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)").run(conv.id, agent.userId, ts);
      })();
      isNew = true;
    }
    if (isNew) { sendToUser(user.id, { type: "conversation:new", conversationId: conv.id }); sendToUser(agent.userId, { type: "conversation:new", conversationId: conv.id }); }
    const ts = now();
    const res = db.query("INSERT INTO messages (conversation_id, sender_id, type, content, mentions, filtered, created_at) VALUES (?, ?, 'text', ?, '[]', 0, ?)").run(conv.id, user.id, content, ts);
    db.query("UPDATE conversations SET updated_at = ? WHERE id = ?").run(ts, conv.id);
    db.query("UPDATE conversation_members SET last_read_id = MAX(last_read_id, ?) WHERE conversation_id = ? AND user_id = ?").run(Number(res.lastInsertRowid), conv.id, user.id);
    const row = db.query("SELECT * FROM messages WHERE id = ?").get(Number(res.lastInsertRowid));
    const msg = hydrateMessage(row, user.id, getMemberRows(conv.id).map(memberDto));
    sendToConversation(conv.id, { type: "message:new", message: msg });
    try { aiService.onUserMessage(conv.id, msg, user); } catch (err) { if (!options.quiet) console.error("[LANLink AI]", err); }
    return json({ conversation: conversationDto(conv.id, user.id), message: msg, agentId: id });
  });
  add("GET", "/api/conversations/:id/work", ({ user, params, url }) => {
    const convId = parseId(params.id, "会话");
    if (!getMemberRow(convId, user.id)) throw new HttpError(403, "你不在该会话中", "FORBIDDEN");
    return json(aiService.workForConversation(convId, { limit: clampInt(url.searchParams.get("limit"), 1, 1000, 200) }));
  });

  // ---------- Admin ----------
  add("GET", "/api/admin/settings", ({ user }) => json(adminSettings(db)), { admin: true });
  add("PUT", "/api/admin/settings", ({ user, body }) => {
    const cur = adminSettings(db);
    const next = { ...cur };
    if (body.siteName !== undefined) {
      const name = String(body.siteName || "").trim();
      if (!name || name.length > 40) throw new HttpError(400, "站点名称需为 1–40 个字符", "BAD_SETTING");
      next.siteName = name;
    }
    if (body.mode !== undefined) {
      if (body.mode !== "enterprise" && body.mode !== "community") throw new HttpError(400, "模式无效", "BAD_SETTING");
      next.mode = body.mode;
    }
    if (body.allowRegistration !== undefined) next.allowRegistration = !!body.allowRegistration;
    if (body.registrationMode !== undefined) {
      if (!["closed", "approval", "open"].includes(body.registrationMode)) throw new HttpError(400, "注册方式无效", "BAD_SETTING");
      next.registrationMode = body.registrationMode;
    } else if (body.allowRegistration !== undefined) {
      // Backward-compatible boolean API: true opens registration; false closes it.
      next.registrationMode = body.allowRegistration ? "open" : "closed";
    }
    if (body.allowUserCreateGroup !== undefined) next.allowUserCreateGroup = !!body.allowUserCreateGroup;
    if (body.friendOnlyGroupMembers !== undefined) next.friendOnlyGroupMembers = !!body.friendOnlyGroupMembers;
    if (body.maxUploadMb !== undefined) next.maxUploadMb = clampInt(body.maxUploadMb, 1, 200, cur.maxUploadMb);
    if (body.sensitiveWords !== undefined) next.sensitiveWords = String(body.sensitiveWords || "").slice(0, 5000);
    const pairs = [
      ["site_name", next.siteName], ["mode", next.mode], ["allow_registration", next.allowRegistration ? "1" : "0"],
      ["registration_mode", next.registrationMode],
      ["allow_user_create_group", next.allowUserCreateGroup ? "1" : "0"],
      ["friend_only_group_members", next.friendOnlyGroupMembers ? "1" : "0"],
      ["max_upload_mb", String(next.maxUploadMb)], ["sensitive_words", next.sensitiveWords],
    ];
    for (const [key, value] of pairs) db.query("UPDATE settings SET value = ? WHERE key = ?").run(value, key);
    broadcast({ type: "settings:update", settings: publicSettings(db) });
    return json(adminSettings(db));
  }, { admin: true });

  add("GET", "/api/admin/registration-requests", ({ url }) => {
    const status = String(url.searchParams.get("status") || "pending");
    const allowed = ["pending", "approved", "rejected", "all"];
    const filter = allowed.includes(status) ? status : "pending";
    const rows = filter === "all"
      ? db.query("SELECT * FROM registration_requests ORDER BY id DESC LIMIT 200").all()
      : db.query("SELECT * FROM registration_requests WHERE status = ? ORDER BY id DESC LIMIT 200").all(filter);
    const pending = db.query("SELECT COUNT(*) AS n FROM registration_requests WHERE status = 'pending'").get().n;
    return json({ requests: rows.map(registrationRequestDto), pendingCount: pending });
  }, { admin: true });
  add("POST", "/api/admin/registration-requests/:id/approve", ({ user, params, body }) => {
    const id = parseId(params.id, "注册申请");
    const request = db.query("SELECT * FROM registration_requests WHERE id = ?").get(id);
    if (!request) throw new HttpError(404, "注册申请不存在", "NOT_FOUND");
    if (request.status !== "pending") throw new HttpError(409, "该申请已处理", "ALREADY_REVIEWED");
    if (getUserByUsername(request.username)) throw new HttpError(409, "用户名已被占用，无法通过该申请", "USERNAME_TAKEN");
    const ts = now();
    let newUserId = 0;
    db.transaction(() => {
      const res = db.query("INSERT INTO users (username, password_hash, nickname, created_at) VALUES (?, ?, ?, ?)").run(request.username, request.password_hash, request.nickname, ts);
      newUserId = Number(res.lastInsertRowid);
      db.query("UPDATE registration_requests SET status = 'approved', reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ?").run(user.id, ts, String(body.reviewNote || "").slice(0, 300), id);
    })();
    broadcast({ type: "directory:update" });
    return json({ ok: true, user: userDto(getUserRow(newUserId), { admin: true }), request: registrationRequestDto(db.query("SELECT * FROM registration_requests WHERE id = ?").get(id)) });
  }, { admin: true });
  add("POST", "/api/admin/registration-requests/:id/reject", ({ user, params, body }) => {
    const id = parseId(params.id, "注册申请");
    const request = db.query("SELECT * FROM registration_requests WHERE id = ?").get(id);
    if (!request) throw new HttpError(404, "注册申请不存在", "NOT_FOUND");
    if (request.status !== "pending") throw new HttpError(409, "该申请已处理", "ALREADY_REVIEWED");
    db.query("UPDATE registration_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ?").run(user.id, now(), String(body.reviewNote || "").slice(0, 300), id);
    return json({ ok: true, request: registrationRequestDto(db.query("SELECT * FROM registration_requests WHERE id = ?").get(id)) });
  }, { admin: true });

  add("GET", "/api/admin/frp", async () => json(await frpService.adminStatus()), { admin: true });
  add("PUT", "/api/admin/frp", async ({ body }) => json(await frpService.update(body)), { admin: true });
  add("POST", "/api/admin/frp/start", async () => json(await frpService.enableAndStart()), { admin: true });
  add("POST", "/api/admin/frp/stop", async () => json(await frpService.disableAndStop()), { admin: true });
  add("POST", "/api/admin/frp/restart", async () => json(await frpService.restart()), { admin: true });

  add("GET", "/api/admin/positions", () => json({ positions: orgService.listPositions() }), { admin: true });
  add("POST", "/api/admin/positions", ({ body }) => json({ position: orgService.createPosition(body) }), { admin: true });
  add("PUT", "/api/admin/positions/:id", ({ params, body }) => json({ position: orgService.updatePosition(parseId(params.id, "职位"), body) }), { admin: true });
  add("DELETE", "/api/admin/positions/:id", ({ params }) => json(orgService.deletePosition(parseId(params.id, "职位"))), { admin: true });
  add("PUT", "/api/admin/users/:id/position", ({ params, body }) => {
    const id = parseId(params.id, "用户");
    orgService.assignPosition(id, body.positionId ?? null);
    broadcast({ type: "directory:update" });
    return json({ user: userDto(getUserRow(id), { admin: true }) });
  }, { admin: true });

  add("GET", "/api/admin/dsh-upgrade", () => json(dshUpgradeService.status()), { admin: true });
  add("POST", "/api/admin/dsh-upgrade/check", async () => json(await dshUpgradeService.check()), { admin: true });
  add("POST", "/api/admin/dsh-upgrade/install", async ({ body }) => json(await dshUpgradeService.startUpgrade(body.version)), { admin: true });
  add("POST", "/api/admin/dsh-upgrade/rollback", () => json(dshUpgradeService.rollback()), { admin: true });
  add("POST", "/api/admin/dsh-upgrade/reset-bundled", () => json(dshUpgradeService.resetBundled()), { admin: true });

  add("GET", "/api/admin/ai", () => json({
    settings: aiService.getSettings(), agents: aiService.listAgents(true),
    companyKey: aiService.companyKeyStatus(),
    providers: aiService.listProviders(), upstreamLogs: aiService.listUpstreamLogs(100),
    companyModel: aiService.companyModelSummary(),
  }), { admin: true });
  add("PUT", "/api/admin/ai/settings", ({ body }) => json({ settings: aiService.setSettings(body) }), { admin: true });
  add("POST", "/api/admin/ai/providers/discover", async ({ body }) => json(await aiService.discoverProviderModels(body || {})), { admin: true });
  add("POST", "/api/admin/ai/providers", async ({ body }) => json({ provider: await aiService.createProvider(body || {}) }), { admin: true });
  add("PUT", "/api/admin/ai/providers/:id", async ({ params, body }) => json({ provider: await aiService.updateProvider(params.id, body || {}) }), { admin: true });
  add("DELETE", "/api/admin/ai/providers/:id", ({ params }) => json(aiService.deleteProvider(params.id)), { admin: true });
  add("POST", "/api/admin/ai/providers/:id/models", async ({ params, body }) => json({ provider: await aiService.addProviderModels(params.id, body || {}) }), { admin: true });
  add("POST", "/api/admin/ai/models/reorder", ({ body }) => json({ providers: aiService.reorderModels(body?.ids) }), { admin: true });
  add("PUT", "/api/admin/ai/models/:id", ({ params, body }) => json({ model: aiService.updateModel(parseId(params.id, "模型"), body || {}) }), { admin: true });
  add("DELETE", "/api/admin/ai/models/:id", ({ params }) => json(aiService.deleteModel(parseId(params.id, "模型"))), { admin: true });
  add("PUT", "/api/admin/ai/company-key", ({ user, body }) => json({ companyKey: aiService.setCompanyKey(user.id, body.apiKey ?? "") }), { admin: true });
  add("DELETE", "/api/admin/ai/company-key", ({ user }) => json({ companyKey: aiService.setCompanyKey(user.id, "") }), { admin: true });
  add("POST", "/api/admin/ai/agents", ({ user, body }) => json({ agent: aiService.createAgent({ ...body, createdBy: user.id }) }), { admin: true });
  add("PUT", "/api/admin/ai/agents/:id", ({ params, body }) => json({ agent: aiService.updateAgent(parseId(params.id, "AI 助手"), body) }), { admin: true });
  add("DELETE", "/api/admin/ai/agents/:id", ({ params }) => {
    const id = parseId(params.id, "AI 助手");
    const agent = aiService.updateAgent(id, { enabled: false });
    return json({ ok: true, agent });
  }, { admin: true });
  add("GET", "/api/admin/ai/hosts", () => json({ hosts: aiService.listAdminHosts() }), { admin: true });
  add("POST", "/api/admin/ai/hosts/:id/employee", ({ user, params, body }) => {
    const result = aiService.bindEmployeeHost(String(params.id), { ...body, createdBy: user.id });
    // v1.8: designating an employee computer makes its human owner's device shareable
    // for remote viewing/control by default. The owner can still revoke it in 远程.
    if (result.host && result.host.userId) { try { remoteService.grantControlForUser(result.host.userId); } catch {} }
    return json(result);
  }, { admin: true });
  add("DELETE", "/api/admin/ai/hosts/:id/employee", ({ params }) => json(aiService.unbindEmployeeHost(String(params.id))), { admin: true });

  add("GET", "/api/admin/plugins", () => json(pluginService.adminList()), { admin: true });
  add("POST", "/api/admin/plugins/install", ({ user, body }) => json(pluginService.installBuiltin(String(body.key || ""), user.id)), { admin: true });
  add("GET", "/api/admin/plugins/moli/update", () => json(pluginService.moliUpdateStatus()), { admin: true });
  add("POST", "/api/admin/plugins/moli/check", async () => json(await pluginService.checkMoliUpdates()), { admin: true });
  add("POST", "/api/admin/plugins/moli/upgrade", async ({ body }) => json(await pluginService.upgradeMoli(body)), { admin: true });
  add("POST", "/api/admin/plugins/moli/rollback", async () => json(await pluginService.rollbackMoli()), { admin: true });
  add("GET", "/api/ai/hosts/moli-runtime", ({ req, url }) => {
    const auth = req.headers.get("authorization") || "";
    let token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
    if (!token) token = url.searchParams.get("token") || "";
    const host = token ? db.query("SELECT h.id, h.user_id, h.token_hash, u.banned, u.is_agent FROM ai_hosts h JOIN users u ON u.id = h.user_id WHERE h.token_hash = ?").get(hashToken(token)) : null;
    if (!host || host.banned || host.is_agent) throw new HttpError(401, "AI 工作主机凭据无效", "BAD_HOST_TOKEN");
    const version = String(url.searchParams.get("version") || "").trim();
    const target = String(url.searchParams.get("target") || "").trim();
    const pkg = pluginService.runtimePackage(version, target);
    return new Response(pkg.gzipped, { status: 200, headers: { "content-type": "application/gzip", "content-length": String(pkg.gzipped.length), "cache-control": "no-store", "x-lanlink-moli-version": version, "x-lanlink-moli-target": target } });
  }, { auth: false, parseBody: false });
  add("POST", "/api/admin/plugins/upload", async ({ req, user }) => {
    const declared = Number(req.headers.get("content-length") || 0);
    if (declared > 12 * 1024 * 1024 + 1024) throw new HttpError(413, "插件包过大（上限 12 MB）", "PLUGIN_TOO_LARGE");
    const body = Buffer.from(await req.arrayBuffer());
    return json(await pluginService.installArchive(user.id, req.headers.get("x-file-name") || "plugin.tgz", body));
  }, { admin: true, parseBody: false });
  add("POST", "/api/admin/plugins/:id/reinstall", async ({ user, params }) => json(await pluginService.reinstall(String(params.id), user.id)), { admin: true });
  add("POST", "/api/admin/plugins/:id/uninstall", ({ user, params }) => json(pluginService.uninstall(String(params.id), user.id)), { admin: true });
  add("DELETE", "/api/admin/plugins/:id", ({ params }) => json(pluginService.deletePlugin(String(params.id))), { admin: true });

  add("POST", "/api/admin/users", ({ user, body }) => {
    const username = validateUsername(body.username);
    const password = validatePassword(body.password);
    if (getUserByUsername(username)) throw new HttpError(409, "用户名已被占用", "USERNAME_TAKEN");
    const nickname = String(body.nickname || username).trim().slice(0, 30) || username;
    const role = body.role === "admin" ? "admin" : "member";
    let deptId = null;
    if (body.departmentId !== undefined && body.departmentId !== null && body.departmentId !== "") {
      deptId = parseId(body.departmentId, "部门");
      if (!getDepartment(deptId)) throw new HttpError(400, "部门不存在", "BAD_DEPARTMENT");
    }
    const res = db.query("INSERT INTO users (username, password_hash, nickname, role, department_id, title, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)").run(username, hashPassword(password), nickname, role, deptId, String(body.title || "").slice(0, 40), now());
    broadcast({ type: "directory:update" });
    return json({ user: userDto(getUserRow(Number(res.lastInsertRowid)), { admin: true }) });
  }, { admin: true });

  add("PUT", "/api/admin/users/:id", ({ user, params, body }) => {
    const target = getUserRow(parseId(params.id, "用户"));
    if (!target) throw new HttpError(404, "用户不存在", "NOT_FOUND");
    const nextRole = body.role === undefined ? target.role : (body.role === "admin" ? "admin" : "member");
    if (target.role === "admin" && nextRole !== "admin" && adminCount() <= 1) throw new HttpError(400, "至少需要保留一名管理员", "LAST_ADMIN");
    let deptId = target.department_id ?? null;
    if (body.departmentId !== undefined) {
      if (body.departmentId === null || body.departmentId === "" || body.departmentId === 0) deptId = null;
      else { deptId = parseId(body.departmentId, "部门"); if (!getDepartment(deptId)) throw new HttpError(400, "部门不存在", "BAD_DEPARTMENT"); }
    }
    let nickname = target.nickname;
    if (body.nickname !== undefined) {
      nickname = String(body.nickname || "").trim();
      if (!nickname || nickname.length > 30) throw new HttpError(400, "昵称需为 1–30 个字符", "BAD_NICKNAME");
    }
    const title = body.title === undefined ? target.title : String(body.title || "").slice(0, 40);
    db.query("UPDATE users SET role = ?, department_id = ?, nickname = ?, title = ? WHERE id = ?").run(nextRole, deptId, nickname, title, target.id);
    const row = getUserRow(target.id);
    broadcast({ type: "directory:update" });
    broadcast({ type: "user:update", user: userDto(row) });
    return json({ user: userDto(row, { admin: true }) });
  }, { admin: true });

  add("POST", "/api/admin/users/:id/ban", ({ user, params, body }) => {
    const target = getUserRow(parseId(params.id, "用户"));
    if (!target) throw new HttpError(404, "用户不存在", "NOT_FOUND");
    if (target.id === user.id) throw new HttpError(400, "不能封禁自己", "SELF_ACTION");
    const banned = !!body.banned;
    if (banned && target.role === "admin" && adminCount() <= 1) throw new HttpError(400, "至少需要保留一名可用管理员", "LAST_ADMIN");
    const reason = banned ? String(body.reason || "").trim().slice(0, 200) : "";
    db.query("UPDATE users SET banned = ?, ban_reason = ? WHERE id = ?").run(banned ? 1 : 0, reason, target.id);
    if (banned) {
      db.query("DELETE FROM sessions WHERE user_id = ?").run(target.id);
      closeUserSockets(target.id, "banned");
      aiService.closeHostsForUser(target.id, "banned");
    }
    broadcast({ type: "directory:update" });
    return json({ user: userDto(getUserRow(target.id), { admin: true }) });
  }, { admin: true });

  add("POST", "/api/admin/users/:id/reset-password", ({ params, body }) => {
    const target = getUserRow(parseId(params.id, "用户"));
    if (!target) throw new HttpError(404, "用户不存在", "NOT_FOUND");
    const password = validatePassword(body.newPassword);
    db.query("UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?").run(hashPassword(password), target.id);
    db.query("DELETE FROM sessions WHERE user_id = ?").run(target.id);
    closeUserSockets(target.id, "logout");
    aiService.closeHostsForUser(target.id, "logout");
    broadcast({ type: "directory:update" });
    return json({ ok: true });
  }, { admin: true });

  add("POST", "/api/admin/departments", ({ body }) => {
    const name = String(body.name || "").trim();
    if (!name || name.length > 30) throw new HttpError(400, "部门名称需为 1–30 个字符", "BAD_DEPARTMENT");
    let parentId = null;
    if (body.parentId !== undefined && body.parentId !== null && body.parentId !== "") {
      parentId = parseId(body.parentId, "上级部门");
      if (!getDepartment(parentId)) throw new HttpError(400, "上级部门不存在", "BAD_DEPARTMENT");
    }
    const sort = db.query("SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM departments").get().n;
    const res = db.query("INSERT INTO departments (name, parent_id, sort_order, created_at) VALUES (?, ?, ?, ?)").run(name, parentId, sort, now());
    broadcast({ type: "directory:update" });
    return json({ department: departmentDto(getDepartment(Number(res.lastInsertRowid))) });
  }, { admin: true });

  add("PUT", "/api/admin/departments/:id", ({ params, body }) => {
    const dept = getDepartment(parseId(params.id, "部门"));
    if (!dept) throw new HttpError(404, "部门不存在", "NOT_FOUND");
    let name = dept.name;
    if (body.name !== undefined) { name = String(body.name || "").trim(); if (!name || name.length > 30) throw new HttpError(400, "部门名称需为 1–30 个字符", "BAD_DEPARTMENT"); }
    let parentId = dept.parent_id ?? null;
    if (body.parentId !== undefined) {
      parentId = body.parentId === null || body.parentId === "" || body.parentId === 0 ? null : parseId(body.parentId, "上级部门");
      if (parentId !== null) {
        if (parentId === dept.id) throw new HttpError(400, "部门不能作为自己的上级", "BAD_DEPARTMENT");
        if (!getDepartment(parentId)) throw new HttpError(400, "上级部门不存在", "BAD_DEPARTMENT");
        let cursor = parentId; const seen = new Set();
        while (cursor) { if (cursor === dept.id) throw new HttpError(400, "不能形成循环的部门层级", "BAD_DEPARTMENT"); if (seen.has(cursor)) break; seen.add(cursor); const p = getDepartment(cursor); cursor = p ? p.parent_id : null; }
      }
    }
    db.query("UPDATE departments SET name = ?, parent_id = ? WHERE id = ?").run(name, parentId, dept.id);
    broadcast({ type: "directory:update" });
    return json({ department: departmentDto(getDepartment(dept.id)) });
  }, { admin: true });

  add("DELETE", "/api/admin/departments/:id", ({ params }) => {
    const dept = getDepartment(parseId(params.id, "部门"));
    if (!dept) throw new HttpError(404, "部门不存在", "NOT_FOUND");
    db.query("UPDATE users SET department_id = NULL WHERE department_id = ?").run(dept.id);
    db.query("UPDATE departments SET parent_id = NULL WHERE parent_id = ?").run(dept.id);
    db.query("DELETE FROM departments WHERE id = ?").run(dept.id);
    broadcast({ type: "directory:update" });
    return json({ ok: true });
  }, { admin: true });

  add("GET", "/api/admin/groups", ({ user }) => {
    const rows = db.query("SELECT * FROM conversations WHERE type = 'group' ORDER BY updated_at DESC").all();
    const groups = rows.map((row) => {
      const dto = conversationDto(row.id, user.id);
      const members = getMemberRows(row.id).map(memberDto);
      return { ...dto, members, ownerName: (members.find((m) => m.id === row.owner_id) || {}).nickname || "未知" };
    });
    return json({ groups });
  }, { admin: true });

  // ---------- Friends ----------
  function friendsPayload(userId) {
    const rows = db.query("SELECT f.*, u.username, u.nickname, u.avatar, u.signature, u.title, u.department_id, u.banned, u.last_seen_at, u.role, u.created_at AS user_created_at, d.name AS department_name FROM friendships f JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END LEFT JOIN departments d ON d.id = u.department_id WHERE f.requester_id = ? OR f.addressee_id = ?").all(userId, userId, userId);
    const out = { friends: [], incoming: [], outgoing: [] };
    for (const row of rows) {
      const otherId = row.requester_id === userId ? row.addressee_id : row.requester_id;
      const other = getUserRow(otherId);
      if (!other) continue;
      const dto = userDto(other);
      if (row.status === "accepted") out.friends.push({ ...dto, friendSince: row.responded_at || row.created_at });
      else if (row.addressee_id === userId) out.incoming.push({ requestId: row.id, createdAt: row.created_at, user: dto });
      else out.outgoing.push({ requestId: row.id, createdAt: row.created_at, user: dto });
    }
    return out;
  }
  add("GET", "/api/friends", ({ user }) => json(friendsPayload(user.id)));
  add("POST", "/api/friends/requests", ({ user, body }) => {
    const targetId = parseId(body.userId, "用户");
    if (targetId === user.id) throw new HttpError(400, "不能添加自己为好友", "SELF_ACTION");
    const target = getUserRow(targetId);
    if (!target || target.banned) throw new HttpError(404, "用户不存在", "NOT_FOUND");
    const existing = db.query("SELECT * FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)").get(user.id, targetId, targetId, user.id);
    if (existing && existing.status === "accepted") throw new HttpError(409, "你们已经是好友了", "ALREADY_FRIENDS");
    if (existing && existing.status === "pending") {
      if (existing.requester_id === user.id) throw new HttpError(409, "好友申请已发送，等待对方确认", "PENDING");
      db.query("UPDATE friendships SET status = 'accepted', responded_at = ? WHERE id = ?").run(now(), existing.id);
      sendToUser(user.id, { type: "friend:update" }); sendToUser(targetId, { type: "friend:update" });
      return json({ status: "accepted" });
    }
    if (publicSettings(db).friendOnlyGroupMembers && user.role !== "admin") {
      const shared = db.query("SELECT 1 AS ok FROM conversation_members a JOIN conversation_members b ON a.conversation_id = b.conversation_id JOIN conversations c ON c.id = a.conversation_id WHERE a.user_id = ? AND b.user_id = ? AND c.type = 'group' LIMIT 1").get(user.id, targetId);
      if (!shared) throw new HttpError(403, "当前仅允许添加同一群聊的成员为好友", "FRIEND_SCOPE");
    }
    const res = db.query("INSERT INTO friendships (requester_id, addressee_id, status, created_at) VALUES (?, ?, 'pending', ?)").run(user.id, targetId, now());
    sendToUser(targetId, { type: "friend:update" });
    sendToUser(user.id, { type: "friend:update" });
    return json({ status: "pending", requestId: Number(res.lastInsertRowid) });
  });
  add("POST", "/api/friends/requests/:id/accept", ({ user, params }) => {
    const row = db.query("SELECT * FROM friendships WHERE id = ?").get(parseId(params.id, "申请"));
    if (!row || row.addressee_id !== user.id) throw new HttpError(404, "好友申请不存在", "NOT_FOUND");
    if (row.status === "accepted") return json({ status: "accepted" });
    db.query("UPDATE friendships SET status = 'accepted', responded_at = ? WHERE id = ?").run(now(), row.id);
    sendToUser(row.requester_id, { type: "friend:update" }); sendToUser(row.addressee_id, { type: "friend:update" });
    return json({ status: "accepted" });
  });
  add("POST", "/api/friends/requests/:id/reject", ({ user, params }) => {
    const row = db.query("SELECT * FROM friendships WHERE id = ?").get(parseId(params.id, "申请"));
    if (!row || row.addressee_id !== user.id) throw new HttpError(404, "好友申请不存在", "NOT_FOUND");
    db.query("DELETE FROM friendships WHERE id = ?").run(row.id);
    sendToUser(row.requester_id, { type: "friend:update" }); sendToUser(row.addressee_id, { type: "friend:update" });
    return json({ ok: true });
  });
  add("DELETE", "/api/friends/:userId", ({ user, params }) => {
    const otherId = parseId(params.userId, "用户");
    const info = db.query("DELETE FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)").run(user.id, otherId, otherId, user.id);
    if (!info.changes) throw new HttpError(404, "好友关系不存在", "NOT_FOUND");
    sendToUser(user.id, { type: "friend:update" }); sendToUser(otherId, { type: "friend:update" });
    return json({ ok: true });
  });

  // ---------- Files ----------
  add("POST", "/api/files", async ({ req, user }) => {
    const settings = adminSettings(db);
    const maxBytes = settings.maxUploadMb * 1024 * 1024;
    const declared = Number(req.headers.get("content-length") || 0);
    if (declared > maxBytes) throw new HttpError(413, "文件超过大小限制（" + settings.maxUploadMb + " MB）", "FILE_TOO_LARGE");
    const buf = Buffer.from(await req.arrayBuffer());
    if (!buf.length) throw new HttpError(400, "文件内容为空", "EMPTY_FILE");
    if (buf.length > maxBytes) throw new HttpError(413, "文件超过大小限制（" + settings.maxUploadMb + " MB）", "FILE_TOO_LARGE");
    let name = "未命名文件";
    try { name = sanitizeFileName(decodeURIComponent(req.headers.get("x-file-name") || "未命名文件")); } catch { name = sanitizeFileName(req.headers.get("x-file-name") || "未命名文件"); }
    let mime = String(req.headers.get("x-file-mime") || "application/octet-stream").toLowerCase().slice(0, 120);
    if (!/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(mime)) mime = "application/octet-stream";
    const duration = clampInt(req.headers.get("x-duration"), 0, 86400, 0);
    const id = newId();
    const storageName = id + ".bin";
    await Bun.write(path.join(uploadDir, storageName), buf);
    db.query("INSERT INTO files (id, name, mime, size, storage_name, uploader_id, duration, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, name, mime, buf.length, storageName, user.id, duration, now());
    return json(fileDto(getFileRow(id)));
  }, { parseBody: false });

  add("GET", "/api/files/:id/content", ({ req, url, params }) => {
    const row = getFileRow(params.id);
    if (!row) throw new HttpError(404, "文件不存在", "NOT_FOUND");
    const fullPath = path.join(uploadDir, row.storage_name);
    if (!fs.existsSync(fullPath)) throw new HttpError(404, "文件已被清理", "NOT_FOUND");
    const inlineSafe = row.mime === "application/pdf" || row.mime === "text/plain" || (row.mime.startsWith("image/") && row.mime !== "image/svg+xml") || row.mime.startsWith("audio/") || row.mime.startsWith("video/");
    const wantDownload = url.searchParams.get("download") === "1" || !inlineSafe;
    const headers = new Headers();
    headers.set("Content-Type", wantDownload ? "application/octet-stream" : row.mime);
    headers.set("Content-Disposition", contentDisposition(wantDownload ? "attachment" : "inline", row.name));
    headers.set("Accept-Ranges", "bytes");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Cache-Control", "private, max-age=3600");
    let start = 0, end = row.size - 1, status = 200;
    const range = req.headers.get("range");
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m) {
        if (m[1] === "" && m[2] !== "") { const suffix = Number(m[2]); start = Math.max(0, row.size - suffix); }
        else { start = Number(m[1] || 0); if (m[2] !== "") end = Math.min(row.size - 1, Number(m[2])); }
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= row.size) {
          return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + row.size } });
        }
        status = 206;
        headers.set("Content-Range", "bytes " + start + "-" + end + "/" + row.size);
      }
    }
    headers.set("Content-Length", String(end - start + 1));
    const bf = Bun.file(fullPath);
    const body = status === 206 ? bf.slice(start, end + 1) : bf;
    return new Response(body, { status, headers });
  }, { queryToken: true });

  // ---------- Conversations ----------
  add("GET", "/api/conversations", ({ user }) => json({ conversations: listConversations(user.id) }));
  add("POST", "/api/conversations/direct", ({ user, body }) => {
    const targetId = parseId(body.userId, "用户");
    if (targetId === user.id) throw new HttpError(400, "不能和自己私聊", "SELF_ACTION");
    const target = getUserRow(targetId);
    if (!target || target.banned) throw new HttpError(404, "用户不存在", "NOT_FOUND");
    const key = [user.id, targetId].sort((a, b) => a - b).join(":");
    let conv = db.query("SELECT * FROM conversations WHERE direct_key = ?").get(key);
    let isNew = false;
    if (!conv) {
      const ts = now();
      db.transaction(() => {
        const res = db.query("INSERT INTO conversations (type, name, direct_key, created_at, updated_at) VALUES ('direct', '', ?, ?, ?)").run(key, ts, ts);
        conv = db.query("SELECT * FROM conversations WHERE id = ?").get(Number(res.lastInsertRowid));
        db.query("INSERT INTO conversation_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)").run(conv.id, user.id, ts);
        db.query("INSERT INTO conversation_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)").run(conv.id, targetId, ts);
      })();
      isNew = true;
    }
    if (isNew) {
      sendToUser(user.id, { type: "conversation:new", conversationId: conv.id });
      sendToUser(targetId, { type: "conversation:new", conversationId: conv.id });
    }
    return json({ conversation: conversationDto(conv.id, user.id) });
  });
  add("POST", "/api/conversations/group", ({ user, body }) => {
    if (user.role !== "admin" && !publicSettings(db).allowUserCreateGroup) throw new HttpError(403, "当前仅管理员可以创建群聊", "GROUP_CREATE_DISABLED");
    const name = String(body.name || "").trim();
    if (!name || name.length > 40) throw new HttpError(400, "群名称需为 1–40 个字符", "BAD_GROUP_NAME");
    let ids = Array.isArray(body.memberIds) ? body.memberIds.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0) : [];
    const employeeIds = user.role === "admin" ? employeeAgentUserIds() : new Set();
    ids = [...new Set([user.id, ...ids])].filter((id) => id === user.id || (() => { const u = getUserRow(id); return u && !u.banned && (!u.is_agent || employeeIds.has(u.id)); })());
    if (ids.length < 2) throw new HttpError(400, "群聊至少需要包含你和另一位成员", "TOO_FEW_MEMBERS");
    const ts = now();
    const announcement = String(body.announcement || "").slice(0, 1000);
    let convId;
    db.transaction(() => {
      const res = db.query("INSERT INTO conversations (type, name, owner_id, announcement, created_at, updated_at) VALUES ('group', ?, ?, ?, ?, ?)").run(name, user.id, announcement, ts, ts);
      convId = Number(res.lastInsertRowid);
      for (const id of ids) db.query("INSERT INTO conversation_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)").run(convId, id, id === user.id ? "owner" : "member", ts);
    })();
    insertSystemMessage(convId, user.nickname + " 创建了群聊「" + name + "」");
    for (const id of ids) sendToUser(id, { type: "conversation:new", conversationId: convId });
    return json({ conversation: conversationDto(convId, user.id) });
  });
  add("GET", "/api/conversations/:id", ({ user, params }) => {
    const convId = parseId(params.id, "会话");
    const conv = db.query("SELECT * FROM conversations WHERE id = ?").get(convId);
    if (!conv) throw new HttpError(404, "会话不存在", "NOT_FOUND");
    const member = getMemberRow(convId, user.id);
    if (!member && user.role !== "admin") throw new HttpError(403, "你不在该会话中", "FORBIDDEN");
    const members = getMemberRows(convId).map(memberDto);
    return json({ conversation: conversationDto(convId, user.id), members, myRole: member ? member.role : null, aiRun: aiService.latestRun(convId) });
  });
  add("PUT", "/api/conversations/:id", ({ user, params, body }) => {
    const convId = parseId(params.id, "会话");
    const conv = db.query("SELECT * FROM conversations WHERE id = ?").get(convId);
    if (!conv) throw new HttpError(404, "会话不存在", "NOT_FOUND");
    if (conv.type !== "group") throw new HttpError(400, "私聊会话不能修改群资料", "NOT_GROUP");
    const member = getMemberRow(convId, user.id);
    if (!isGroupManager(conv, member, user)) throw new HttpError(403, "只有群主或管理员可以修改群资料", "FORBIDDEN");
    let name = conv.name, announcement = conv.announcement || "", mutedAll = conv.muted_all ? 1 : 0;
    if (body.name !== undefined) { name = String(body.name || "").trim(); if (!name || name.length > 40) throw new HttpError(400, "群名称需为 1–40 个字符", "BAD_GROUP_NAME"); }
    if (body.announcement !== undefined) announcement = String(body.announcement || "").slice(0, 1000);
    if (body.mutedAll !== undefined) mutedAll = body.mutedAll ? 1 : 0;
    const announceChanged = announcement !== (conv.announcement || "");
    db.query("UPDATE conversations SET name = ?, announcement = ?, muted_all = ?, updated_at = ? WHERE id = ?").run(name, announcement, mutedAll, now(), convId);
    if (announceChanged) insertSystemMessage(convId, user.nickname + " 更新了群公告");
    sendToConversation(convId, { type: "conversation:update", conversationId: convId });
    return json({ conversation: conversationDto(convId, user.id) });
  });
  add("POST", "/api/conversations/:id/members", ({ user, params, body }) => {
    const convId = parseId(params.id, "会话");
    const conv = db.query("SELECT * FROM conversations WHERE id = ?").get(convId);
    if (!conv) throw new HttpError(404, "会话不存在", "NOT_FOUND");
    if (conv.type !== "group") throw new HttpError(400, "私聊不能添加成员", "NOT_GROUP");
    const member = getMemberRow(convId, user.id);
    if (!isGroupManager(conv, member, user)) throw new HttpError(403, "只有群主或管理员可以邀请成员", "FORBIDDEN");
    let ids = Array.isArray(body.userIds) ? body.userIds.map(Number).filter(Number.isInteger) : [];
    const employeeIds = user.role === "admin" ? employeeAgentUserIds() : new Set();
    ids = [...new Set(ids)].filter((id) => { if (getMemberRow(convId, id)) return false; const u = getUserRow(id); return u && !u.banned && (!u.is_agent || employeeIds.has(id)); });
    if (!ids.length) throw new HttpError(400, "没有可添加的新成员", "NO_MEMBERS");
    const ts = now();
    const added = [];
    for (const id of ids) { db.query("INSERT INTO conversation_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)").run(convId, id, ts); added.push(getUserRow(id)); }
    db.query("UPDATE conversations SET updated_at = ? WHERE id = ?").run(ts, convId);
    insertSystemMessage(convId, user.nickname + " 邀请 " + added.map((u) => u.nickname).join("、") + " 加入了群聊");
    for (const id of ids) sendToUser(id, { type: "conversation:new", conversationId: convId });
    sendToConversation(convId, { type: "conversation:update", conversationId: convId });
    return json({ conversation: conversationDto(convId, user.id), added: added.map(userDto) });
  });
  add("DELETE", "/api/conversations/:id/members/:userId", ({ user, params }) => {
    const convId = parseId(params.id, "会话");
    const targetId = parseId(params.userId, "用户");
    const conv = db.query("SELECT * FROM conversations WHERE id = ?").get(convId);
    if (!conv) throw new HttpError(404, "会话不存在", "NOT_FOUND");
    if (conv.type !== "group") throw new HttpError(400, "私聊不能移除成员", "NOT_GROUP");
    const actor = getMemberRow(convId, user.id);
    const target = getMemberRow(convId, targetId);
    if (!target) throw new HttpError(404, "该成员不在群聊中", "NOT_FOUND");
    const leaving = targetId === user.id;
    if (!leaving) {
      if (!isGroupManager(conv, actor, user)) throw new HttpError(403, "只有群主或管理员可以移出成员", "FORBIDDEN");
      if (target.role === "owner" && user.role !== "admin") throw new HttpError(403, "不能移出群主", "FORBIDDEN");
    }
    db.query("DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?").run(convId, targetId);
    const remaining = getMemberRows(convId);
    sendToUser(targetId, { type: "conversation:deleted", conversationId: convId, reason: leaving ? "left" : "removed" });
    if (!remaining.length) {
      db.query("DELETE FROM messages WHERE conversation_id = ?").run(convId);
      db.query("DELETE FROM conversations WHERE id = ?").run(convId);
      return json({ ok: true, left: leaving, deleted: true });
    }
    let newOwnerId = null;
    if (target.role === "owner") {
      const next = remaining.find((m) => m.role === "admin") || remaining[0];
      db.query("UPDATE conversation_members SET role = 'owner' WHERE conversation_id = ? AND user_id = ?").run(convId, next.user_id);
      db.query("UPDATE conversations SET owner_id = ? WHERE id = ?").run(next.user_id, convId);
      newOwnerId = next.user_id;
    }
    insertSystemMessage(convId, leaving ? user.nickname + " 退出了群聊" : user.nickname + " 将 " + (getUserRow(targetId)?.nickname || "成员") + " 移出了群聊");
    if (newOwnerId) insertSystemMessage(convId, "群主已自动转让给 " + (getUserRow(newOwnerId)?.nickname || "新群主"));
    sendToConversation(convId, { type: "conversation:update", conversationId: convId });
    return json({ ok: true, left: leaving });
  });
  add("PUT", "/api/conversations/:id/members/:userId/role", ({ user, params, body }) => {
    const convId = parseId(params.id, "会话");
    const targetId = parseId(params.userId, "用户");
    const conv = db.query("SELECT * FROM conversations WHERE id = ?").get(convId);
    if (!conv || conv.type !== "group") throw new HttpError(404, "群聊不存在", "NOT_FOUND");
    const actor = getMemberRow(convId, user.id);
    if (user.role !== "admin" && !(actor && actor.role === "owner")) throw new HttpError(403, "只有群主可以设置管理员", "FORBIDDEN");
    const target = getMemberRow(convId, targetId);
    if (!target) throw new HttpError(404, "该成员不在群聊中", "NOT_FOUND");
    if (target.role === "owner") throw new HttpError(400, "不能修改群主的角色", "BAD_ROLE");
    const role = body.role === "admin" ? "admin" : "member";
    if (target.role === role) return json({ ok: true });
    db.query("UPDATE conversation_members SET role = ? WHERE conversation_id = ? AND user_id = ?").run(role, convId, targetId);
    insertSystemMessage(convId, user.nickname + (role === "admin" ? " 将 " + (getUserRow(targetId)?.nickname || "成员") + " 设为群管理员" : " 取消了 " + (getUserRow(targetId)?.nickname || "成员") + " 的群管理员身份"));
    sendToConversation(convId, { type: "conversation:update", conversationId: convId });
    return json({ ok: true });
  });
  add("PUT", "/api/conversations/:id/members/:userId/mute", ({ user, params, body }) => {
    const convId = parseId(params.id, "会话");
    const targetId = parseId(params.userId, "用户");
    const conv = db.query("SELECT * FROM conversations WHERE id = ?").get(convId);
    if (!conv || conv.type !== "group") throw new HttpError(404, "群聊不存在", "NOT_FOUND");
    const actor = getMemberRow(convId, user.id);
    if (!isGroupManager(conv, actor, user)) throw new HttpError(403, "只有群主或管理员可以禁言成员", "FORBIDDEN");
    const target = getMemberRow(convId, targetId);
    if (!target) throw new HttpError(404, "该成员不在群聊中", "NOT_FOUND");
    if (target.role === "owner" && user.role !== "admin") throw new HttpError(403, "不能禁言群主", "FORBIDDEN");
    if (targetId === user.id) throw new HttpError(400, "不能禁言自己", "SELF_ACTION");
    const minutes = clampInt(body.minutes, 0, 10080, 0);
    const until = minutes > 0 ? now() + minutes * 60000 : 0;
    db.query("UPDATE conversation_members SET muted_until = ? WHERE conversation_id = ? AND user_id = ?").run(until, convId, targetId);
    const nick = getUserRow(targetId)?.nickname || "成员";
    insertSystemMessage(convId, minutes > 0 ? user.nickname + " 将 " + nick + " 禁言 " + minutes + " 分钟" : user.nickname + " 解除了 " + nick + " 的禁言");
    sendToConversation(convId, { type: "conversation:update", conversationId: convId });
    return json({ ok: true, mutedUntil: until });
  });
  add("PUT", "/api/conversations/:id/settings", ({ user, params, body }) => {
    const convId = parseId(params.id, "会话");
    const member = getMemberRow(convId, user.id);
    if (!member) throw new HttpError(403, "你不在该会话中", "FORBIDDEN");
    const pinned = body.pinned === undefined ? member.pinned : (body.pinned ? 1 : 0);
    const muted = body.muted === undefined ? member.muted : (body.muted ? 1 : 0);
    db.query("UPDATE conversation_members SET pinned = ?, muted = ? WHERE conversation_id = ? AND user_id = ?").run(pinned, muted, convId, user.id);
    sendToUser(user.id, { type: "conversation:update", conversationId: convId });
    return json({ conversation: conversationDto(convId, user.id) });
  });
  add("POST", "/api/conversations/:id/read", ({ user, params }) => {
    const convId = parseId(params.id, "会话");
    const member = getMemberRow(convId, user.id);
    if (!member) throw new HttpError(403, "你不在该会话中", "FORBIDDEN");
    const latest = db.query("SELECT COALESCE(MAX(id), 0) AS m FROM messages WHERE conversation_id = ?").get(convId).m;
    const next = Math.max(member.last_read_id || 0, latest || 0);
    if (next > (member.last_read_id || 0)) db.query("UPDATE conversation_members SET last_read_id = ? WHERE conversation_id = ? AND user_id = ?").run(next, convId, user.id);
    sendToConversation(convId, { type: "conversation:read", conversationId: convId, userId: user.id, lastReadId: next });
    return json({ lastReadId: next });
  });
  add("DELETE", "/api/conversations/:id", ({ user, params }) => {
    const convId = parseId(params.id, "会话");
    const conv = db.query("SELECT * FROM conversations WHERE id = ?").get(convId);
    if (!conv) throw new HttpError(404, "会话不存在", "NOT_FOUND");
    if (conv.type !== "group") throw new HttpError(400, "不能解散私聊", "NOT_GROUP");
    const member = getMemberRow(convId, user.id);
    if (!(user.role === "admin" || (member && member.role === "owner"))) throw new HttpError(403, "只有群主或总管理员可以解散群聊", "FORBIDDEN");
    const ids = db.query("SELECT user_id FROM conversation_members WHERE conversation_id = ?").all(convId);
    for (const row of ids) sendToUser(row.user_id, { type: "conversation:deleted", conversationId: convId, reason: "disbanded" });
    db.transaction(() => {
      db.query("DELETE FROM messages WHERE conversation_id = ?").run(convId);
      db.query("DELETE FROM conversation_members WHERE conversation_id = ?").run(convId);
      db.query("DELETE FROM conversations WHERE id = ?").run(convId);
    })();
    return json({ ok: true });
  });

  add("GET", "/api/conversations/:id/messages", ({ user, params, url }) => {
    const convId = parseId(params.id, "会话");
    const conv = db.query("SELECT * FROM conversations WHERE id = ?").get(convId);
    if (!conv) throw new HttpError(404, "会话不存在", "NOT_FOUND");
    if (!getMemberRow(convId, user.id) && user.role !== "admin") throw new HttpError(403, "你不在该会话中", "FORBIDDEN");
    const members = getMemberRows(convId).map(memberDto);
    const limitRaw = url.searchParams.get("limit");
    const limit = limitRaw === null ? 50 : clampInt(limitRaw, 1, 100, 50);
    const search = (url.searchParams.get("search") || "").trim();
    if (search) {
      const pattern = "%" + escapeLike(search) + "%";
      const rows = db.query("SELECT m.* FROM messages m LEFT JOIN files f ON f.id = m.file_id WHERE m.conversation_id = ? AND m.revoked_at IS NULL AND (m.content LIKE ? ESCAPE '\\' OR f.name LIKE ? ESCAPE '\\') ORDER BY m.id DESC LIMIT 100").all(convId, pattern, pattern);
      return json({ messages: rows.map((r) => hydrateMessage(r, user.id, members)), search: true });
    }
    const around = url.searchParams.get("around");
    if (around) {
      const anchorId = parseId(around, "消息");
      const anchor = db.query("SELECT id FROM messages WHERE id = ? AND conversation_id = ?").get(anchorId, convId);
      if (!anchor) throw new HttpError(404, "消息不存在", "NOT_FOUND");
      const half = Math.max(1, Math.floor(limit / 2));
      const beforeRows = db.query("SELECT * FROM messages WHERE conversation_id = ? AND id <= ? ORDER BY id DESC LIMIT ?").all(convId, anchorId, half + 1).reverse();
      const afterRows = db.query("SELECT * FROM messages WHERE conversation_id = ? AND id > ? ORDER BY id ASC LIMIT ?").all(convId, anchorId, Math.max(1, limit - beforeRows.length));
      const rows = beforeRows.concat(afterRows);
      const first = rows[0], last = rows[rows.length - 1];
      const moreBefore = first ? !!db.query("SELECT 1 AS x FROM messages WHERE conversation_id = ? AND id < ? LIMIT 1").get(convId, first.id) : false;
      const moreAfter = last ? !!db.query("SELECT 1 AS x FROM messages WHERE conversation_id = ? AND id > ? LIMIT 1").get(convId, last.id) : false;
      return json({ messages: rows.map((r) => hydrateMessage(r, user.id, members)), hasMoreBefore: moreBefore, hasMoreAfter: moreAfter });
    }
    const before = url.searchParams.get("before");
    let rows;
    if (before) rows = db.query("SELECT * FROM messages WHERE conversation_id = ? AND id < ? ORDER BY id DESC LIMIT ?").all(convId, parseId(before, "消息"), limit).reverse();
    else rows = db.query("SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?").all(convId, limit).reverse();
    const more = rows.length ? !!db.query("SELECT 1 AS x FROM messages WHERE conversation_id = ? AND id < ? LIMIT 1").get(convId, rows[0].id) : false;
    return json({ messages: rows.map((r) => hydrateMessage(r, user.id, members)), hasMoreBefore: more });
  });

  add("POST", "/api/conversations/:id/messages", ({ user, params, body }) => {
    const convId = parseId(params.id, "会话");
    const conv = db.query("SELECT * FROM conversations WHERE id = ?").get(convId);
    if (!conv) throw new HttpError(404, "会话不存在", "NOT_FOUND");
    const member = getMemberRow(convId, user.id);
    if (!member) throw new HttpError(403, "你不在该会话中", "FORBIDDEN");
    if (conv.type === "group") {
      const manager = user.role === "admin" || member.role === "owner" || member.role === "admin";
      if (conv.muted_all && !manager) throw new HttpError(403, "群主已开启全员禁言，暂时无法发言", "MUTED_ALL");
      if ((member.muted_until || 0) > now() && member.role !== "owner" && user.role !== "admin") throw new HttpError(403, "你已被群主或管理员禁言", "MUTED");
    }
    const type = String(body.type || "text");
    if (!["text", "image", "voice", "video", "file"].includes(type)) throw new HttpError(400, "不支持的消息类型", "BAD_MESSAGE_TYPE");
    let content = String(body.content ?? "").trim();
    if (content.length > 4000) throw new HttpError(400, "消息内容过长（最多 4000 字）", "TOO_LONG");
    let file = null;
    if (type === "text") {
      if (!content) throw new HttpError(400, "消息内容不能为空", "EMPTY_MESSAGE");
    } else {
      const f = getFileRow(String(body.fileId || ""));
      if (!f || f.uploader_id !== user.id) throw new HttpError(400, "附件不存在或无权使用", "BAD_FILE");
      if (type === "image" && !f.mime.startsWith("image/")) throw new HttpError(400, "图片消息只能发送图片文件", "BAD_FILE");
      if (type === "voice" && !f.mime.startsWith("audio/")) throw new HttpError(400, "语音消息只能发送音频文件", "BAD_FILE");
      if (type === "video" && !f.mime.startsWith("video/")) throw new HttpError(400, "视频消息只能发送视频文件", "BAD_FILE");
      if (content.length > 1000) throw new HttpError(400, "附件说明最多 1000 字", "TOO_LONG");
      file = f;
    }
    let mentions = [];
    if (Array.isArray(body.mentions)) {
      const raw = [...new Set(body.mentions.map(Number).filter((n) => Number.isInteger(n)))];
      mentions = raw.filter((id) => id !== user.id && !!getMemberRow(convId, id)).slice(0, 50);
    }
    let replyToId = null;
    if (body.replyToId) {
      const rr = db.query("SELECT * FROM messages WHERE id = ? AND conversation_id = ?").get(parseId(body.replyToId, "回复消息"), convId);
      if (!rr) throw new HttpError(400, "引用的消息不存在", "BAD_REPLY");
      if (rr.revoked_at) throw new HttpError(400, "引用的消息已撤回", "BAD_REPLY");
      replyToId = rr.id;
    }
    let filtered = false;
    if (content) { const c = censorText(content, adminSettings(db).sensitiveWords); content = c.content; filtered = c.filtered; }
    const ts = now();
    const res = db.query("INSERT INTO messages (conversation_id, sender_id, type, content, file_id, reply_to_id, mentions, filtered, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(convId, user.id, type, content, file ? file.id : null, replyToId, JSON.stringify(mentions), filtered ? 1 : 0, ts);
    db.query("UPDATE conversations SET updated_at = ? WHERE id = ?").run(ts, convId);
    db.query("UPDATE conversation_members SET last_read_id = MAX(last_read_id, ?) WHERE conversation_id = ? AND user_id = ?").run(Number(res.lastInsertRowid), convId, user.id);
    const row = db.query("SELECT * FROM messages WHERE id = ?").get(Number(res.lastInsertRowid));
    const msg = hydrateMessage(row, user.id, getMemberRows(convId).map(memberDto));
    sendToConversation(convId, { type: "message:new", message: msg });
    try { aiService.onUserMessage(convId, msg, user); } catch (err) { if (!options.quiet) console.error("[LANLink AI]", err); }
    return json({ message: msg });
  });

  add("POST", "/api/messages/:id/revoke", ({ user, params }) => {
    const msgId = parseId(params.id, "消息");
    const row = db.query("SELECT * FROM messages WHERE id = ?").get(msgId);
    if (!row) throw new HttpError(404, "消息不存在", "NOT_FOUND");
    const conv = db.query("SELECT * FROM conversations WHERE id = ?").get(row.conversation_id);
    const member = getMemberRow(row.conversation_id, user.id);
    const allowed = row.sender_id === user.id || user.role === "admin" || (conv && conv.type === "group" && member && (member.role === "owner" || member.role === "admin"));
    if (!allowed) throw new HttpError(403, "无权撤回这条消息", "FORBIDDEN");
    if (!row.sender_id) throw new HttpError(400, "系统消息不能撤回", "BAD_MESSAGE");
    if (row.revoked_at) throw new HttpError(409, "该消息已经撤回", "ALREADY_REVOKED");
    db.query("UPDATE messages SET revoked_at = ?, revoked_by = ?, content = '', file_id = NULL, mentions = '[]', filtered = 0 WHERE id = ?").run(now(), user.id, msgId);
    const updated = db.query("SELECT * FROM messages WHERE id = ?").get(msgId);
    const dto = hydrateMessage(updated, user.id, getMemberRows(row.conversation_id).map(memberDto));
    sendToConversation(row.conversation_id, { type: "message:update", message: dto });
    return json({ message: dto });
  });

  // ---------- Signed update center ----------
  add("GET", "/api/updates/status", () => json(updateService.publicState()), { auth: false });
  add("GET", "/api/updates/client", async ({ url }) => json(await updateService.clientInfo(
    url.searchParams.get("kind") || "current", url.searchParams.get("platform") || "",
    url.searchParams.get("arch") || "", url.searchParams.get("version") || "0.0.0"
  )));
  add("GET", "/api/admin/updates", () => json(updateService._status(true)), { admin: true });
  add("POST", "/api/admin/updates/check", async () => json(await updateService.check()), { admin: true });
  add("POST", "/api/admin/updates/install", () => json(updateService.adminAction("install")), { admin: true });
  add("POST", "/api/admin/updates/cancel", () => json(updateService.cancel()), { admin: true });

  // ---------- WebSocket + static serving ----------
  async function serveStatic(pathname, req) {
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method Not Allowed", { status: 405 });
    let key = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    let found = false, data = null, ext = path.extname(key).toLowerCase();
    if (webSource.kind === "disk") {
      let filePath = path.resolve(webSource.dir, key);
      if (!filePath.startsWith(webSource.dir + path.sep)) return new Response("Forbidden", { status: 403 });
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        if (ext) return new Response("Not Found", { status: 404 });
        key = "index.html"; filePath = path.join(webSource.dir, key); ext = ".html";
      }
      if (!fs.existsSync(filePath)) return new Response("Not Found", { status: 404 });
      data = Bun.file(filePath);
      found = true;
    } else {
      let entry = webSource.assets[key];
      if (!entry && !ext) { key = "index.html"; entry = webSource.assets[key]; ext = ".html"; }
      if (entry) { data = Buffer.from(entry.data, "base64"); found = true; }
    }
    if (!found) return new Response("Not Found", { status: 404 });
    const headers = {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-store" : "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    };
    if (ext === ".html") { headers["X-Frame-Options"] = "SAMEORIGIN"; }
    if (req.method === "HEAD") return new Response(null, { status: 200, headers });
    return new Response(data, { status: 200, headers });
  }

  const server = Bun.serve({
    port: options.port ?? 3210,
    hostname: options.hostname || "0.0.0.0",
    maxRequestBodySize: 210 * 1024 * 1024,
    development: false,
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === "/ws") {
        try {
          const auth = authenticate(req, url, true);
          const ok = srv.upgrade(req, { data: { userId: auth.user.id, sessionId: auth.session.id, role: auth.user.role } });
          if (ok) return;
          return new Response("WebSocket upgrade failed", { status: 400 });
        } catch (err) {
          if (err instanceof HttpError) return json({ error: { code: err.code, message: err.message } }, err.status);
          return new Response("Bad request", { status: 400 });
        }
      }
      if (url.pathname === "/ws/remote") {
        try {
          const auth = authenticate(req, url, true);
          const ok = srv.upgrade(req, { data: { kind: "remote", userId: auth.user.id, sessionId: auth.session.id } });
          if (ok) return;
          return new Response("WebSocket upgrade failed", { status: 400 });
        } catch (err) {
          if (err instanceof HttpError) return json({ error: { code: err.code, message: err.message } }, err.status);
          return new Response("Bad request", { status: 400 });
        }
      }
      if (url.pathname === "/api/ai/hosts/ws") {
        const hostToken = url.searchParams.get("token") || "";
        const host = hostToken ? db.query("SELECT h.id, h.user_id, h.name, u.banned, u.is_agent FROM ai_hosts h JOIN users u ON u.id = h.user_id WHERE h.token_hash = ?").get(hashToken(hostToken)) : null;
        if (!host || host.banned || host.is_agent) return json({ error: { code: "BAD_HOST_TOKEN", message: "AI 工作主机凭据无效" } }, 401);
        const ok = srv.upgrade(req, { data: { kind: "aiHost", hostId: host.id, userId: host.user_id } });
        if (ok) return;
        return new Response("WebSocket upgrade failed", { status: 400 });
      }
      let pathname = url.pathname;
      if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);
      let match = null;
      for (const route of routes) {
        if (route.method !== req.method) continue;
        const m = route.re.exec(pathname);
        if (m) { match = { route, values: m }; break; }
      }
      if (match) {
        try {
          const ctx = { req, url, params: paramsOf(match.route, match.values), body: {}, user: null, session: null, token: null };
          if (match.route.auth) {
            const auth = authenticate(req, url, match.route.queryToken);
            ctx.user = auth.user; ctx.session = auth.session; ctx.token = auth.token;
          }
          if (match.route.admin && ctx.user.role !== "admin") throw new HttpError(403, "需要总管理员权限", "ADMIN_ONLY");
          if (match.route.parseBody && (req.method === "POST" || req.method === "PUT" || req.method === "PATCH")) ctx.body = await readJsonBody(req);
          const result = await match.route.handler(ctx);
          return result instanceof Response ? result : json(result);
        } catch (err) {
          if (err instanceof HttpError) return json({ error: { code: err.code, message: err.message } }, err.status);
          if (!options.quiet) console.error("[LANLink API]", req.method, pathname, err);
          return json({ error: { code: "INTERNAL", message: "服务器内部错误" } }, 500);
        }
      }
      if (pathname.startsWith("/api/")) return json({ error: { code: "NOT_FOUND", message: "接口不存在" } }, 404);
      try { return await serveStatic(pathname, req); }
      catch (err) { if (!options.quiet) console.error("[LANLink static]", err); return new Response("Not Found", { status: 404 }); }
    },
    websocket: {
      open(ws) {
        const meta = ws.data;
        if (!meta || closing) { try { ws.close(1001, "closing"); } catch {} return; }
        if (meta.kind === "aiHost") {
          const host = db.query("SELECT * FROM ai_hosts WHERE id = ? AND user_id = ?").get(meta.hostId, meta.userId);
          if (!host) { try { ws.close(4001, "host removed"); } catch {} return; }
          aiService.hostConnected(ws, host);
          return;
        }
        if (meta.kind === "remote") { remoteService.open(ws, meta); return; }
        wsMeta.set(ws, meta);
        let set = socketsByUser.get(meta.userId);
        const wasOnline = !!set && set.size > 0;
        if (!set) { set = new Set(); socketsByUser.set(meta.userId, set); }
        set.add(ws);
        sendJson(ws, { type: "hello", onlineUserIds: [...socketsByUser.keys()] });
        if (updateService.loaded) sendJson(ws, { type: "update:notice", ...updateService._status(meta.role === "admin") });
        if (!wasOnline) broadcast({ type: "presence:update", userId: meta.userId, online: true });
      },
      message(ws, raw) {
        if (ws.data?.kind === "remote") {
          try { remoteService.message(ws, raw); } catch (err) { if (!options.quiet) console.error("[LANLink remote]", err); }
          return;
        }
        let msg;
        try { msg = JSON.parse(String(raw)); } catch { return; }
        if (!msg || typeof msg !== "object") return;
        if (ws.data?.kind === "aiHost") {
          try { aiService.hostMessage(ws, msg); } catch (err) { if (!options.quiet) console.error("[LANLink AI host]", err); }
          return;
        }
        if (msg.type === "ping") { sendJson(ws, { type: "pong", time: now() }); return; }
        if (String(msg.type || "").startsWith("call:")) { try { handleCallSignal(ws, msg); } catch {} }
      },
      close(ws) {
        if (ws.data?.kind === "aiHost") { aiService.hostDisconnected(ws); return; }
        if (ws.data?.kind === "remote") { remoteService.close(ws); return; }
        const meta = wsMeta.get(ws);
        if (!meta) return;
        wsMeta.delete(ws);
        const set = socketsByUser.get(meta.userId);
        if (set) set.delete(ws);
        endCallsForUser(meta.userId, "disconnected");
        if (set && set.size === 0) {
          socketsByUser.delete(meta.userId);
          const ts = now();
          db.query("UPDATE users SET last_seen_at = ? WHERE id = ?").run(ts, meta.userId);
          broadcast({ type: "presence:update", userId: meta.userId, online: false, lastSeenAt: ts });
        }
      },
    },
  });

  let updateBroadcastQueued = false;
  const broadcastUpdate = () => {
    if (updateBroadcastQueued) return;
    updateBroadcastQueued = true;
    setTimeout(() => {
      updateBroadcastQueued = false;
      if (closing || stopped) return;
      for (const set of socketsByUser.values()) for (const ws of set) { try { sendJson(ws, { type: "update:notice", ...updateService._status(wsMeta.get(ws)?.role === "admin") }); } catch {} }
    }, 40).unref?.();
  };
  updateService.onUpdate = broadcastUpdate;
  let updateTimer = null;
  if (updateService.enabled && options.updateAutoCheck) {
    updateTimer = setInterval(() => { updateService.check().catch(() => {}); }, 30 * 60 * 1000);
    updateTimer.unref?.();
    const first = setTimeout(() => { updateService.check().catch(() => {}); }, 1500);
    first.unref?.();
  }

  frpService.setLocalPort(server.port);
  await frpService.autoStart();

  const sweep = setInterval(() => {
    try { remoteService.sweep(); } catch {}
    for (const [id, call] of [...calls.entries()]) {
      if (call.status === "ringing" && now() - call.createdAt > 60000) {
        sendToUser(call.fromUserId, { type: "call:ended", callId: id, reason: "timeout" });
        sendToUser(call.toUserId, { type: "call:ended", callId: id, reason: "timeout" });
        calls.delete(id);
      }
    }
  }, 15000);
  if (typeof sweep.unref === "function") sweep.unref();

  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true; closing = true;
    clearInterval(sweep);
    if (updateTimer) clearInterval(updateTimer);
    try { aiService.stop(); } catch {}
    try { dshUpgradeService.stop(); } catch {}
    try { updateService.stop(); } catch {}
    try { remoteService.stop(); } catch {}
    try { await frpService.stop(); } catch {}
    for (const set of socketsByUser.values()) for (const ws of set) { try { ws.close(1001, "server stopping"); } catch {} }
    socketsByUser.clear(); wsMeta.clear(); calls.clear();
    try { await server.stop(true); } catch {}
    closeDatabase(db);
  }
  if (options.autoStopOnSignal !== false) {
    process.once("SIGINT", () => { stop().then(() => process.exit(0)); });
    process.once("SIGTERM", () => { stop().then(() => process.exit(0)); });
  }
  return { server, db, port: server.port, hostname: server.hostname, dataDir, uploadDir, bootstrap, stop, version: VERSION, pluginService, aiService, remoteService, frpService, orgService, dshUpgradeService, updateService };
}
