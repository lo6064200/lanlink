import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";
import { hashPassword } from "./security.mjs";

export const DEFAULT_SETTINGS = {
  site_name: "邻语 LANLink",
  mode: "enterprise",
  allow_registration: "0",
  registration_mode: "closed",
  allow_user_create_group: "1",
  friend_only_group_members: "0",
  sensitive_words: "傻瓜\n笨蛋\n赌博\n诈骗\n色情\n暴力",
  max_upload_mb: "50",
  ai_enabled: "1",
  ai_model: "deepseek-flash",
  ai_provider: "deepseek-official",
  ai_dsh_command: "",
  ai_dsh_entry: "",
  ai_dsh_profile: "sdk-minimal",
  ai_reasoning_effort: "high",
  ai_api_base_url: "",
  ai_allow_personal_keys: "1",
  ai_global_persona: "",
  ai_identity_reply: "",
  ai_keyword_rules: "[]",
  ai_company_blocked_users: "[]",
  frp_enabled: "0",
  frp_server_addr: "",
  frp_server_port: "7000",
  frp_auth_token: "",
  frp_proxy_name: "lanlink",
  frp_remote_port: "",
  frp_local_host: "127.0.0.1",
  frp_binary_path: "",
  frp_public_url: "",
  ai_dsh_version: "",
  ai_dsh_update_checked_at: "",
  ai_dsh_update_latest: "",
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  parent_id INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  nickname TEXT NOT NULL,
  signature TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  is_agent INTEGER NOT NULL DEFAULT 0,
  banned INTEGER NOT NULL DEFAULT 0,
  ban_reason TEXT NOT NULL DEFAULT '',
  department_id INTEGER,
  title TEXT NOT NULL DEFAULT '',
  notify_sound INTEGER NOT NULL DEFAULT 1,
  notify_desktop INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  device TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('direct','group')),
  name TEXT NOT NULL DEFAULT '',
  owner_id INTEGER,
  announcement TEXT NOT NULL DEFAULT '',
  muted_all INTEGER NOT NULL DEFAULT 0,
  direct_key TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member')),
  joined_at INTEGER NOT NULL,
  muted_until INTEGER NOT NULL DEFAULT 0,
  last_read_id INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  muted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_members_user ON conversation_members(user_id);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT 'application/octet-stream',
  size INTEGER NOT NULL,
  storage_name TEXT NOT NULL,
  uploader_id INTEGER NOT NULL,
  duration INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL,
  sender_id INTEGER,
  type TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  file_id TEXT,
  reply_to_id INTEGER,
  mentions TEXT NOT NULL DEFAULT '[]',
  filtered INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  revoked_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
