import { HttpError, now } from "./util.mjs";

const REQUEST_TTL_MS = 60000;
const MAX_PENDING_PER_DEVICE = 5;
const MAX_PENDING_PER_REQUESTER = 3;
const MAX_FRAME_BYTES = 4 * 1024 * 1024;
const MAX_NOTE = 200;
// Phones/tablets may watch a shared screen but never send keyboard or mouse input.
// Desktop clients identify themselves with platform strings such as win32/darwin/linux.
const MOBILE_PLATFORM = /android|ios|iphone|ipad|harmony|mobile/i;

function bool(v, fallback = false) {
  if (v === undefined || v === null) return fallback;
  return v === true || v === 1 || v === "1" || v === "true";
}
function text(v, max) {
  return String(v === undefined || v === null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}
function numberIn(value, min, max, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
function asBytes(raw) {
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  return null;
}
function sanitizeInput(event) {
  if (!event || typeof event !== "object") return null;
  if (event.kind === "mouse") {
    if (!["move", "down", "up", "wheel"].includes(event.action)) return null;
    const out = {
      kind: "mouse", action: event.action,
      x: numberIn(event.x, 0, 1, 0), y: numberIn(event.y, 0, 1, 0),
    };
    if (["down", "up"].includes(event.action)) {
      out.button = ["left", "right", "middle"].includes(event.button) ? event.button : "left";
    }
    if (event.action === "wheel") out.deltaY = numberIn(event.deltaY, -2000, 2000, 0);
    return out;
  }
  if (event.kind === "key") {
    if (!["down", "up"].includes(event.action)) return null;
    const vk = Number(event.vk);
    if (!Number.isInteger(vk) || vk < 1 || vk > 254) return null;
    return { kind: "key", action: event.action, vk };
  }
  if (event.kind === "text") {
    const s = String(event.text === undefined || event.text === null ? "" : event.text).slice(0, 512);
    if (!s) return null;
    return { kind: "text", text: s };
  }
  return null;
}

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS remote_devices (",
  "  device_id TEXT PRIMARY KEY,",
  "  user_id INTEGER NOT NULL,",
  "  name TEXT NOT NULL DEFAULT '',",
  "  platform TEXT NOT NULL DEFAULT '',",
  "  app_version TEXT NOT NULL DEFAULT '',",
  "  capable INTEGER NOT NULL DEFAULT 0,",
  "  allow_assist INTEGER NOT NULL DEFAULT 1,",
  "  allow_control INTEGER NOT NULL DEFAULT 1,",
  "  created_at INTEGER NOT NULL,",
  "  last_seen_at INTEGER NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_remote_devices_user ON remote_devices(user_id);",
  "CREATE TABLE IF NOT EXISTS remote_sessions (",
  "  id INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  requester_user_id INTEGER NOT NULL,",
  "  requester_device_id TEXT NOT NULL,",
  "  requester_device_name TEXT NOT NULL DEFAULT '',",
  "  target_user_id INTEGER NOT NULL,",
  "  target_device_id TEXT NOT NULL,",
  "  target_device_name TEXT NOT NULL DEFAULT '',",
  "  requested_mode TEXT NOT NULL CHECK (requested_mode IN ('assist','control')),",
  "  granted_mode TEXT CHECK (granted_mode IS NULL OR granted_mode IN ('assist','control')),",
  "  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','rejected','expired','cancelled','ended')),",
  "  note TEXT NOT NULL DEFAULT '',",
  "  created_at INTEGER NOT NULL,",
  "  expires_at INTEGER NOT NULL,",
  "  accepted_at INTEGER,",
  "  ended_at INTEGER,",
  "  ended_by INTEGER,",
  "  end_reason TEXT NOT NULL DEFAULT ''",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_remote_sessions_target ON remote_sessions(target_device_id, status);",
  "CREATE INDEX IF NOT EXISTS idx_remote_sessions_requester ON remote_sessions(requester_device_id, status);",
  "CREATE INDEX IF NOT EXISTS idx_remote_sessions_users ON remote_sessions(requester_user_id, target_user_id, ended_at);",
].join("\n");

const SESSION_SELECT = "SELECT s.*, ru.nickname AS requester_nickname, ru.username AS requester_username, ru.avatar AS requester_avatar, tu.nickname AS target_nickname, tu.username AS target_username, tu.avatar AS target_avatar FROM remote_sessions s JOIN users ru ON ru.id = s.requester_user_id JOIN users tu ON tu.id = s.target_user_id ";

export class RemoteService {
  constructor({ db }) {
    this.db = db;
    this.conns = new Map();
    this.deviceSockets = new Map();
    this.timers = new Map();
    this.db.exec(SCHEMA);
    this._recoverOnStart();
  }

  _recoverOnStart() {
    const ts = now();
    this.db.query("UPDATE remote_sessions SET status = 'ended', ended_at = ?, ended_by = NULL, end_reason = 'server_restart' WHERE status = 'active'").run(ts);
    this.db.query("UPDATE remote_sessions SET status = 'expired', ended_at = ?, end_reason = 'server_restart' WHERE status = 'pending'").run(ts);
  }

  _sessionRow(id) {
    return this.db.query(SESSION_SELECT + "WHERE s.id = ?").get(Number(id));
  }
  _dto(row) {
    if (!row) return null;
    return {
      id: row.id,
      requesterUserId: row.requester_user_id,
      requesterNickname: row.requester_nickname || "",
      requesterUsername: row.requester_username || "",
      requesterAvatar: row.requester_avatar || "",
      requesterDeviceId: row.requester_device_id,
      requesterDeviceName: row.requester_device_name || "",
      targetUserId: row.target_user_id,
      targetNickname: row.target_nickname || "",
      targetUsername: row.target_username || "",
      targetAvatar: row.target_avatar || "",
      targetDeviceId: row.target_device_id,
      targetDeviceName: row.target_device_name || "",
      requestedMode: row.requested_mode,
      grantedMode: row.granted_mode || null,
      status: row.status,
      note: row.note || "",
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      acceptedAt: row.accepted_at || null,
      endedAt: row.ended_at || null,
      endedBy: row.ended_by || null,
      endReason: row.end_reason || "",
    };
  }
  _deviceDto(row, viewerId) {
    return {
      userId: row.user_id, nickname: row.nickname || "", username: row.username || "", avatar: row.avatar || "",
      deviceId: row.device_id, name: row.name || "", platform: row.platform || "",
      appVersion: row.app_version || "", capable: !!row.capable,
      allowAssist: !!row.allow_assist, allowControl: !!row.allow_control,
      online: this.deviceSockets.has(row.device_id), lastSeenAt: row.last_seen_at || null,
      createdAt: row.created_at || null, self: row.user_id === viewerId,
    };
  }
  devices(viewerId) {
    const rows = this.db.query("SELECT d.*, u.nickname, u.username, u.avatar FROM remote_devices d JOIN users u ON u.id = d.user_id WHERE u.banned = 0 AND u.is_agent = 0 ORDER BY d.last_seen_at DESC").all();
    const list = rows.map((r) => this._deviceDto(r, viewerId));
    list.sort((a, b) => (Number(b.online) - Number(a.online)) || (Number(b.self) - Number(a.self)) || (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
    return list;
  }
  _pendingForDevice(deviceId) {
    return this.db.query(SESSION_SELECT + "WHERE s.status = 'pending' AND (s.requester_device_id = ? OR s.target_device_id = ?) ORDER BY s.id DESC").all(deviceId, deviceId).map((r) => this._dto(r));
  }
  _activeForDevice(deviceId) {
    return this.db.query(SESSION_SELECT + "WHERE s.status = 'active' AND (s.requester_device_id = ? OR s.target_device_id = ?) ORDER BY s.id DESC").all(deviceId, deviceId).map((r) => this._dto(r));
  }
  historyForUser(userId) {
    return this.db.query(SESSION_SELECT + "WHERE (s.requester_user_id = ? OR s.target_user_id = ?) AND s.status NOT IN ('pending','active') ORDER BY COALESCE(s.ended_at, s.created_at) DESC, s.id DESC LIMIT 20").all(userId, userId).map((r) => this._dto(r));
  }

  _send(ws, payload) {
    if (!ws) return false;
    try { ws.send(JSON.stringify(payload)); return true; } catch { return false; }
  }
  _sendDevice(deviceId, payload) {
    const ws = this.deviceSockets.get(deviceId);
    if (!ws) return false;
    return this._send(ws, payload);
  }
  _sendError(ws, code, message, action = "") {
    this._send(ws, { type: "remote:error", code, message, action });
  }
  _broadcastDevices() {
    for (const [deviceId, ws] of [...this.deviceSockets.entries()]) {
      const conn = this.conns.get(ws);
      if (!conn) continue;
      this._send(ws, { type: "remote:devices", devices: this.devices(conn.userId) });
    }
  }
  _clearTimer(id) {
    const t = this.timers.get(Number(id));
    if (t) { try { clearTimeout(t); } catch {} this.timers.delete(Number(id)); }
  }
  _scheduleExpire(id) {
    this._clearTimer(id);
    const timer = setTimeout(() => {
      this.timers.delete(Number(id));
      try { this._expirePending(Number(id), "timeout"); } catch {}
    }, REQUEST_TTL_MS);
    if (typeof timer.unref === "function") timer.unref();
    this.timers.set(Number(id), timer);
  }
  _expirePending(id, reason) {
    const row = this._sessionRow(id);
    if (!row || row.status !== "pending") return;
    this._clearTimer(id);
    this.db.query("UPDATE remote_sessions SET status = 'expired', ended_at = ?, end_reason = ? WHERE id = ? AND status = 'pending'").run(now(), reason, id);
    const updated = this._sessionRow(id);
    this._sendDevice(updated.requester_device_id, { type: "remote:request:update", request: this._dto(updated) });
    this._sendDevice(updated.target_device_id, { type: "remote:request:update", request: this._dto(updated) });
  }
  sweep(at = now()) {
    const rows = this.db.query("SELECT id FROM remote_sessions WHERE status = 'pending' AND expires_at <= ?").all(at);
    for (const row of rows) this._expirePending(row.id, "timeout");
  }

  open(ws, meta) {
    this.conns.set(ws, { ws, userId: meta.userId, sessionId: meta.sessionId, deviceId: null, capable: false, name: "", platform: "", mobile: false });
  }

  message(ws, raw) {
    const conn = this.conns.get(ws);
    if (!conn) return;
    const bytes = asBytes(raw);
    if (bytes) { this._onBinary(conn, bytes); return; }
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (!msg || typeof msg !== "object") return;
    try {
      if (msg.type === "remote:hello") this._hello(conn, msg);
      else if (msg.type === "remote:preferences") this._preferences(conn, msg);
      else if (msg.type === "remote:request") this._request(conn, msg);
      else if (msg.type === "remote:respond") this._respond(conn, msg);
      else if (msg.type === "remote:cancel") this._cancel(conn, msg);
      else if (msg.type === "remote:end") this._end(conn, msg);
      else if (msg.type === "remote:input") this._input(conn, msg);
    } catch (err) {
      if (err instanceof RemoteError) this._sendError(ws, err.code, err.message, err.action);
      else { try { console.error("[LANLink remote]", err); } catch {} }
    }
  }

  _requireRegistered(conn) {
    if (!conn.deviceId) throw new RemoteError("REMOTE_NOT_READY", "设备尚未完成远程桌面注册");
    return conn;
  }
  _hello(conn, msg) {
    const userId = conn.userId;
    const deviceId = String(msg.deviceId || "");
    const pattern = new RegExp("^u" + userId + "_[A-Za-z0-9_-]{6,80}$");
    if (!pattern.test(deviceId)) throw new RemoteError("REMOTE_BAD_DEVICE", "设备标识无效", "hello");
    const existing = this.db.query("SELECT user_id FROM remote_devices WHERE device_id = ?").get(deviceId);
    if (existing && existing.user_id !== userId) throw new RemoteError("REMOTE_BAD_DEVICE", "设备标识无效", "hello");
    const ts = now();
    const name = text(msg.name, 60) || "未命名设备";
    const platform = text(msg.platform, 30);
    const appVersion = text(msg.appVersion, 30);
    const capable = bool(msg.capable) ? 1 : 0;
    this.db.query("INSERT INTO remote_devices (device_id, user_id, name, platform, app_version, capable, allow_assist, allow_control, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?) ON CONFLICT(device_id) DO UPDATE SET user_id = excluded.user_id, name = excluded.name, platform = excluded.platform, app_version = excluded.app_version, capable = excluded.capable, last_seen_at = excluded.last_seen_at").run(deviceId, userId, name, platform, appVersion, capable, ts, ts);
    const previousWs = this.deviceSockets.get(deviceId);
    if (previousWs && previousWs !== conn.ws) {
      try { previousWs.close(4003, "replaced by a newer connection"); } catch {}
    }
    this.deviceSockets.set(deviceId, conn.ws);
    conn.deviceId = deviceId; conn.capable = !!capable; conn.name = name;
    conn.platform = platform; conn.mobile = MOBILE_PLATFORM.test(platform);
    const row = this.db.query("SELECT d.*, u.nickname, u.username, u.avatar FROM remote_devices d JOIN users u ON u.id = d.user_id WHERE d.device_id = ?").get(deviceId);
    this._send(conn.ws, {
      type: "remote:welcome", deviceId,
      device: row ? this._deviceDto(row, userId) : null,
      devices: this.devices(userId),
      pending: this._pendingForDevice(deviceId),
      active: this._activeForDevice(deviceId),
      history: this.historyForUser(userId),
    });
    this._broadcastDevices();
  }

  _preferences(conn, msg) {
    this._requireRegistered(conn);
    const cur = this.db.query("SELECT * FROM remote_devices WHERE device_id = ?").get(conn.deviceId);
    if (!cur) throw new RemoteError("REMOTE_NOT_READY", "设备尚未完成远程桌面注册");
    const allowAssist = msg.allowAssist === undefined ? !!cur.allow_assist : bool(msg.allowAssist);
    const allowControl = msg.allowControl === undefined ? !!cur.allow_control : bool(msg.allowControl);
    this.db.query("UPDATE remote_devices SET allow_assist = ?, allow_control = ? WHERE device_id = ?").run(allowAssist ? 1 : 0, allowControl ? 1 : 0, conn.deviceId);
    this._broadcastDevices();
  }

  _request(conn, msg) {
    this._requireRegistered(conn);
    const mode = msg.mode === "control" ? "control" : msg.mode === "assist" ? "assist" : "";
    if (!mode) throw new RemoteError("REMOTE_BAD_MODE", "远程请求模式无效", "request");
    if (mode === "control" && conn.mobile) throw new RemoteError("REMOTE_VIEW_ONLY", "移动端只能查看远程画面，不能控制鼠标键盘", "request");
    const targetDeviceId = String(msg.targetDeviceId || "");
    if (targetDeviceId === conn.deviceId) throw new RemoteError("REMOTE_SELF", "不能向当前设备发起远程请求", "request");
    const target = this.db.query("SELECT d.*, u.banned, u.is_agent FROM remote_devices d JOIN users u ON u.id = d.user_id WHERE d.device_id = ?").get(targetDeviceId);
    if (!target || target.banned || target.is_agent) throw new RemoteError("REMOTE_NOT_FOUND", "目标设备不存在", "request");
    if (!this.deviceSockets.has(targetDeviceId)) throw new RemoteError("REMOTE_OFFLINE", "对方设备当前离线", "request");
    if (!target.capable) throw new RemoteError("REMOTE_UNSUPPORTED", "对方设备不支持远程桌面", "request");
    const targetConn = this.conns.get(this.deviceSockets.get(targetDeviceId));
    if (mode === "control" && (!targetConn || targetConn.platform !== "win32")) throw new RemoteError("REMOTE_VIEW_ONLY", "目标设备仅支持查看，不能接收远程鼠标键盘控制", "request");
    if (mode === "assist" && !target.allow_assist) throw new RemoteError("REMOTE_DISABLED", "对方已关闭远程协助", "request");
    if (mode === "control" && !target.allow_control) throw new RemoteError("REMOTE_DISABLED", "对方已关闭远程控制", "request");
    const active = this.db.query("SELECT id FROM remote_sessions WHERE status = 'active' AND requester_device_id = ? AND target_device_id = ?").get(conn.deviceId, targetDeviceId);
    if (active) throw new RemoteError("REMOTE_ALREADY", "已有与此设备的进行中会话", "request");
    const pendingDup = this.db.query("SELECT id FROM remote_sessions WHERE status = 'pending' AND requester_device_id = ? AND target_device_id = ?").get(conn.deviceId, targetDeviceId);
    if (pendingDup) throw new RemoteError("REMOTE_PENDING", "已有待对方确认的请求", "request");
    const outCount = this.db.query("SELECT COUNT(*) AS n FROM remote_sessions WHERE status = 'pending' AND requester_device_id = ?").get(conn.deviceId).n;
    if (outCount >= MAX_PENDING_PER_REQUESTER) throw new RemoteError("REMOTE_RATE", "待确认的请求过多，请稍后再试", "request");
    const inCount = this.db.query("SELECT COUNT(*) AS n FROM remote_sessions WHERE status = 'pending' AND target_device_id = ?").get(targetDeviceId).n;
    if (inCount >= MAX_PENDING_PER_DEVICE) throw new RemoteError("REMOTE_BUSY", "对方收到的请求过多，请稍后再试", "request");
    const ts = now();
    const note = text(msg.note, MAX_NOTE);
    const res = this.db.query("INSERT INTO remote_sessions (requester_user_id, requester_device_id, requester_device_name, target_user_id, target_device_id, target_device_name, requested_mode, status, note, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)").run(conn.userId, conn.deviceId, conn.name, target.user_id, targetDeviceId, target.name || "", mode, note, ts, ts + REQUEST_TTL_MS);
    const id = Number(res.lastInsertRowid);
    this._scheduleExpire(id);
    const dto = this._dto(this._sessionRow(id));
    this._sendDevice(conn.deviceId, { type: "remote:request:created", request: dto });
    this._sendDevice(targetDeviceId, { type: "remote:request:new", request: dto });
  }

  _respond(conn, msg) {
    this._requireRegistered(conn);
    const id = Number(msg.id);
    const row = this._sessionRow(id);
    if (!row) throw new RemoteError("REMOTE_NOT_FOUND", "远程请求不存在", "respond");
    if (row.target_device_id !== conn.deviceId) throw new RemoteError("REMOTE_FORBIDDEN", "只有被请求的设备可以处理此请求", "respond");
    if (row.status !== "pending") throw new RemoteError("REMOTE_NOT_PENDING", "该请求已失效或已处理", "respond");
    if (!this.deviceSockets.has(row.requester_device_id)) throw new RemoteError("REMOTE_OFFLINE", "请求方设备已离线", "respond");
    this._clearTimer(id);
    const ts = now();
    if (bool(msg.accept)) {
      let grantedMode = "assist";
      const requesterConn = this.conns.get(this.deviceSockets.get(row.requester_device_id));
      if (row.requested_mode === "control" && msg.grantedMode === "control" && !requesterConn?.mobile && conn.platform === "win32") grantedMode = "control";
      this.db.query("UPDATE remote_sessions SET status = 'active', granted_mode = ?, accepted_at = ?, expires_at = 0, ended_at = NULL, end_reason = '' WHERE id = ?").run(grantedMode, ts, id);
      const session = this._dto(this._sessionRow(id));
      this._sendDevice(row.requester_device_id, { type: "remote:session:started", session });
      this._sendDevice(row.target_device_id, { type: "remote:session:started", session });
    } else {
      this.db.query("UPDATE remote_sessions SET status = 'rejected', ended_at = ?, ended_by = ?, end_reason = 'rejected' WHERE id = ?").run(ts, conn.userId, id);
      const request = this._dto(this._sessionRow(id));
      this._sendDevice(row.requester_device_id, { type: "remote:request:update", request });
      this._sendDevice(row.target_device_id, { type: "remote:request:update", request });
    }
  }

  _cancel(conn, msg) {
    this._requireRegistered(conn);
    const id = Number(msg.id);
    const row = this._sessionRow(id);
    if (!row) throw new RemoteError("REMOTE_NOT_FOUND", "远程请求不存在", "cancel");
    if (row.requester_device_id !== conn.deviceId) throw new RemoteError("REMOTE_FORBIDDEN", "只有请求方可以取消请求", "cancel");
    if (row.status !== "pending") throw new RemoteError("REMOTE_NOT_PENDING", "该请求已失效或已处理", "cancel");
    this._clearTimer(id);
    this.db.query("UPDATE remote_sessions SET status = 'cancelled', ended_at = ?, ended_by = ?, end_reason = 'cancelled' WHERE id = ?").run(now(), conn.userId, id);
    const request = this._dto(this._sessionRow(id));
    this._sendDevice(row.requester_device_id, { type: "remote:request:update", request });
    this._sendDevice(row.target_device_id, { type: "remote:request:update", request });
  }

  _end(conn, msg) {
    this._requireRegistered(conn);
    const id = Number(msg.id);
    const row = this._sessionRow(id);
    if (!row) throw new RemoteError("REMOTE_NOT_FOUND", "远程会话不存在", "end");
    const participant = row.requester_device_id === conn.deviceId || row.target_device_id === conn.deviceId;
    if (!participant) throw new RemoteError("REMOTE_FORBIDDEN", "只有会话参与方可以结束会话", "end");
    if (row.status === "pending") {
      if (row.requester_device_id === conn.deviceId) { this._cancel(conn, msg); return; }
      this._respond(conn, { id, accept: false }); return;
    }
    if (row.status !== "active") throw new RemoteError("REMOTE_NOT_ACTIVE", "该会话已结束", "end");
    this._clearTimer(id);
    const reason = text(msg.reason, 40) || "ended";
    this.db.query("UPDATE remote_sessions SET status = 'ended', ended_at = ?, ended_by = ?, end_reason = ? WHERE id = ?").run(now(), conn.userId, reason, id);
    const session = this._dto(this._sessionRow(id));
    this._sendDevice(row.requester_device_id, { type: "remote:session:ended", session });
    this._sendDevice(row.target_device_id, { type: "remote:session:ended", session });
  }

  _input(conn, msg) {
    this._requireRegistered(conn);
    if (conn.mobile) throw new RemoteError("REMOTE_VIEW_ONLY", "移动端只能查看远程画面，不能控制鼠标键盘", "input");
    const id = Number(msg.id);
    const row = this._sessionRow(id);
    if (!row) throw new RemoteError("REMOTE_NOT_FOUND", "远程会话不存在", "input");
    if (row.status !== "active") throw new RemoteError("REMOTE_NOT_ACTIVE", "远程会话未处于活动状态", "input");
    if (row.requester_device_id !== conn.deviceId) throw new RemoteError("REMOTE_FORBIDDEN", "只有控制方可以发送输入", "input");
    if (row.granted_mode !== "control") throw new RemoteError("REMOTE_VIEW_ONLY", "当前会话仅允许查看，不能发送输入", "input");
    const event = sanitizeInput(msg.event);
    if (!event) throw new RemoteError("REMOTE_BAD_INPUT", "远程输入事件无效", "input");
    this._sendDevice(row.target_device_id, { type: "remote:input", id: row.id, event });
  }

  /** Called when an admin marks a computer as an employee Agent: its human owner
   *  then allows both viewing and control by default (requester still needs approval
   *  on the target device unless the owner explicitly turns sharing off). */
  grantControlForUser(userId) {
    const changed = this.db.query("UPDATE remote_devices SET allow_assist = 1, allow_control = 1 WHERE user_id = ?").run(Number(userId));
    if (changed.changes) this._broadcastDevices();
    return changed.changes;
  }

  _onBinary(conn, bytes) {
    if (!conn.deviceId || bytes.length < 12 || bytes.length > 12 + MAX_FRAME_BYTES) return;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sessionId = view.getUint32(0, false);
    const width = view.getUint16(8, false);
    const height = view.getUint16(10, false);
    if (!sessionId || !width || !height || width > 8192 || height > 8192) return;
    if (bytes[12] !== 0xff || bytes[13] !== 0xd8) return;
    const row = this._sessionRow(sessionId);
    if (!row || row.status !== "active" || row.target_device_id !== conn.deviceId) return;
    const controllerWs = this.deviceSockets.get(row.requester_device_id);
    if (!controllerWs) return;
    try {
      const buffered = typeof controllerWs.getBufferedAmount === "function" ? controllerWs.getBufferedAmount() : 0;
      if (buffered > 8 * 1024 * 1024) return;
      controllerWs.send(bytes);
    } catch {}
  }

  _endSessionsForDevice(deviceId, reason) {
    const ts = now();
    const rows = this.db.query(SESSION_SELECT + "WHERE s.status IN ('pending','active') AND (s.requester_device_id = ? OR s.target_device_id = ?)").all(deviceId, deviceId);
    for (const row of rows) {
      this._clearTimer(row.id);
      let status, endReason;
      if (row.status === "pending") {
        if (row.requester_device_id === deviceId) { status = "cancelled"; endReason = "requester_disconnected"; }
        else { status = "expired"; endReason = "target_disconnected"; }
      } else { status = "ended"; endReason = reason || "device_disconnected"; }
      this.db.query("UPDATE remote_sessions SET status = ?, ended_at = ?, ended_by = NULL, end_reason = ? WHERE id = ?").run(status, ts, endReason, row.id);
      const updated = this._dto(this._sessionRow(row.id));
      if (row.status === "pending") {
        this._sendDevice(row.requester_device_id, { type: "remote:request:update", request: updated });
        this._sendDevice(row.target_device_id, { type: "remote:request:update", request: updated });
      } else {
        this._sendDevice(row.requester_device_id, { type: "remote:session:ended", session: updated });
        this._sendDevice(row.target_device_id, { type: "remote:session:ended", session: updated });
      }
    }
  }

  close(ws) {
    const conn = this.conns.get(ws);
    if (!conn) return;
    this.conns.delete(ws);
    if (conn.deviceId && this.deviceSockets.get(conn.deviceId) === ws) {
      this.deviceSockets.delete(conn.deviceId);
      try { this.db.query("UPDATE remote_devices SET last_seen_at = ? WHERE device_id = ?").run(now(), conn.deviceId); } catch {}
      this._endSessionsForDevice(conn.deviceId, "device_disconnected");
      this._broadcastDevices();
    }
  }

  closeSession(sessionId, reason) {
    for (const [ws, conn] of [...this.conns.entries()]) {
      if (conn.sessionId !== sessionId) continue;
      try { this.close(ws); } catch {}
      try { ws.close(4002, "logout"); } catch {}
    }
  }
  closeUser(userId, reason, exceptSessionId = null) {
    for (const [ws, conn] of [...this.conns.entries()]) {
      if (conn.userId !== userId || (exceptSessionId !== null && conn.sessionId === exceptSessionId)) continue;
      try { this.close(ws); } catch {}
      try { ws.close(4002, "logout"); } catch {}
    }
  }
  stop() {
    for (const timer of this.timers.values()) { try { clearTimeout(timer); } catch {} }
    this.timers.clear();
    const ts = now();
    try {
      this.db.query("UPDATE remote_sessions SET status = 'ended', ended_at = ?, ended_by = NULL, end_reason = 'server_stop' WHERE status = 'active'").run(ts);
      this.db.query("UPDATE remote_sessions SET status = 'expired', ended_at = ?, end_reason = 'server_stop' WHERE status = 'pending'").run(ts);
    } catch {}
    for (const ws of this.conns.keys()) { try { ws.close(1001, "server stopping"); } catch {} }
    this.conns.clear(); this.deviceSockets.clear();
  }
}

class RemoteError extends Error {
  constructor(code, message, action = "") {
    super(message);
    this.code = code;
    this.action = action;
  }
}
