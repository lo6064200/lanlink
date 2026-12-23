import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";
import { hashPassword } from "./security.mjs";

export const DEFAULT_SETTINGS = {
  site_name: "邻语 LANLink",
  mode: "enterprise",
  allow_registration: "0",
  allow_user_create_group: "1",
  friend_only_group_members: "0",
  sensitive_words: "傻瓜\n笨蛋\n赌博\n诈骗\n色情\n暴力",
  max_upload_mb: "50",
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
`;

export function openDatabase(dataDir, options = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, "lanlink.db"), { create: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    db.query("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").run(key, value);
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
