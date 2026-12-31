// Server-managed AI plugins. Members can only enable plugins that an administrator
// has installed here; plugin code and prompt text never come from a member request.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { HttpError, now } from './util.mjs';
import {
  MOLI_VERSION, MOLI_PLUGIN_ID, MOLI_PLUGIN_NAME, MOLI_PLUGIN_SOURCE,
  MOLI_SKILL_PROMPT, MOLI_TARGETS, moliGzipAsset, moliTargetFor, materializeMoliFeature,
} from '../../shared/moli-feature.mjs';

const MAX_ARCHIVE_BYTES = 12 * 1024 * 1024;
import { MoliUpdater } from './moli-updater.mjs';
const MAX_PACKAGE_BYTES = 32 * 1024 * 1024;
const MAX_PACKAGE_FILES = 1200;
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;
const RAW_KINDS = new Set(['dsh', 'skill']);

const CLOCK_SOURCE = [
  "import { defineTool } from '@deepseek-ai/dsh-tools';",
  "export const name = 'lanlink-team-clock';",
  "export const inject = ['tools'];",
  "export function apply(ctx) {",
  "  ctx.tools.register(defineTool({",
  "    name: 'lanlink_server_time',",
  "    description: 'Return the current date and time from the LANLink server. Use when an answer depends on the exact current date, weekday or clock time.',",
  "    parameters: { timezone: { type: 'string', description: 'Optional IANA time zone such as Asia/Shanghai. Defaults to the server local time zone; omit the field for server local time.' } },",
  "    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },",
  "    async execute(args) {",
  "      const zone = String(args.timezone || '').trim();",
  "      try {",
  "        const date = new Date();",
  "        const fmt = new Intl.DateTimeFormat('zh-CN', { timeZone: zone || undefined, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'long', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZoneName: 'shortOffset' });",
  "        return fmt.format(date) + '；ISO 8601: ' + date.toISOString() + (zone ? '；时区: ' + zone : '；服务器本地时区');",
  "      } catch { return '无效的 IANA 时区：' + zone + '。请使用例如 Asia/Shanghai、UTC 或 Europe/London。'; }",
  "    },",
  "  }));",
  "}",
  "export default { name, inject, apply };",
].join('\n');

const MEETING_PROMPT = [
  '【会议纪要技能】',
  '当用户提供会议记录、讨论要点，或明确要求整理会议纪要时，按以下要求完成。',
  '1. 先给出一句话结论，再按“主题 / 背景 / 关键结论 / 待办事项 / 风险与待确认”组织。',
  '2. 只使用用户提供的事实。缺失的日期、负责人或截止时间标注“未明确”，不得编造。',
  '3. 待办事项使用 Markdown 表格：事项、负责人、截止时间、依赖。',
  '4. 保留关键数字、决策和反对意见；合并重复信息，去掉口头赘语。',
  '5. 用户没有提供任何会议内容时，先请其补充，不要虚构纪要。',
].join('\n');
const POLISH_PROMPT = [
  '【文字润色技能】',
  '当用户要求润色、改写或校对工作沟通文本时：保留原意、事实、数字和称呼；先给出一版可直接使用的定稿，必要时再用极简说明解释重要修改。',
  '删除赘语、空泛口号和重复，根据场合调整语气；不添加未经验证的信息。',
  '若原文存在影响含义的歧义，列出至多 3 个待确认点；不要改动代码、引文、链接和文件名。',
].join('\n');

export const BUILTIN_PLUGINS = [
  { id: 'll-clock', name: '团队时钟', version: '1.0.0', kind: 'dsh', category: '工具', description: '为 AI 助手增加团队时钟工具，可查询服务器当前日期、星期和时间。' },
  { id: 'll-meeting-minutes', name: '会议纪要', version: '1.0.0', kind: 'skill', category: '办公', description: '整理会议结论、待办事项、负责人与风险，不编造缺失信息。' },
  { id: 'll-doc-polish', name: '文字润色', version: '1.0.0', kind: 'skill', category: '写作', description: '润色工作沟通文本，保留事实、数字和原意，让表达更清晰。' },
  { id: MOLI_PLUGIN_ID, name: MOLI_PLUGIN_NAME, version: MOLI_VERSION, kind: 'dsh', category: '研究', description: '为 AI 助手和员工 Agent 提供专用 Moli 无头浏览器：moli_search 搜索公开网页，moli_fetch 阅读正文、学习资料并给出来源。' },
];

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function fail(status, message, code = 'PLUGIN_ERROR') { return new HttpError(status, message, code); }
function bool(v) { return !!v; }
function cleanText(v, max) { return String(v ?? '').trim().slice(0, max); }

