// Build the offline DSH runtime archive shipped inside LANLink v1.2.0+.
// Prerequisite: @deepseek-ai/dsh@0.3.0-rc.4 is installed in the workspace node_modules
// (npm install --no-save @deepseek-ai/dsh@0.3.0-rc.4). It is a build input, not a runtime npm dependency.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nm = path.join(ROOT, 'node_modules');
const outDir = path.join(ROOT, 'runtime');
const stage = path.join(outDir, 'build');
const archive = path.join(outDir, 'dsh-runtime.tar.gz');
const VERSION = '0.3.0-rc.4';
const CLI_IMPORTS = ['dsh-app-boot','dsh-home-paths','dsh-official-bundles','dsh-plugin-manager','dsh-atomic-write','dsh-http-proxy','dsh-launch-environment','dsh-cmdline'];
const WEB_PACKAGES = ['dsh-web','dsh-web-search-deepseek','dsh-web-deepseek-api','dsh-web-fetch-http','dsh-tool-web'];

const pkgJson = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };

function resolvePackageDir(name, fromDir) {
  let cur = fromDir;
  while (true) {
    if (path.basename(cur).toLowerCase() !== 'node_modules') {
      const cand = path.join(cur, 'node_modules', ...name.split('/'));
      if (exists(path.join(cand, 'package.json'))) return cand;
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

const sm = path.join(nm, '@deepseek-ai', 'dsh-sdk-minimal');
const dshDir = path.join(nm, '@deepseek-ai', 'dsh');
if (!exists(path.join(sm, 'package.json')) || !exists(path.join(dshDir, 'lib', 'bin.js'))) {
  console.error('缺少 @deepseek-ai/dsh@' + VERSION + '。请先在项目根目录执行 npm install --no-save @deepseek-ai/dsh@' + VERSION);
  process.exit(1);
}
const smPkg = pkgJson(sm);
const roots = [...Object.keys(smPkg.dependencies || {}), ...WEB_PACKAGES.map((p) => '@deepseek-ai/' + p), ...CLI_IMPORTS.map((p) => '@deepseek-ai/' + p)];
const seen = new Map();
const queue = roots.map((name) => ({ name, from: ROOT }));
const missing = new Set();
while (queue.length) {
  const { name, from } = queue.shift();
  let dir = resolvePackageDir(name, from);
  if (!dir) { missing.add(name); continue; }
  dir = path.resolve(dir);
  if (seen.has(dir)) continue;
  const meta = pkgJson(dir);
  seen.set(dir, { name: meta.name || name, version: meta.version || '' });
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const dep of Object.keys(meta[field] || {})) queue.push({ name: dep, from: dir });
  }
}
console.log('DSH dependency closure:', seen.size, 'packages; missing:', missing.size ? [...missing].join(', ') : 'none');
if (!exists(path.join(nm, 'commander', 'package.json'))) console.warn('warn: commander (DSH CLI dependency) not found in root node_modules');

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
const counts = { files: 0, bytes: 0 };
function addTree(src, dest) {
  if (!exists(src)) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true, dereference: true, force: true });
}
// Copy every resolved package to the same relative location under the staged node_modules.
for (const dir of seen.keys()) {
  const rel = path.relative(nm, dir);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('package outside node_modules: ' + dir);
  addTree(dir, path.join(stage, 'node_modules', rel));
}
// The DSH CLI package is copied by hand: its meta package has ~98 optional app dependencies
// that are not needed for sdk-minimal. Only lib, package metadata and its nested modules are required.
addTree(path.join(dshDir, 'lib'), path.join(stage, 'node_modules', '@deepseek-ai', 'dsh', 'lib'));
fs.mkdirSync(path.join(stage, 'node_modules', '@deepseek-ai', 'dsh'), { recursive: true });
fs.copyFileSync(path.join(dshDir, 'package.json'), path.join(stage, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'));
addTree(path.join(dshDir, 'node_modules'), path.join(stage, 'node_modules', '@deepseek-ai', 'dsh', 'node_modules'));
const systemNode = process.env.LANLINK_BUILD_NODE || process.execPath;
if (!exists(systemNode)) throw new Error('Node executable not found: ' + systemNode);
fs.copyFileSync(systemNode, path.join(stage, 'node.exe'));
const manifest = { schema: 1, version: VERSION, node: process.version, platform: 'win32', arch: process.arch, profile: 'sdk-minimal', packages: seen.size, createdAt: new Date().toISOString(), capabilities: ['sdk-minimal', 'vision', 'web-search', 'reasoning-effort'] };
fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2));

console.log('Staged runtime. Creating', archive);
if (exists(archive)) fs.rmSync(archive);
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const tr = spawnSync(tar, ['-czf', archive, '-C', stage, 'node.exe', 'node_modules', 'manifest.json'], { stdio: 'inherit', windowsHide: true });
if (tr.error || tr.status !== 0) { console.error('tar failed', tr.error || tr.status); process.exit(1); }
const hash = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
const size = fs.statSync(archive).size;
fs.writeFileSync(path.join(outDir, 'dsh-runtime.json'), JSON.stringify({ ...manifest, archive: 'dsh-runtime.tar.gz', sha256: hash, bytes: size }, null, 2));
console.log('DSH runtime archive ready:', archive);
console.log('bytes=' + size + ' sha256=' + hash);
