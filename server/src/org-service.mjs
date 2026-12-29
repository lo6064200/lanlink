import { HttpError, now } from "./util.mjs";

function bool(v) { return v === true || v === 1 || v === "1" || v === "true"; }
function cleanName(v) { const s = String(v ?? "").trim(); if (!s || s.length > 30) throw new HttpError(400, "职位名称需为 1–30 个字符", "BAD_POSITION_NAME"); return s; }
function cleanRank(v) { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 999) throw new HttpError(400, "职位等级需为 1–999 的整数（数字越大，级别越高）", "BAD_POSITION_RANK"); return n; }

/** Admin-defined positions and downward management permissions. */
export class OrgService {
  constructor({ db }) { this.db = db; }
  positionDto(row) { return row ? { id: row.id, name: row.name, rank: row.rank, canManage: !!row.can_manage, createdAt: row.created_at, updatedAt: row.updated_at } : null; }
  listPositions() {
    return this.db.query("SELECT p.*, (SELECT COUNT(*) FROM users u WHERE u.position_id = p.id AND u.banned = 0) AS member_count FROM org_positions p ORDER BY p.rank DESC, p.id ASC").all().map((r) => ({ ...this.positionDto(r), memberCount: r.member_count }));
  }
  getPosition(id) { return this.db.query("SELECT * FROM org_positions WHERE id = ?").get(Number(id)); }
  createPosition(input = {}) {
    const name = cleanName(input.name); const rank = input.rank === undefined ? 1 : cleanRank(input.rank); const canManage = input.canManage === undefined ? true : bool(input.canManage);
    if (this.db.query("SELECT 1 AS x FROM org_positions WHERE name = ? COLLATE NOCASE").get(name)) throw new HttpError(409, "已存在同名职位", "POSITION_EXISTS");
    const ts = now(); const res = this.db.query("INSERT INTO org_positions (name, rank, can_manage, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(name, rank, canManage ? 1 : 0, ts, ts);
    return this.positionDto(this.getPosition(Number(res.lastInsertRowid)));
  }
  updatePosition(id, input = {}) {
    const row = this.getPosition(id); if (!row) throw new HttpError(404, "职位不存在", "NOT_FOUND");
    const name = input.name !== undefined ? cleanName(input.name) : row.name;
    const rank = input.rank !== undefined ? cleanRank(input.rank) : row.rank;
    const canManage = input.canManage !== undefined ? (bool(input.canManage) ? 1 : 0) : row.can_manage;
    const clash = this.db.query("SELECT id FROM org_positions WHERE name = ? COLLATE NOCASE AND id <> ?").get(name, row.id); if (clash) throw new HttpError(409, "已存在同名职位", "POSITION_EXISTS");
    this.db.query("UPDATE org_positions SET name = ?, rank = ?, can_manage = ?, updated_at = ? WHERE id = ?").run(name, rank, canManage, now(), row.id);
    return this.positionDto(this.getPosition(row.id));
  }
  deletePosition(id) {
    const row = this.getPosition(id); if (!row) throw new HttpError(404, "职位不存在", "NOT_FOUND");
    this.db.transaction(() => { this.db.query("UPDATE users SET position_id = NULL WHERE position_id = ?").run(row.id); this.db.query("DELETE FROM org_positions WHERE id = ?").run(row.id); })();
    return { ok: true };
  }
  positionOfUser(userId) {
    const row = this.db.query("SELECT p.* FROM users u JOIN org_positions p ON p.id = u.position_id WHERE u.id = ?").get(userId);
    return row ? this.positionDto(row) : null;
  }
  assignPosition(userId, positionId) {
    const user = this.db.query("SELECT id, username, is_agent FROM users WHERE id = ?").get(userId); if (!user) throw new HttpError(404, "用户不存在", "NOT_FOUND");
    if (positionId === null || positionId === undefined || positionId === "" || Number(positionId) === 0) { this.db.query("UPDATE users SET position_id = NULL WHERE id = ?").run(userId); return { user, position: null }; }
    const pos = this.getPosition(positionId); if (!pos) throw new HttpError(404, "职位不存在", "NOT_FOUND");
    this.db.query("UPDATE users SET position_id = ? WHERE id = ?").run(pos.id, userId);
    return { user, position: this.positionDto(pos) };
  }
  canManage(actorId, targetId) {
    if (!actorId || !targetId || Number(actorId) === Number(targetId)) return false;
    const actor = this.positionOfUser(actorId); if (!actor || !actor.canManage) return false;
    const target = this.positionOfUser(targetId); if (!target) return true;
    return actor.rank > target.rank;
  }
  canManageAgent(actorId, agentId) {
    const agent = this.db.query("SELECT a.id, a.user_id FROM ai_agents a WHERE a.id = ?").get(agentId); if (!agent) return false;
    return this.canManage(actorId, agent.user_id);
  }
  agentUserIds(actorId) {
    const actor = this.positionOfUser(actorId); if (!actor || !actor.canManage) return [];
    const rows = this.db.query("SELECT a.id, a.user_id, u.position_id FROM ai_agents a JOIN users u ON u.id = a.user_id LEFT JOIN org_positions tp ON tp.id = u.position_id WHERE tp.id IS NULL OR tp.rank < ?").all(actor.rank);
    return rows.map((r) => r.user_id);
  }
  subordinatesForAgent(agentUserId) {
    const actor = this.positionOfUser(agentUserId); if (!actor || !actor.canManage) return [];
    return this.db.query("SELECT a.id AS agent_id, u.nickname, u.username, p.name AS position_name, p.rank AS position_rank FROM ai_agents a JOIN users u ON u.id = a.user_id LEFT JOIN org_positions p ON p.id = u.position_id WHERE a.enabled = 1 AND a.user_id <> ? AND (p.id IS NULL OR p.rank < ?) ORDER BY p.rank DESC, a.id").all(agentUserId, actor.rank);
  }
  canAgentManageAgent(actorAgentUserId, targetAgentUserId) {
    const actor = this.positionOfUser(actorAgentUserId); if (!actor || !actor.canManage) return false;
    const target = this.positionOfUser(targetAgentUserId); if (!target) return true;
    return actor.rank > target.rank;
  }
}
