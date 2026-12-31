#!/usr/bin/env bun
// Reproducible Moli 运行时获取脚本。来源固定为 lexmount/moli v1.1.38 的官方发布包。
// 需要 Bun 1.5.0（gzip 输出的校验值基于该版本内置 zlib）。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { MOLI_VERSION, MOLI_TARGETS, moliSha256 } from '../shared/moli-feature.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MOLI_ARCHIVES = {
  'win32-x64': { rust: 'x86_64-pc-windows-msvc', archive: 'moli-x86_64-pc-windows-msvc.zip', size: 48036806, sha256: 'ada7574279d340dce15618ce3f790e1ec9c08fbff72ed6c90afcf6dcb178722f' },
  'linux-x64': { rust: 'x86_64-unknown-linux-gnu', archive: 'moli-x86_64-unknown-linux-gnu.tar.gz', size: 48917202, sha256: '07c42bbd7c505fdd044de979e8911d341c1732ecd32468a849d671b205780f02' },
  'linux-arm64': { rust: 'aarch64-unknown-linux-gnu', archive: 'moli-aarch64-unknown-linux-gnu.tar.gz', size: 47756376, sha256: '8505016e8e73765f03b2e0acedc791b3f1e696958ad187341712e93ed769d24e' },
  'darwin-x64': { rust: 'x86_64-apple-darwin', archive: 'moli-x86_64-apple-darwin.tar.gz', size: 49372864, sha256: 'ade14b184328c7107b43faad744c36287dc7706654e8a5c8da847a59264be93c' },
  'darwin-arm64': { rust: 'aarch64-apple-darwin', archive: 'moli-aarch64-apple-darwin.tar.gz', size: 44788939, sha256: '6d7d1a95efbfb63220c10bbb376fe41dea48ff77d75d416b5efe8d79dc7e0289' },
};

function usage() {
  console.log('用法: bun scripts/fetch-moli.mjs [targets...] [--from-dir <dir>] [--force]');
  console.log('targets: ' + Object.keys(MOLI_TARGETS).join(' ') + '（默认全部）');
  console.log('--from-dir: 从已下载的官方发布包目录读取，不访问网络；默认缓存在 .cache/moli-download');
}

function parseArgs(argv) {
  const targets = [];
  let fromDir = '';
  let force = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { usage(); process.exit(0); }
    if (a === '--force') { force = true; continue; }
    if (a === '--from-dir') { fromDir = argv[++i] || ''; if (!fromDir) throw new Error('--from-dir 缺少目录'); continue; }
    if (a.startsWith('--')) throw new Error('未知参数: ' + a);
    if (!MOLI_TARGETS[a]) throw new Error('未知目标: ' + a + '；可选: ' + Object.keys(MOLI_TARGETS).join(', '));
    targets.push(a);
  }
  if (!targets.length) targets.push(...Object.keys(MOLI_TARGETS));
  return { targets, fromDir, force };
}

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error('下载 Moli 失败 HTTP ' + res.status + ': ' + url);
  const data = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest + '.tmp', data);
  fs.renameSync(dest + '.tmp', dest);
}

async function binaryFromArchive(archiveBytes, target, src) {
  const meta = MOLI_TARGETS[target];
  const wanted = 'moli-v' + MOLI_VERSION + '-' + src.rust + '/' + meta.binary;
  const files = await new Bun.Archive(archiveBytes).files();
  let hit = null;
  for (const [name, entry] of files) {
    const norm = String(name).replace(/\\/g, '/');
    if (norm === wanted) { hit = entry; break; }
  }
  if (!hit) throw new Error('官方压缩包中未找到 ' + wanted);
  const binary = Buffer.from(await hit.bytes());
  if (binary.length < 10 * 1024 * 1024) throw new Error('Moli 程序异常小: ' + binary.length);
  const actual = moliSha256(binary);
  if (actual !== meta.binarySha256) throw new Error('Moli 程序校验失败: ' + target + ' 实际 ' + actual + ' 期望 ' + meta.binarySha256);
  return binary;
}

export async function fetchMoliTarget(target, opts = {}) {
  const meta = MOLI_TARGETS[target];
  const src = MOLI_ARCHIVES[target];
  if (!meta || !src) throw new Error('未知 Moli 目标: ' + target);
  const out = path.join(root, 'assets', 'moli', 'moli-' + target + '.gz');
  if (!opts.force && fs.existsSync(out)) {
    const current = fs.readFileSync(out);
    if (moliSha256(current) === meta.gzipSha256) return { target, path: out, cached: true, size: current.length };
    console.log('[moli] ' + target + ' 本地 gzip 校验不符或已过期，重新生成');
  }
  let archivePath = opts.fromDir ? path.resolve(opts.fromDir, src.archive) : path.join(root, '.cache', 'moli-download', src.archive);
  if (!fs.existsSync(archivePath)) {
    if (opts.fromDir) throw new Error('--from-dir 中缺少 ' + archivePath);
    const url = 'https://github.com/lexmount/moli/releases/download/v' + MOLI_VERSION + '/' + src.archive;
    console.log('[moli] 下载 ' + url);
    await download(url, archivePath);
  }
  const archiveBytes = fs.readFileSync(archivePath);
  if (archiveBytes.length !== src.size) throw new Error('官方包大小不符: ' + target + ' 实际 ' + archiveBytes.length + ' 期望 ' + src.size);
  const archiveSha = moliSha256(archiveBytes);
  if (archiveSha !== src.sha256) throw new Error('官方包校验失败: ' + target + ' 实际 ' + archiveSha + ' 期望 ' + src.sha256);
  const binary = await binaryFromArchive(archiveBytes, target, src);
  const gzip = zlib.gzipSync(binary, { level: 9 });
  const gzipSha = moliSha256(gzip);
  if (gzipSha !== meta.gzipSha256) throw new Error('gzip 校验失败: ' + target + ' 实际 ' + gzipSha + ' 期望 ' + meta.gzipSha256 + '（请使用 Bun 1.5.0）');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out + '.tmp', gzip);
  fs.renameSync(out + '.tmp', out);
  console.log('[moli] ' + target + ' OK: archive ' + archiveSha.slice(0, 12) + '… binary ' + binary.length + ' B, gzip ' + gzip.length + ' B ' + gzipSha.slice(0, 12) + '…');
  return { target, path: out, cached: false, size: gzip.length, binarySize: binary.length, gzipSha256: gzipSha };
}

if (import.meta.main) {
  const opts = parseArgs(process.argv.slice(2));
  for (const t of opts.targets) await fetchMoliTarget(t, opts);
  console.log('[moli] 已完成 ' + opts.targets.length + ' 个目标');
}