CREATE TABLE IF NOT EXISTS friendships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requester_id INTEGER NOT NULL,
  addressee_id INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted')),
  created_at INTEGER NOT NULL,
  responded_at INTEGER,
  UNIQUE (requester_id, addressee_id)
);
CREATE INDEX IF NOT EXISTS idx_friends_addressee ON friendships(addressee_id, status);
CREATE TABLE IF NOT EXISTS ai_agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  persona TEXT NOT NULL DEFAULT '',
  skills TEXT NOT NULL DEFAULT '',
  greeting TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_credentials (
  user_id INTEGER PRIMARY KEY,
  company_key_enc TEXT NOT NULL DEFAULT '',
  company_key_hint TEXT NOT NULL DEFAULT '',
  company_key_updated_at INTEGER,
  company_key_updated_by INTEGER,
  personal_key_enc TEXT NOT NULL DEFAULT '',
  personal_key_hint TEXT NOT NULL DEFAULT '',
  personal_key_updated_at INTEGER,
  prefer TEXT NOT NULL DEFAULT 'company' CHECK (prefer IN ('company','personal'))
);
CREATE TABLE IF NOT EXISTS ai_sessions (
  conversation_id INTEGER PRIMARY KEY,
  agent_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  dsh_session_id TEXT NOT NULL,
  host_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL,
  agent_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  prompt_message_id INTEGER,
  status TEXT NOT NULL DEFAULT 'queued',
  detail TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  host_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_runs_conv ON ai_runs(conversation_id, id);
CREATE TABLE IF NOT EXISTS ai_hosts (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '',
  employee_agent_id INTEGER,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ai_hosts_user ON ai_hosts(user_id);
CREATE TABLE IF NOT EXISTS ai_user_prefs (
  user_id INTEGER PRIMARY KEY,
  host_id TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_agent_sessions (
  conversation_id INTEGER NOT NULL,
  agent_id INTEGER NOT NULL,
  dsh_session_id TEXT NOT NULL,
  host_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, agent_id)
);
CREATE TABLE IF NOT EXISTS registration_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  nickname TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at INTEGER NOT NULL,
  reviewed_by INTEGER,
  reviewed_at INTEGER,
  review_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_registration_requests_status ON registration_requests(status, created_at);
CREATE TABLE IF NOT EXISTS org_positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  rank INTEGER NOT NULL DEFAULT 1,
  can_manage INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_work_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  conversation_id INTEGER NOT NULL,
  agent_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_work_events_run ON ai_work_events(run_id, seq);
CREATE INDEX IF NOT EXISTS idx_ai_work_events_conv ON ai_work_events(conversation_id, id);
CREATE TABLE IF NOT EXISTS ai_providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  protocol TEXT NOT NULL DEFAULT 'openai',
  base_url TEXT NOT NULL,
  api_key_enc TEXT NOT NULL DEFAULT '',
  api_key_hint TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_models (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (provider_id, model_id)
);
CREATE TABLE IF NOT EXISTS ai_upstream_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  provider_key TEXT NOT NULL DEFAULT '',
  model_id TEXT NOT NULL DEFAULT '',
  protocol TEXT NOT NULL DEFAULT '',
  status INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_upstream_logs_run ON ai_upstream_logs(run_id, id);
`;

export function openDatabase(dataDir, options = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, "lanlink.db"), { create: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  {
    const cols = db.query("PRAGMA table_info(ai_providers)").all().map((c) => c.name);
    if (!cols.includes("enabled")) db.exec("ALTER TABLE ai_providers ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1");
  }
  const userColumns = db.query("PRAGMA table_info(users)").all().map((c) => c.name);
  if (!userColumns.includes("is_agent")) db.exec("ALTER TABLE users ADD COLUMN is_agent INTEGER NOT NULL DEFAULT 0");
  const agentColumns = db.query("PRAGMA table_info(ai_agents)").all().map((c) => c.name);
  if (!agentColumns.includes("skills")) db.exec("ALTER TABLE ai_agents ADD COLUMN skills TEXT NOT NULL DEFAULT ''");
  const hostColumns = db.query("PRAGMA table_info(ai_hosts)").all().map((c) => c.name);
  if (!hostColumns.includes("employee_agent_id")) db.exec("ALTER TABLE ai_hosts ADD COLUMN employee_agent_id INTEGER");
  const userColumns2 = db.query("PRAGMA table_info(users)").all().map((c) => c.name);
  if (!userColumns2.includes("position_id")) db.exec("ALTER TABLE users ADD COLUMN position_id INTEGER");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_hosts_employee ON ai_hosts(employee_agent_id) WHERE employee_agent_id IS NOT NULL");
  // v1.5.0: the old boolean allow_registration becomes a three-way mode. Preserve
  // sites that explicitly had open registration enabled before upgrading.
  const oldMode = db.query("SELECT value FROM settings WHERE key = 'registration_mode'").get();
  const oldAllow = db.query("SELECT value FROM settings WHERE key = 'allow_registration'").get();
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    db.query("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").run(key, value);
  }
  if (!oldMode && oldAllow?.value === "1") db.query("UPDATE settings SET value = 'open' WHERE key = 'registration_mode'").run();
  // v1.2.0 ships Node + DSH inside LANLink. Migrate the old external "dsh" default to
  // an empty override once; admins can still set any custom command afterwards.
  const runtimeVersion = db.query("SELECT value FROM settings WHERE key = 'ai_runtime_version'").get();
  if (!runtimeVersion) {
    db.query("UPDATE settings SET value = '' WHERE key = 'ai_dsh_command' AND value = 'dsh'").run();
    db.query("INSERT OR REPLACE INTO settings (key, value) VALUES ('ai_runtime_version', '1')").run();
  }
  // DSH 0.3.0-rc.4 catalogs deepseek-flash as the vision-capable default. Older
  // LANLink databases stored a default id absent from that catalog, which DSH
  // deliberately treats as text-only. Only migrate the untouched old default.
  const modelVersion = db.query("SELECT value FROM settings WHERE key = 'ai_model_version'").get();
  if (!modelVersion) {
    db.query("UPDATE settings SET value = 'deepseek-flash' WHERE key = 'ai_model' AND value = 'deepseek-v4-flash'").run();
    db.query("INSERT OR REPLACE INTO settings (key, value) VALUES ('ai_model_version', '1')").run();
  }
  const userCount = db.query("SELECT COUNT(*) AS n FROM users").get().n;
  let bootstrap = null;
  if (userCount === 0) {
    const password = options.adminPassword || process.env.LANLINK_ADMIN_PASSWORD || "admin123";
    const ts = Date.now();
    const result = db
      .query("INSERT INTO users (username, password_hash, nickname, role, must_change_password, created_at) VALUES (?, ?, ?, 'admin', 1, ?)")
      .run("admin", hashPassword(password), "超级管理员", ts);
    bootstrap = { username: "admin", password, userId: Number(result.lastInsertRowid) };
  }
  return { db, bootstrap };
}

export function closeDatabase(db) {
  try { db.close(); } catch {}
}
