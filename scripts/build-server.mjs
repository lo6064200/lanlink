// Compile the Bun server (with embedded web UI, DSH runtime, and platform frpc) into a release artifact.
// Usage: bun run scripts/build-server.mjs [--target=linux-x64|linux-arm64|darwin-x64|darwin-arm64|win32-x64]
import fs from 'node:fs';
import path from 'node:path';
import { appendRuntimeArchive, BUNDLED_DSH_VERSION } from '../shared/dsh-bundle.mjs';
import { targetFromArgv, frpcGzipAsset, serverArtifactName, runtimeArchivePath } from '../shared/platform.mjs';
import { MOLI_VERSION, MOLI_TARGETS, moliGzipAsset } from '../shared/moli-feature.mjs';

const root = path.resolve(import.meta.dir, '..');
const argv = process.argv.slice(2);
const target = targetFromArgv(argv);
const outDir = path.join(root, 'release');
const outFile = path.join(outDir, serverArtifactName(target.platform, target.arch));
const embedded = path.join(root, 'server', 'src', 'embedded-web.mjs');
const icon = path.join(root, 'assets', 'icon.ico');
const runtimeArchive = runtimeArchivePath(root, target);
const frpName = frpcGzipAsset(target.platform, target.arch);
const frpGz = path.join(root, 'assets', 'frp', frpName);
const moliTarget = target.id;
const moliGz = path.join(root, 'assets', 'moli', moliGzipAsset(moliTarget));

// Pin the release verification key and native update helper into this build.
for (const [script, extra] of [['embed-update-config.mjs', []], ['build-update-helpers.mjs', ['--target=' + target.id, '--kind=server', '--embed=server/src/embedded-update-helpers.mjs']]]) {
  const r = Bun.spawnSync([process.execPath, path.join(root, 'scripts', script), ...extra], { cwd: root, stdout: 'inherit', stderr: 'inherit', env: process.env });
  if (r.exitCode !== 0) { console.error('Update signing/helper build failed: ' + script); process.exit(r.exitCode || 1); }
}
if (fs.existsSync(path.join(root, 'server', 'src', 'embedded-update-keys.mjs'))) console.log('Embedding release verification keys from local build configuration');
if (!fs.existsSync(embedded)) { console.error('embedded-web.mjs missing — run npm run web:embed first'); process.exit(1); }
if (!fs.existsSync(runtimeArchive)) { console.error(path.relative(root, runtimeArchive) + ' missing — build the target DSH runtime first'); process.exit(1); }
if (!fs.existsSync(frpGz)) { console.error('assets/frp/' + frpName + ' missing — FRP client cannot be bundled for ' + target.id); process.exit(1); }
if (!MOLI_TARGETS[moliTarget] || !fs.existsSync(moliGz)) { console.error(path.relative(root, moliGz) + ' missing — Moli browser runtime cannot be bundled for ' + target.id); process.exit(1); }
console.log('Target: ' + target.id + ' (' + target.osLabel + ' ' + target.arch + ')');
console.log('Embedding frpc 0.72.1 client for ' + target.id + ' …');
const embedProc = Bun.spawnSync([process.execPath, path.join(root, 'scripts', 'embed-frp.mjs'), '--target=' + target.id], { cwd: root, stdout: 'inherit', stderr: 'inherit' });
if (embedProc.exitCode !== 0) { console.error('FRP embedding failed with exit code ' + embedProc.exitCode); process.exit(embedProc.exitCode || 1); }
console.log('Embedding Moli ' + MOLI_VERSION + ' browser runtime for ' + target.id + ' …');
const moliEmbed = Bun.spawnSync([process.execPath, path.join(root, 'scripts', 'embed-moli.mjs'), '--target=' + target.id], { cwd: root, stdout: 'inherit', stderr: 'inherit' });
if (moliEmbed.exitCode !== 0) { console.error('Moli embedding failed with exit code ' + moliEmbed.exitCode); process.exit(moliEmbed.exitCode || 1); }
fs.mkdirSync(outDir, { recursive: true });
const isWin = target.platform === 'win32';
const bundledTmp = path.join(outDir, '.LANLink-Server.' + target.id + '.building' + (isWin ? '.exe' : ''));
try { fs.rmSync(bundledTmp, { force: true }); } catch {}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const winVersion = String(pkg.version).replace(/[^0-9.].*$/, '') + '.0';
const bunTarget = 'bun-' + (target.platform === 'darwin' ? 'darwin' : target.platform === 'win32' ? 'windows' : 'linux') + '-' + target.arch;
const args = [process.execPath, 'build', path.join(root, 'server', 'src', 'index.mjs'), '--compile', '--minify', '--target=' + bunTarget, '--outfile=' + bundledTmp];
const bunRuntimeIdx = argv.indexOf('--bun-runtime');
const bunRuntimeArg = bunRuntimeIdx >= 0 ? argv[bunRuntimeIdx + 1] : argv.find((a) => a.startsWith('--bun-runtime='))?.slice('--bun-runtime='.length);
if (bunRuntimeArg) {
  const bunRuntime = path.resolve(root, bunRuntimeArg);
  if (!fs.existsSync(bunRuntime) || !fs.statSync(bunRuntime).isFile()) { console.error('--bun-runtime file not found: ' + bunRuntime); process.exit(1); }
  args.push('--compile-executable-path=' + bunRuntime);
  console.log('Using target Bun runtime: ' + path.relative(root, bunRuntime));
}
if (isWin) {
  if (fs.existsSync(icon)) args.push('--windows-icon=' + icon);
  args.push('--windows-title=LANLink Server', '--windows-publisher=LANLink', '--windows-version=' + winVersion, '--windows-description=LANLink local area network IM server');
}
console.log('Building ' + path.relative(root, outFile) + ' (' + bunTarget + ') …');
const proc = Bun.spawnSync(args, { cwd: root, stdout: 'inherit', stderr: 'inherit' });
if (proc.exitCode !== 0) { console.error('Server build failed with exit code ' + proc.exitCode); process.exit(proc.exitCode || 1); }
if (!isWin) fs.chmodSync(bundledTmp, 0o755);
console.log('Embedding DSH ' + BUNDLED_DSH_VERSION + ' runtime archive for ' + target.id + ' …');
const packed = appendRuntimeArchive(bundledTmp, runtimeArchive, outFile);
if (!isWin) fs.chmodSync(outFile, 0o755);
try { fs.rmSync(bundledTmp, { force: true }); } catch {}
console.log('Server built: ' + path.relative(root, outFile) + ' (' + (fs.statSync(outFile).size / 1024 / 1024).toFixed(1) + ' MB)' + ' + bundled DSH archive ' + packed.sha256.slice(0, 12));

// An installable server uses an explicit launcher/manifest; do not silently wrap every raw exe.
