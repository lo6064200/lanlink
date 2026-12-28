// Compile the Bun server (with embedded web UI) into release/LANLink-Server.exe.
import fs from 'node:fs';
import path from 'node:path';
import { appendRuntimeArchive, BUNDLED_DSH_VERSION } from '../shared/dsh-bundle.mjs';

const root = path.resolve(import.meta.dir, '..');
const outDir = path.join(root, 'release');
const outFile = path.join(outDir, 'LANLink-Server.exe');
const embedded = path.join(root, 'server', 'src', 'embedded-web.mjs');
const icon = path.join(root, 'assets', 'icon.ico');
const runtimeArchive = path.join(root, 'runtime', 'dsh-runtime.tar.gz');
const frpGz = path.join(root, 'assets', 'frp', 'frpc.exe.gz');

if (!fs.existsSync(embedded)) { console.error('embedded-web.mjs missing — run npm run web:embed first'); process.exit(1); }
if (!fs.existsSync(runtimeArchive)) { console.error('runtime/dsh-runtime.tar.gz missing — run node scripts/build-dsh-runtime.mjs after installing @deepseek-ai/dsh@' + BUNDLED_DSH_VERSION); process.exit(1); }
if (!fs.existsSync(frpGz)) { console.error('assets/frp/frpc.exe.gz missing — FRP client cannot be bundled'); process.exit(1); }
console.log('Embedding official frpc 0.72.1 client …');
const embedProc = Bun.spawnSync([process.execPath, path.join(root, 'scripts', 'embed-frp.mjs')], { cwd: root, stdout: 'inherit', stderr: 'inherit' });
if (embedProc.exitCode !== 0) { console.error('FRP embedding failed with exit code ' + embedProc.exitCode); process.exit(embedProc.exitCode || 1); }
fs.mkdirSync(outDir, { recursive: true });
const bundledTmp = path.join(outDir, '.LANLink-Server.building.exe');
try { fs.rmSync(bundledTmp, { force: true }); } catch {}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const winVersion = String(pkg.version).replace(/[^0-9.].*$/, '') + '.0';
const args = [process.execPath, 'build', path.join(root, 'server', 'src', 'index.mjs'), '--compile', '--minify', '--outfile', bundledTmp];
if (fs.existsSync(icon)) args.push('--windows-icon=' + icon);
args.push('--windows-title=LANLink Server', '--windows-publisher=LANLink', '--windows-version=' + winVersion, '--windows-description=LANLink local area network IM server');
console.log('Building ' + path.relative(root, outFile) + ' …');
const proc = Bun.spawnSync(args, { cwd: root, stdout: 'inherit', stderr: 'inherit' });
if (proc.exitCode !== 0) { console.error('Server build failed with exit code ' + proc.exitCode); process.exit(proc.exitCode || 1); }
console.log('Embedding DSH ' + BUNDLED_DSH_VERSION + ' runtime archive …');
const packed = appendRuntimeArchive(bundledTmp, runtimeArchive, outFile);
try { fs.rmSync(bundledTmp, { force: true }); } catch {}
console.log('Server built: ' + path.relative(root, outFile) + ' (' + (fs.statSync(outFile).size / 1024 / 1024).toFixed(1) + ' MB)' + ' + bundled DSH archive ' + packed.sha256.slice(0, 12));