function normalizeArchiveName(raw) {
  let s = String(raw || '').replace(/\\/g, '/');
  if (!s || s.includes('\0') || s.length > 260) throw fail(400, '插件包包含无效文件名', 'PLUGIN_BAD_ARCHIVE');
  if (s.startsWith('/') || /^[a-zA-Z]:/.test(s)) throw fail(400, '插件包包含绝对路径，已拒绝', 'PLUGIN_BAD_ARCHIVE');
  const parts = s.split('/').filter((p) => p && p !== '.');
  if (!parts.length || parts.some((p) => p === '..')) throw fail(400, '插件包包含越界路径，已拒绝', 'PLUGIN_BAD_ARCHIVE');
  return parts.join('/');
}

async function unpackArchive(buffer) {
  if (!buffer.length) throw fail(400, '插件包为空', 'PLUGIN_BAD_ARCHIVE');
  if (buffer.length > MAX_ARCHIVE_BYTES) throw fail(413, '插件包过大（上限 12 MB）', 'PLUGIN_TOO_LARGE');
  let archive; let files;
  try { archive = new Bun.Archive(new Uint8Array(buffer)); files = await archive.files(); }
  catch { throw fail(400, '无法读取插件包，请上传 .tgz 格式的 gzip tar 包', 'PLUGIN_BAD_ARCHIVE'); }
  const entries = []; let total = 0;
  for (const [rawName, file] of files) {
    const name = normalizeArchiveName(rawName);
    if (!file || typeof file.arrayBuffer !== 'function') throw fail(400, '插件包包含不支持的文件类型', 'PLUGIN_BAD_ARCHIVE');
    const size = Number(file.size || 0);
    if (!Number.isFinite(size) || size < 0) throw fail(400, '插件包文件大小无效', 'PLUGIN_BAD_ARCHIVE');
    total += size;
    if (total > MAX_PACKAGE_BYTES) throw fail(413, '插件包解压后过大（上限 32 MB）', 'PLUGIN_TOO_LARGE');
    if (entries.length >= MAX_PACKAGE_FILES) throw fail(413, '插件包文件数量过多（上限 1200）', 'PLUGIN_TOO_LARGE');
    entries.push({ name, data: Buffer.from(await file.arrayBuffer()) });
  }
  if (!entries.length) throw fail(400, '插件包中没有文件', 'PLUGIN_BAD_ARCHIVE');
  const top = new Set(entries.map((e) => e.name.split('/')[0]));
  if (top.size === 1 && entries.every((e) => e.name.includes('/'))) {
    for (const e of entries) e.name = e.name.slice(e.name.indexOf('/') + 1);
  }
  return entries;
}

function validateManifest(raw, base = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail(400, '缺少 lanlink-plugin.json 插件描述文件', 'PLUGIN_MANIFEST');
  const m = {};
  m.id = String(raw.id || base.id || '').trim().toLowerCase();
  if (!SLUG_RE.test(m.id)) throw fail(400, '插件标识 id 不合法：需为 2–48 位小写字母、数字、- 或 _', 'PLUGIN_MANIFEST');
  m.name = cleanText(raw.name || base.name, 50);
  if (m.name.length < 2) throw fail(400, '插件名称至少 2 个字符', 'PLUGIN_MANIFEST');
  m.version = cleanText(raw.version || base.version || '1.0.0', 24);
  if (!/^\d+(?:\.\d+){0,3}(?:[-+][0-9A-Za-z.-]+)?$/.test(m.version)) throw fail(400, '插件版本号不合法', 'PLUGIN_MANIFEST');
  m.description = cleanText(raw.description || base.description, 500);
  m.category = cleanText(raw.category || '效率', 20);
  m.kind = String(raw.kind || '').trim();
  if (!RAW_KINDS.has(m.kind)) throw fail(400, '插件类型仅支持 skill 或 dsh', 'PLUGIN_MANIFEST');
  m.entry = 'index.mjs'; m.patch = ''; m.config = null; m.prompt = '';
  if (m.kind === 'skill') {
    m.prompt = String(raw.prompt || '').trim();
    if (m.prompt.length < 10 || m.prompt.length > 12000) throw fail(400, '技能提示词需为 10–12000 个字符', 'PLUGIN_MANIFEST');
  } else {
    m.entry = normalizeArchiveName(raw.entry || 'index.mjs');
    if (raw.patch) m.patch = normalizeArchiveName(raw.patch);
    if (raw.config !== undefined) { if (!raw.config || typeof raw.config !== 'object' || Array.isArray(raw.config)) throw fail(400, '插件 config 必须为对象', 'PLUGIN_MANIFEST'); m.config = raw.config; }
  }
  return m;
}

