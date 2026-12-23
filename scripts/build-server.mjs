// Compile the Bun server (with embedded web UI) into release/LANLink-Server.exe.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dir, '..');
const outDir = path.join(root, 'release');
const outFile = path.join(outDir, 'LANLink-Server.exe');
const embedded = path.join(root, 'server', 'src', 'embedded-web.mjs');
const icon = path.join(root, 'assets', 'icon.ico');

if (!fs.existsSync(embedded)) { console.error('embedded-web.mjs missing — run npm run web:embed first'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });

const args = [process.execPath, 'build', path.join(root, 'server', 'src', 'index.mjs'), '--compile', '--minify', '--outfile', outFile];
if (fs.existsSync(icon)) args.push('--windows-icon=' + icon);
args.push('--windows-title=LANLink Server', '--windows-publisher=LANLink', '--windows-version=1.0.0.0', '--windows-description=LANLink local area network IM server');
console.log('Building ' + path.relative(root, outFile) + ' …');
const proc = Bun.spawnSync(args, { cwd: root, stdout: 'inherit', stderr: 'inherit' });
if (proc.exitCode !== 0) { console.error('Server build failed with exit code ' + proc.exitCode); process.exit(proc.exitCode || 1); }
console.log('Server built: ' + path.relative(root, outFile) + ' (' + (fs.statSync(outFile).size / 1024 / 1024).toFixed(1) + ' MB)');
