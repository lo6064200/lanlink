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

if (!fs.existsSync(electronExe)) { console.error('Electron runtime missing: ' + electronExe + '\nRun: node node_modules/electron/install.js'); process.exit(1); }
if (!fs.existsSync(builderCli)) { console.error('electron-builder missing — run bun install first'); process.exit(1); }
console.log('Packaging LANLink-Client.exe with electron-builder (portable x64) …');
const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false', ELECTRON_BUILDER_CACHE: path.join(root, '.cache', 'electron-builder'), ELECTRON_BUILDER_BINARIES_MIRROR: process.env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/' };
const proc = spawnSync(process.execPath, [builderCli, '--win', 'portable', '--x64', '--publish', 'never'], { cwd: root, env, stdio: 'inherit' });
if (proc.status !== 0) { console.error('Client build failed with exit code ' + proc.status); process.exit(proc.status || 1); }
if (!fs.existsSync(artifact)) { console.error('Expected artifact missing: ' + artifact); process.exit(1); }
fs.mkdirSync(releaseDir, { recursive: true });
fs.copyFileSync(artifact, finalExe);
console.log('Client built: ' + path.relative(root, finalExe) + ' (' + (fs.statSync(finalExe).size / 1024 / 1024).toFixed(1) + ' MB)');