function rewritePatchNames(value, root) {
  if (Array.isArray(value)) return value.map((v) => rewritePatchNames(v, root));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (key === 'name' && typeof val === 'string' && (val.startsWith('./') || val.startsWith('../'))) {
        const abs = path.resolve(root, val);
        const rel = path.relative(root, abs);
        if (rel.startsWith('..') || path.isAbsolute(rel)) throw fail(400, '插件补丁引用了插件目录之外的路径', 'PLUGIN_MANIFEST');
        out[key] = abs;
      } else out[key] = rewritePatchNames(val, root);
    }
    return out;
  }
  return value;
}

function buildDshPatch(m, root, id) {
  let rows;
  if (m.patch) {
    const p = path.join(root, m.patch);
    let stat; try { stat = fs.statSync(p); } catch { throw fail(400, '插件补丁文件不存在：' + m.patch, 'PLUGIN_MANIFEST'); }
    if (!stat.isFile() || stat.size > 1024 * 1024) throw fail(400, '插件补丁文件过大', 'PLUGIN_MANIFEST');
    try { rows = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { throw fail(400, '插件补丁必须是 JSON 数组（DSH 的 --patch 格式）', 'PLUGIN_MANIFEST'); }
    if (!Array.isArray(rows)) throw fail(400, '插件补丁必须是 JSON 数组', 'PLUGIN_MANIFEST');
    rows = rewritePatchNames(rows, root);
  } else {
    const row = { id: 'lanlink-plugin-' + id, name: path.join(root, m.entry) };
    if (m.config) row.config = m.config;
    rows = [{ insert: [row] }];
  }
  return rows;
}

export class PluginService {
  constructor({ db, dataDir, broadcast, moliUpdate = null }) {
    this.db = db; this.dataDir = dataDir; this.broadcast = broadcast;
    this.root = path.join(dataDir, 'plugins');
    this.installedDir = path.join(this.root, 'installed');
    this.archiveDir = path.join(this.root, 'archives');
    this.runtimeDir = path.join(this.root, 'runtime');
    this.stagingDir = path.join(this.root, 'staging');
    for (const d of [this.root, this.installedDir, this.archiveDir, this.runtimeDir, this.stagingDir]) fs.mkdirSync(d, { recursive: true });
    this._moliRuntime = null;
    // Moli is the one built-in browser runtime that can be upgraded from its
    // official release channel. The versioned state survives plugin toggles.
    this.updater = new MoliUpdater({
      ...(moliUpdate || {}), root: this.runtimeDir,
      onSwitch: async (info) => { this._syncMoliVersion(); this._notify(); },
    });
    this.db.exec([
      "CREATE TABLE IF NOT EXISTS plugins (id TEXT PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL, version TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '效率', kind TEXT NOT NULL, source TEXT NOT NULL, source_key TEXT NOT NULL DEFAULT '', installed INTEGER NOT NULL DEFAULT 0, installed_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, prompt TEXT NOT NULL DEFAULT '', manifest_json TEXT NOT NULL DEFAULT '{}', archive_name TEXT NOT NULL DEFAULT '', sha256 TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '')",
      'CREATE TABLE IF NOT EXISTS plugin_user_installs (plugin_id TEXT NOT NULL, user_id INTEGER NOT NULL, installed_at INTEGER NOT NULL, PRIMARY KEY (plugin_id, user_id))',
      'CREATE INDEX IF NOT EXISTS idx_plugin_user_installs_user ON plugin_user_installs(user_id)',
    ].join('; '));
    // Reconcile the installed plugin row if a previous process stopped after
    // persisting an atomic version switch but before updating its display version.
    this._syncMoliVersion();
  }

  _row(id) { return this.db.query('SELECT * FROM plugins WHERE id = ?').get(String(id || '')); }
  _def(key) { return BUILTIN_PLUGINS.find((p) => p.id === key); }
  _installDir(id) { return path.join(this.installedDir, id); }
  _removeInstallDir(id) {
    const dir = this._installDir(id);
    const link = path.join(dir, "node_modules");
    const marker = path.join(dir, ".lanlink-runtime-link");
    if (fs.existsSync(marker) && fs.existsSync(link)) {
      try { fs.rmdirSync(link); } catch { return; } // never recurse through an attached dependency junction
      try { fs.rmSync(marker, { force: true }); } catch {}
    }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
  _patchPath(id) { return path.join(this.runtimeDir, id + '.json'); }
  _notify() { try { this.broadcast?.({ type: 'plugins:update', at: now() }); } catch {} }

  _dto(row, extra = {}) {
    if (!row) return null;
    return {
      id: row.id, slug: row.slug, name: row.name, version: row.version, description: row.description,
      category: row.category, kind: row.kind, source: row.source,
      installed: !!row.installed, installedAt: row.installed_at || null,
      createdAt: row.created_at, updatedAt: row.updated_at,
      userCount: Number(extra.userCount ?? row.user_count ?? 0),
      installedForMe: !!extra.installedForMe,
      canReinstall: !!extra.canReinstall,
      size: row.kind === 'dsh' ? 'DSH 工具' : '提示词技能',
    };
  }

  catalog() {
    return BUILTIN_PLUGINS.map((b) => { const row = this._row(b.id); return { ...b, version: b.id === MOLI_PLUGIN_ID ? this.moliRuntimeVersion() : b.version, installed: !!row?.installed, recordId: row?.id || null }; });
  }

  adminList() {
    const rows = this.db.query('SELECT p.*, (SELECT COUNT(*) FROM plugin_user_installs pi WHERE pi.plugin_id = p.id) AS user_count FROM plugins p ORDER BY p.installed DESC, p.name').all();
    const plugins = rows.map((r) => this._dto(r, { canReinstall: !r.installed }).valueOf());
    return { version: 1, plugins, catalog: this.catalog(), moliUpdate: this.moliUpdateStatus(), stats: { total: plugins.length, installed: plugins.filter((p) => p.installed).length, userInstalls: plugins.reduce((n, p) => n + p.userCount, 0) } };
  }

  moliRuntimeVersion() { return this.updater.version; }
  moliUpdateStatus() {
    const status = this.updater.status();
    const installed = !!this._row(MOLI_PLUGIN_ID)?.installed;
    return { ...status, installed, canUpdate: installed && status.updateAvailable, canRollback: installed && status.canRollback };
  }
  _ensureMoliInstalled() {
    if (!this._row(MOLI_PLUGIN_ID)?.installed) throw fail(409, '请先在服务器安装 Moli 智能浏览器插件', 'MOLI_NOT_INSTALLED');
  }
  async checkMoliUpdates() {
    await this.updater.checkForUpdates();
    return this.moliUpdateStatus();
  }
  async upgradeMoli(input = {}) {
    this._ensureMoliInstalled();
    try { await this.updater.upgrade({ expectedVersion: String(input.expectedVersion || '') }); }
    finally { this._notify(); }
    return this.moliUpdateStatus();
  }
  async rollbackMoli() {
    this._ensureMoliInstalled();
    try { await this.updater.rollback(); }
    finally { this._notify(); }
    return this.moliUpdateStatus();
  }
  _syncMoliVersion() {
    this._moliRuntime = null;
    const row = this._row(MOLI_PLUGIN_ID);
    if (!row || !row.installed) return;
    const version = this.updater.version;
    this.db.query('UPDATE plugins SET version = ?, updated_at = ? WHERE id = ?').run(version, now(), MOLI_PLUGIN_ID);
    try {
      const pkgFile = path.join(this._installDir(MOLI_PLUGIN_ID), 'package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
      pkg.version = version;
      fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2), 'utf8');
    } catch {}
  }
  moliRuntimeMeta(version, target) { return this.updater.runtimeInfo(version, target); }
  runtimePackage(version, target) { return this.updater.runtimePackage(version, target); }

  marketplace(userId) {
    const rows = this.db.query('SELECT p.*, CASE WHEN pi.user_id IS NULL THEN 0 ELSE 1 END AS installed_for_me FROM plugins p LEFT JOIN plugin_user_installs pi ON pi.plugin_id = p.id AND pi.user_id = ? WHERE p.installed = 1 ORDER BY p.name, p.id').all(userId);
    return { plugins: rows.map((r) => this._dto(r, { installedForMe: !!r.installed_for_me })), enabledCount: rows.filter((r) => r.installed_for_me).length };
  }

  _stageFiles(dir, files) {
    fs.mkdirSync(dir, { recursive: true });
    for (const f of files) {
      const target = path.join(dir, ...f.name.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, f.data);
    }
  }

  _installBuiltin(def, adminId) {
    const id = def.id; const staging = path.join(this.stagingDir, id + '-' + Date.now());
    const version = id === MOLI_PLUGIN_ID ? this.moliRuntimeVersion() : def.version;
    const files = [
      { name: 'package.json', data: Buffer.from(JSON.stringify({ name: 'lanlink-plugin-' + id, version, type: 'module', main: 'index.mjs', exports: './index.mjs' }, null, 2)) },
    ];
    if (def.kind === 'dsh') files.push({ name: 'index.mjs', data: Buffer.from(def.id === MOLI_PLUGIN_ID ? MOLI_PLUGIN_SOURCE : CLOCK_SOURCE, 'utf8') });
    try {
      this._stageFiles(staging, files);
      this._removeInstallDir(id);
      fs.renameSync(staging, this._installDir(id));
      if (def.kind === 'dsh') fs.writeFileSync(this._patchPath(id), JSON.stringify(buildDshPatch({ entry: 'index.mjs' }, this._installDir(id), id), null, 2));
      else { try { fs.rmSync(this._patchPath(id), { force: true }); } catch {} }
    } finally { try { fs.rmSync(staging, { recursive: true, force: true }); } catch {} }
    const ts = now();
    const prompt = id === 'll-meeting-minutes' ? MEETING_PROMPT : id === 'll-doc-polish' ? POLISH_PROMPT : id === MOLI_PLUGIN_ID ? MOLI_SKILL_PROMPT : '';
    const manifest = JSON.stringify({ id, kind: def.kind, entry: 'index.mjs' });
    const existing = this._row(id);
    if (existing) this.db.query('UPDATE plugins SET name=?, version=?, description=?, category=?, kind=?, source=?, source_key=?, installed=1, installed_at=?, updated_at=?, prompt=?, manifest_json=?, archive_name=\'\', sha256=\'\', error=\'\' WHERE id=?').run(def.name, version, def.description, def.category, def.kind, 'builtin', id, ts, ts, prompt, manifest, id);
    else this.db.query('INSERT INTO plugins (id, slug, name, version, description, category, kind, source, source_key, installed, installed_at, created_at, updated_at, prompt, manifest_json) VALUES (?,?,?,?,?,?,?,?,?,1,?,?,?,?,?)').run(id, id, def.name, version, def.description, def.category, def.kind, 'builtin', id, ts, ts, ts, prompt, manifest);
    return this._row(id);
  }

  installBuiltin(key, adminId) {
    const def = this._def(String(key || ''));
    if (!def) throw fail(404, '内置插件目录中没有该插件', 'PLUGIN_NOT_FOUND');
    const existing = this._row(def.id);
    if (existing?.installed) throw fail(409, '此插件已经安装', 'PLUGIN_INSTALLED');
    if (this.db.query('SELECT id FROM plugins WHERE slug = ? AND id <> ?').get(def.id, def.id)) throw fail(409, '已存在相同标识的插件记录，请先彻底删除旧记录再安装内置插件', 'PLUGIN_DUPLICATE');
    this._installBuiltin(def, adminId);
    this._notify();
    return this.adminList();
  }

  async installArchive(adminId, filename, buffer) {
    let entries; try { entries = await unpackArchive(buffer); } catch (e) { throw e; }
    let manifest; let pkg = null;
    try {
      const pj = entries.find((e) => e.name === 'package.json'); if (pj) pkg = JSON.parse(pj.data.toString('utf8'));
      const mf = entries.find((e) => e.name === 'lanlink-plugin.json');
      const raw = mf ? JSON.parse(mf.data.toString('utf8')) : (pkg && pkg.lanlink && typeof pkg.lanlink === 'object' ? pkg.lanlink : null);
      if (!raw && pkg && (pkg.dsh || pkg.keywords?.includes?.('dsh-plugin'))) throw fail(400, '这是原生 DSH 插件包。请添加 lanlink-plugin.json 描述文件后再由管理员上传。', 'PLUGIN_MANIFEST');
      manifest = validateManifest(raw, { id: pkg?.name ? pkg.name.replace(/^@/, '').replace(/[^-a-z0-9_]+/g, '-').toLowerCase().replace(/^-+|-+$/g, '').slice(0, 48) : '', name: pkg?.name, version: pkg?.version, description: pkg?.description });
      if (BUILTIN_PLUGINS.some((p) => p.id === manifest.id)) throw fail(409, '该标识是内置插件保留标识，请使用其他 id', 'PLUGIN_DUPLICATE');
      if (this.db.query('SELECT id FROM plugins WHERE slug = ?').get(manifest.id)) throw fail(409, '已存在相同标识的插件记录，请先彻底删除旧记录再上传', 'PLUGIN_DUPLICATE');
      if (manifest.kind === 'dsh') {
        if (!entries.some((e) => e.name === manifest.entry)) throw fail(400, '插件清单指定的入口不存在：' + manifest.entry, 'PLUGIN_MANIFEST');
        if (manifest.patch && !entries.some((e) => e.name === manifest.patch)) throw fail(400, '插件清单指定的补丁不存在：' + manifest.patch, 'PLUGIN_MANIFEST');
      }
    } catch (e) { if (e instanceof HttpError) throw e; throw fail(400, '插件清单无法解析：' + (e?.message || 'JSON 格式错误'), 'PLUGIN_MANIFEST'); }
    const id = 'plg_' + crypto.randomBytes(7).toString('hex');
    const staging = path.join(this.stagingDir, id);
    const archiveName = id + '.tgz'; const tarballPath = path.join(this.archiveDir, archiveName);
    try {
      this._stageFiles(staging, entries);
      fs.writeFileSync(tarballPath, buffer);
      this._removeInstallDir(id);
      fs.renameSync(staging, this._installDir(id));
      // Build the patch only after the final rename: DSH loads the absolute entry path.
      if (manifest.kind === 'dsh') fs.writeFileSync(this._patchPath(id), JSON.stringify(buildDshPatch(manifest, this._installDir(id), id), null, 2));
      const ts = now();
      this.db.query('INSERT INTO plugins (id, slug, name, version, description, category, kind, source, installed, installed_at, created_at, updated_at, prompt, manifest_json, archive_name, sha256) VALUES (?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?)').run(id, manifest.id, manifest.name, manifest.version, manifest.description, manifest.category, manifest.kind, 'upload', ts, ts, ts, manifest.prompt || '', JSON.stringify(manifest), archiveName, sha256(buffer));
    } catch (e) {
      try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}
      try { this._removeInstallDir(id); } catch {}
      try { fs.rmSync(this._patchPath(id), { force: true }); } catch {}
      try { fs.rmSync(tarballPath, { force: true }); } catch {}
      if (e instanceof HttpError) throw e; throw fail(500, '安装插件失败：' + (e?.message || e), 'PLUGIN_INSTALL_FAILED');
    }
    this._notify();
    return this.adminList();
  }

  async reinstall(id, adminId) {
    const row = this._row(id);
    if (!row) throw fail(404, '插件不存在', 'PLUGIN_NOT_FOUND');
    if (row.installed) throw fail(409, '此插件已经安装', 'PLUGIN_INSTALLED');
    if (row.source === 'builtin') return this.installBuiltin(row.source_key, adminId);
    const tar = path.join(this.archiveDir, row.archive_name || '');
    let buf; try { buf = fs.readFileSync(tar); } catch { throw fail(409, '找不到原始插件包，无法重新安装。请注销后重新上传。', 'PLUGIN_ARCHIVE_MISSING'); }
    let entries = await unpackArchive(buf);
    let manifest; try {
      const mf = entries.find((e) => e.name === 'lanlink-plugin.json'); const pj = entries.find((e) => e.name === 'package.json'); const pkg = pj ? JSON.parse(pj.data.toString('utf8')) : null;
      const raw = mf ? JSON.parse(mf.data.toString('utf8')) : (pkg && pkg.lanlink && typeof pkg.lanlink === 'object' ? pkg.lanlink : null);
      manifest = validateManifest(raw, { id: row.slug, name: row.name, version: row.version, description: row.description });
      if (manifest.id !== row.slug) throw fail(409, '插件包标识与记录不一致', 'PLUGIN_MANIFEST');
      if (manifest.kind === 'dsh' && !entries.some((e) => e.name === manifest.entry)) throw fail(400, '插件清单指定的入口不存在', 'PLUGIN_MANIFEST');
    } catch (e) { if (e instanceof HttpError) throw e; throw fail(400, '插件清单无法解析', 'PLUGIN_MANIFEST'); }
    const staging = path.join(this.stagingDir, id + '-' + Date.now());
    try {
      this._stageFiles(staging, entries);
      this._removeInstallDir(id);
      fs.renameSync(staging, this._installDir(id));
      if (manifest.kind === 'dsh') fs.writeFileSync(this._patchPath(id), JSON.stringify(buildDshPatch(manifest, this._installDir(id), id), null, 2));
      const ts = now();
      this.db.query('UPDATE plugins SET name=?, version=?, description=?, category=?, kind=?, installed=1, installed_at=?, updated_at=?, prompt=?, manifest_json=?, error=\'\' WHERE id=?').run(manifest.name, manifest.version, manifest.description, manifest.category, manifest.kind, ts, ts, manifest.prompt || '', JSON.stringify(manifest), id);
    } catch (e) { try { fs.rmSync(staging, { recursive: true, force: true }); } catch {} if (e instanceof HttpError) throw e; throw fail(500, '重新安装失败：' + (e?.message || e), 'PLUGIN_INSTALL_FAILED'); }
    this._notify(); return this.adminList();
  }

  uninstall(id, adminId) {
    const row = this._row(id);
    if (!row) throw fail(404, '插件不存在', 'PLUGIN_NOT_FOUND');
    if (!row.installed) throw fail(409, '插件当前未安装', 'PLUGIN_NOT_INSTALLED');
    this.db.query('DELETE FROM plugin_user_installs WHERE plugin_id = ?').run(id);
    try { this._removeInstallDir(id); } catch {}
    try { fs.rmSync(this._patchPath(id), { force: true }); } catch {}
    this.db.query('UPDATE plugins SET installed = 0, installed_at = NULL, updated_at = ?, error = \'\' WHERE id = ?').run(now(), id);
    this._notify(); return this.adminList();
  }

  deletePlugin(id) {
    const row = this._row(id);
    if (!row) throw fail(404, '插件不存在', 'PLUGIN_NOT_FOUND');
    if (row.installed) throw fail(409, '请先卸载此插件，再彻底删除', 'PLUGIN_INSTALLED');
    this.db.query('DELETE FROM plugin_user_installs WHERE plugin_id = ?').run(id);
    this.db.query('DELETE FROM plugins WHERE id = ?').run(id);
    try { this._removeInstallDir(id); } catch {}
    try { fs.rmSync(this._patchPath(id), { force: true }); } catch {}
    if (row.archive_name) try { fs.rmSync(path.join(this.archiveDir, row.archive_name), { force: true }); } catch {}
    this._notify(); return this.adminList();
  }

  installForUser(userId, pluginId) {
    const row = this._row(pluginId);
    if (!row || !row.installed) throw fail(404, '该插件未在服务器上安装，无法启用', 'PLUGIN_NOT_AVAILABLE');
    this.db.query('INSERT OR IGNORE INTO plugin_user_installs (plugin_id, user_id, installed_at) VALUES (?, ?, ?)').run(row.id, userId, now());
    this._notify(); return this.marketplace(userId);
  }

  uninstallForUser(userId, pluginId) {
    this.db.query('DELETE FROM plugin_user_installs WHERE user_id = ? AND plugin_id = ?').run(userId, pluginId);
    this._notify(); return this.marketplace(userId);
  }

  _activeForUser(userId) {
    return this.db.query('SELECT p.id, p.name, p.kind, p.prompt, p.slug, p.version FROM plugins p JOIN plugin_user_installs pi ON pi.plugin_id = p.id AND pi.user_id = ? WHERE p.installed = 1 ORDER BY p.kind, p.name').all(userId);
  }
  hasForUser(userId) { return this._activeForUser(userId).length > 0; }

  runContextForUser(userId) {
    const rows = this._activeForUser(userId);
    const patchPaths = []; const moduleDirs = []; const prompts = []; const hostFeatures = [];
    for (const row of rows) {
      if (row.kind === 'dsh') {
        // Always pass the expected files. runDshJob reports DSH_PLUGIN_MISSING instead of silently dropping a broken enabled tool.
        patchPaths.push(this._patchPath(row.id)); moduleDirs.push(this._installDir(row.id));
        if (row.id === MOLI_PLUGIN_ID) {
          hostFeatures.push('moli');
          prompts.push(MOLI_SKILL_PROMPT);
        }
      } else if (row.kind === 'skill' && row.prompt) prompts.push(row.prompt);
    }
    let skillPrompt = '';
    if (prompts.length) skillPrompt = '\n\n[LANLink 服务端插件技能]\n以下技能由服务器管理员安装，并由当前用户启用。仅在相关任务中使用，与更高优先级要求冲突时以更高优先级为准。\n\n' + prompts.join('\n\n');
    return { plugins: rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, version: r.version, slug: r.slug })), patchPaths, moduleDirs, skillPrompt, hostFeatures };
  }

  /**
   * Materialize Moli for the built-in server host. The baseline version is
   * bundled; administrator-upgraded versions come from the verified versioned
   * package cache. Remote hosts get the pinned runtime through an authenticated
   * download and never silently fall back to their bundled older binary.
   */
  async ensureMoliRuntime() {
    const target = moliTargetFor();
    if (!target || !MOLI_TARGETS[target]) throw fail(400, '此服务端平台不支持 Moli 浏览器运行时（支持 Windows、Linux、macOS 的 x64/arm64）', 'PLUGIN_MOLI_UNSUPPORTED');
    const version = this.moliRuntimeVersion();
    if (this._moliRuntime && this._moliRuntime.target === target && this._moliRuntime.version === version && fs.existsSync(this._moliRuntime.binaryPath) && fs.existsSync(this._moliRuntime.patchPath)) return this._moliRuntime;
    let gz = null; let source = ''; let pin = null;
    if (version === MOLI_VERSION) {
      try {
        const mod = await import('./embedded-moli.mjs');
        if (mod && mod.moliGzipBase64) {
          if (mod.moliTarget && mod.moliTarget !== target) throw fail(500, '内置 Moli 运行时目标平台（' + mod.moliTarget + '）与当前服务器（' + target + '）不匹配，请使用对应平台的 LANLink 服务端。', 'PLUGIN_MOLI_TARGET');
          gz = Buffer.from(mod.moliGzipBase64, 'base64'); source = 'embedded';
        }
      } catch (err) {
        if (err instanceof HttpError) throw err;
      }
      if (!gz) {
        const asset = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'moli', moliGzipAsset(target));
        try { gz = fs.readFileSync(asset); source = 'file'; } catch {}
      }
      if (!gz) throw fail(500, '此 LANLink 服务端没有内置当前平台的 Moli 浏览器运行时。请安装对应平台的完整服务端，或运行 scripts/fetch-moli.mjs 并在开发环境构建。', 'PLUGIN_MOLI_MISSING');
    } else {
      const pkg = this.runtimePackage(version, target);
      gz = pkg.gzipped; pin = pkg.info; source = 'downloaded';
    }
    try {
      const ready = materializeMoliFeature({ root: this.runtimeDir, gzipped: gz, target, version, info: pin });
      this._moliRuntime = { ...ready, source };
      return this._moliRuntime;
    } catch (err) {
      throw fail(500, '准备 Moli 浏览器运行时失败：' + String(err && err.message || err), 'PLUGIN_MOLI_RUNTIME');
    }
  }
}

export function parsePluginManifestForDocs(data) { return validateManifest(data); }
