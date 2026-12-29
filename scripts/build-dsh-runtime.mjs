// Build the offline DSH runtime archive for the host or for a cross target.
// Prerequisite: @deepseek-ai/dsh-sdk-minimal and its deps are installed in node_modules (or --modules).
// Usage: node scripts/build-dsh-runtime.mjs [--target=linux-x64] [--modules=.tools/v17-runtime/linux-x64/node_modules --node=... --out=...]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { targetFromArgv, nodeExecutableName, runtimeArchivePath, runtimeManifestPath } from '../shared/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
function argValue(name) {
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a === '--' + name) return argv[++i]; if (a.startsWith('--' + name + '=')) return a.slice(name.length + 3); }
  return null;
}
const target = targetFromArgv(argv, process.platform + "-" + process.arch);
const nm = path.resolve(ROOT, argValue('modules') || 'node_modules');
const nodeArg = argValue('node') || (target.platform === process.platform && target.arch === process.arch ? process.execPath : '');
if (!nodeArg) { console.error('cross target requires --node=<target Node executable>'); process.exit(1); }
const nodePath = path.resolve(ROOT, nodeArg);
const archive = path.resolve(ROOT, argValue('out') || path.relative(ROOT, runtimeArchivePath(ROOT, target)));
const manifestPath = path.resolve(ROOT, argValue('manifest-out') || path.relative(ROOT, runtimeManifestPath(ROOT, target)));
const outDir = path.dirname(archive);
const stage = path.join(outDir, '.build-' + target.id);
const VERSION = '0.3.0-rc.4';
const CLI_IMPORTS = ['dsh-app-boot','dsh-home-paths','dsh-official-bundles','dsh-plugin-manager','dsh-atomic-write','dsh-http-proxy','dsh-launch-environment','dsh-cmdline'];
const WEB_PACKAGES = ['dsh-web','dsh-web-search-deepseek','dsh-web-deepseek-api','dsh-web-fetch-http','dsh-tool-web'];
const pkgJson = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
const moduleBoundary = path.dirname(nm);
function resolvePackageDir(name, fromDir) {
  let cur = fromDir;
  while (true) {
    if (path.basename(cur).toLowerCase() !== 'node_modules') {
      const cand = path.join(cur, 'node_modules', ...name.split('/'));
      if (exists(path.join(cand, 'package.json'))) return cand;
    }
    if (cur === moduleBoundary) return null;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}
const sm = exists(path.join(nm, "@deepseek-ai", "dsh-sdk-minimal", "package.json")) ? path.join(nm, "@deepseek-ai", "dsh-sdk-minimal") : path.join(ROOT, "node_modules", "@deepseek-ai", "dsh-sdk-minimal");
const dshDir = path.join(ROOT, 'node_modules', '@deepseek-ai', 'dsh');
if (!exists(path.join(sm, 'package.json')) || !exists(path.join(dshDir, 'lib', 'bin.js'))) { console.error('missing @deepseek-ai/dsh-sdk-minimal in modules or @deepseek-ai/dsh in repo node_modules'); process.exit(1); }
const smPkg = pkgJson(sm);
const roots = [...Object.keys(smPkg.dependencies || {}), ...WEB_PACKAGES.map((p) => '@deepseek-ai/' + p), ...CLI_IMPORTS.map((p) => '@deepseek-ai/' + p)];
const seen = new Map();
const moduleRoot = path.dirname(path.resolve(nm));
const queue = roots.map((name) => ({ name, from: moduleRoot }));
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
console.log('DSH target ' + target.id + ' closure:', seen.size, 'packages from', path.relative(ROOT, nm) + '; missing:', missing.size ? [...missing].join(', ') : 'none');
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
function addTree(src, dest) {
  if (!exists(src)) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true, dereference: true, force: true });
}
for (const dir of seen.keys()) {
  const rel = path.relative(nm, dir);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('package outside node_modules: ' + dir);
  addTree(dir, path.join(stage, 'node_modules', rel));
}
addTree(path.join(dshDir, 'lib'), path.join(stage, 'node_modules', '@deepseek-ai', 'dsh', 'lib'));
fs.mkdirSync(path.join(stage, 'node_modules', '@deepseek-ai', 'dsh'), { recursive: true });
fs.copyFileSync(path.join(dshDir, 'package.json'), path.join(stage, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'));
addTree(path.join(dshDir, 'node_modules'), path.join(stage, 'node_modules', '@deepseek-ai', 'dsh', 'node_modules'));
if (!exists(nodePath)) throw new Error("Node executable not found: " + nodePath);
const nodeName = nodeExecutableName(target.platform);
fs.copyFileSync(nodePath, path.join(stage, nodeName));
if (target.platform !== 'win32') fs.chmodSync(path.join(stage, nodeName), 0o755);
let nodeVersion = argValue('node-version');
if (!nodeVersion && target.platform === process.platform && target.arch === process.arch) {
  const v = spawnSync(nodePath, ['--version'], { encoding: 'utf8', windowsHide: true });
  if (v.status === 0) nodeVersion = v.stdout.trim();
}
if (!nodeVersion) {
  const match = /node-v(\d+\.\d+\.\d+)/i.exec(nodePath);
  if (match) nodeVersion = 'v' + match[1];
}
if (!nodeVersion) nodeVersion = process.version;
const manifest = { schema: 1, version: VERSION, node: nodeVersion, platform: target.platform, arch: target.arch, target: target.id, profile: 'sdk-minimal', packages: seen.size, createdAt: new Date().toISOString(), capabilities: ['sdk-minimal', 'vision', 'web-search', 'reasoning-effort'] };
fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2));
fs.mkdirSync(outDir, { recursive: true });
console.log('Staged runtime for ' + target.id + '. Creating ' + path.relative(ROOT, archive));
if (exists(archive)) fs.rmSync(archive);
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const tr = spawnSync(tar, ['-czf', archive, '-C', stage, nodeName, 'node_modules', 'manifest.json'], { stdio: 'inherit', windowsHide: true });
if (tr.error || tr.status !== 0) { console.error('tar failed', tr.error || tr.status); process.exit(1); }
const hash = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
const size = fs.statSync(archive).size;
fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, archive: path.basename(archive), sha256: hash, bytes: size }, null, 2));
fs.rmSync(stage, { recursive: true, force: true });
console.log('DSH runtime archive ready: ' + path.relative(ROOT, archive));
console.log('bytes=' + size + ' sha256=' + hash);
