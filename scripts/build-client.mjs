// Package the Electron client as a single portable Windows executable.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dir, '..');
const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
const electronExe = path.join(electronDist, 'electron.exe');
const builderCli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
const outputDir = path.join(root, 'build-out');
const artifact = path.join(outputDir, 'LANLink-Client.exe');
const releaseDir = path.join(root, 'release');
const finalExe = path.join(releaseDir, 'LANLink-Client.exe');
const runtimeArchive = path.join(root, 'runtime', 'dsh-runtime.tar.gz');

if (!fs.existsSync(electronExe)) { console.error('Electron runtime missing: ' + electronExe + '\nRun: node node_modules/electron/install.js'); process.exit(1); }
if (!fs.existsSync(builderCli)) { console.error('electron-builder missing — run bun install first'); process.exit(1); }
if (!fs.existsSync(runtimeArchive)) { console.error('runtime/dsh-runtime.tar.gz missing — build the embedded DSH runtime first'); process.exit(1); }
// The one-click portable update needs both the pinned verification key and the helper beside the exe.
for (const [script, extra] of [['embed-update-config.mjs', []], ['build-update-helpers.mjs', ['--target=win32-x64', '--kind=client', '--embed=server/src/embedded-update-helpers.mjs']]]) {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', script), ...extra], { cwd: root, env: process.env, stdio: 'inherit' });
  if (r.status !== 0) { console.error('Update signing/helper build failed: ' + script); process.exit(r.status || 1); }
}
console.log('Packaging LANLink-Client.exe with electron-builder (portable x64) …');
const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false', ELECTRON_BUILDER_CACHE: path.join(root, '.cache', 'electron-builder'), ELECTRON_BUILDER_BINARIES_MIRROR: process.env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/' };
const proc = spawnSync(process.execPath, [builderCli, '--win', 'portable', '--x64', '--publish', 'never'], { cwd: root, env, stdio: 'inherit' });
if (proc.status !== 0) { console.error('Client build failed with exit code ' + proc.status); process.exit(proc.status || 1); }
if (!fs.existsSync(artifact)) { console.error('Expected artifact missing: ' + artifact); process.exit(1); }
const unpackedArchive = path.join(outputDir, 'win-unpacked', 'resources', 'dsh-runtime.tar.gz');
if (!fs.existsSync(unpackedArchive)) { console.error('Bundled DSH archive was not copied to resources: ' + unpackedArchive); process.exit(1); }
console.log('Verified bundled DSH archive in resources (' + (fs.statSync(unpackedArchive).size / 1024 / 1024).toFixed(1) + ' MB)');
fs.mkdirSync(releaseDir, { recursive: true });
fs.copyFileSync(artifact, finalExe);
console.log('Client built: ' + path.relative(root, finalExe) + ' (' + (fs.statSync(finalExe).size / 1024 / 1024).toFixed(1) + ' MB)');
