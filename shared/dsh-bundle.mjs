// Embedded DeepSeek Harness runtime bundle: discovery, extraction and append footer.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nodeExecutableName } from './platform.mjs';

export const BUNDLE_MAGIC = Buffer.from('LLDSH001', 'ascii');
export const BUNDLE_FOOTER_SIZE = 48;
export const BUNDLED_DSH_VERSION = '0.3.0-rc.4';
export const DSH_ENTRY_REL = path.join('node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');

function fail(message, code = 'DSH_BUNDLE_ERROR') {
  const err = new Error(message);
  err.code = code;
  return err;
}

export function hashFileSync(filePath, start = 0, length = null) {
  const size = length === null ? Math.max(0, fs.statSync(filePath).size - start) : length;
  const fd = fs.openSync(filePath, 'r');
  const hash = crypto.createHash('sha256');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let pos = 0;
    while (pos < size) {
      const n = fs.readSync(fd, buf, 0, Math.min(buf.length, size - pos), start + pos);
      if (!n) break;
      hash.update(buf.subarray(0, n));
      pos += n;
    }
    if (pos !== size) throw fail('读取 DSH 运行时归档时提前结束', 'DSH_BUNDLE_SHORT_READ');
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

function readFooterFromFile(exePath) {
  let fd;
  try {
    fd = fs.openSync(exePath, 'r');
    const size = fs.fstatSync(fd).size;
    if (size < BUNDLE_FOOTER_SIZE) return null;
    const buf = Buffer.alloc(BUNDLE_FOOTER_SIZE);
    fs.readSync(fd, buf, 0, BUNDLE_FOOTER_SIZE, size - BUNDLE_FOOTER_SIZE);
    if (!buf.subarray(0, 8).equals(BUNDLE_MAGIC)) return null;
    const lengthBig = buf.readBigUInt64LE(40);
    if (lengthBig > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    const length = Number(lengthBig);
    if (!length || size - BUNDLE_FOOTER_SIZE - length < 0) return null;
    return { offset: size - BUNDLE_FOOTER_SIZE - length, length, sha256: buf.subarray(8, 40).toString('hex') };
  } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

function existingFile(filePath) {
  try { return fs.statSync(filePath).isFile(); } catch { return false; }
}

/** Returns a descriptor for the bundled DSH archive, or null when this build has none. */
export function locateRuntimeArchive(opts = {}) {
  const env = opts.env || process.env;
  const explicit = opts.archivePath || env.LANLINK_DSH_ARCHIVE;
  const sources = [];
  if (explicit) sources.push(explicit);
  const resourcesPath = opts.resourcesPath !== undefined ? opts.resourcesPath : process.resourcesPath;
  if (resourcesPath) sources.push(path.join(resourcesPath, 'dsh-runtime.tar.gz'));
  const exe = opts.executablePath || process.execPath;
  if (exe) sources.push(path.join(path.dirname(exe), 'dsh-runtime.tar.gz'));
  for (const file of sources) {
    if (file && existingFile(file)) return { kind: 'file', file: path.resolve(file), offset: 0, length: fs.statSync(file).size, sha256: '' };
  }
  if (exe && existingFile(exe)) {
    const footer = readFooterFromFile(exe);
    if (footer) return { kind: 'appended', file: path.resolve(exe), offset: footer.offset, length: footer.length, sha256: footer.sha256 };
  }
  // Development checkout fallback (never required in packaged builds).
  try {
    const repoArchive = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'runtime', 'dsh-runtime.tar.gz');
    if (existingFile(repoArchive)) return { kind: 'file', file: repoArchive, offset: 0, length: fs.statSync(repoArchive).size, sha256: '' };
  } catch {}
  return null;
}

function copyRangeToFile(source, destPath) {
  const fdIn = fs.openSync(source.file, 'r');
  const fdOut = fs.openSync(destPath, 'w');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let pos = 0;
    while (pos < source.length) {
      const n = fs.readSync(fdIn, buf, 0, Math.min(buf.length, source.length - pos), source.offset + pos);
      if (!n) throw fail('复制 DSH 运行时归档时提前结束', 'DSH_BUNDLE_SHORT_READ');
      fs.writeSync(fdOut, buf, 0, n);
      pos += n;
    }
  } finally { fs.closeSync(fdIn); fs.closeSync(fdOut); }
}

function tarCommand() {
  if (process.platform === 'win32') {
    const candidate = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    if (existingFile(candidate)) return candidate;
  }
  return 'tar';
}

function extractArchive(archiveOnDisk, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const res = spawnSync(tarCommand(), ['-xzf', archiveOnDisk, '-C', destDir], {
    encoding: 'utf8', windowsHide: true, timeout: 180000,
  });
  if (res.error || res.status !== 0) {
    const detail = (res.error && res.error.message) || (res.stderr || '').trim().slice(0, 300) || ('exit ' + res.status);
    throw fail('解压内置 DSH 运行时失败：' + detail, 'DSH_BUNDLE_EXTRACT_FAILED');
  }
}

const resolvedCache = new Map();

/** Extract (once) and return the embedded DSH runtime. The extracted directory is content-addressed by archive SHA-256. */
export function ensureBundledDshRuntime(opts = {}) {
  const cacheDir = path.resolve(opts.cacheDir || path.join(os.tmpdir(), 'lanlink-dsh-runtime'));
  const cacheKey = [cacheDir, opts.archivePath || '', opts.executablePath || process.execPath, opts.resourcesPath !== undefined ? opts.resourcesPath : (process.resourcesPath || '')].join('|');
  if (resolvedCache.has(cacheKey)) return resolvedCache.get(cacheKey);
  const work = doEnsureBundledDshRuntime({ ...opts, cacheDir }).catch((err) => { resolvedCache.delete(cacheKey); throw err; });
  resolvedCache.set(cacheKey, work);
  return work;
}

async function doEnsureBundledDshRuntime(opts) {
  const cacheDir = opts.cacheDir;
  // An explicit directory is a development convenience. Packaged builds use the archive below.
  const directDir = opts.runtimeDir || (opts.env || process.env).LANLINK_DSH_RUNTIME_DIR || '';
  if (directDir) {
    const root = path.resolve(directDir);
    const command = path.join(root, nodeExecutableName());
    const entry = path.join(root, DSH_ENTRY_REL);
    if (!existingFile(command) || !existingFile(entry)) throw fail('LANLINK_DSH_RUNTIME_DIR 指向的 DSH 运行时不完整', 'DSH_BUNDLE_INVALID_DIR');
    if (process.platform !== 'win32') { try { fs.chmodSync(command, 0o755); } catch {} }
    return { command, entry, profile: opts.profile || 'sdk-minimal', version: BUNDLED_DSH_VERSION, root, direct: true };
  }
  const source = locateRuntimeArchive(opts);
  if (!source) throw fail('当前 LANLink 构建未包含内置 DSH 运行时。请重新下载完整安装包，或在管理员设置中配置自定义 DSH 命令。', 'DSH_BUNDLE_NOT_FOUND');
  // Validate archived hash and ensure it matches the footer before trusting extracted files.
  const actualSha = hashFileSync(source.file, source.offset, source.length);
  if (source.sha256 && actualSha !== source.sha256) throw fail('内置 DSH 运行时校验失败（SHA-256 不匹配）', 'DSH_BUNDLE_CHECKSUM');
  const sha = actualSha;
  const destDir = path.join(cacheDir, 'dsh-' + sha.slice(0, 12));
  const readyFile = path.join(destDir, '.lanlink-ready.json');
  const entry = path.join(destDir, DSH_ENTRY_REL);
  const nodeExe = path.join(destDir, nodeExecutableName());
  try { if (JSON.parse(fs.readFileSync(readyFile, 'utf8')).sha256 === sha && existingFile(nodeExe) && existingFile(entry)) {
    if (process.platform !== 'win32') { try { fs.chmodSync(nodeExe, 0o755); } catch {} }
    return { command: nodeExe, entry, profile: opts.profile || 'sdk-minimal', version: BUNDLED_DSH_VERSION, root: destDir, sha256: sha };
  } } catch {}
  fs.mkdirSync(cacheDir, { recursive: true });
  const stamp = process.pid + '-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
  const tmpDir = path.join(cacheDir, '.extract-' + stamp);
  let archiveOnDisk = source.file;
  let tempArchive = '';
  try {
    if (source.kind === 'appended') {
      tempArchive = path.join(cacheDir, '.archive-' + sha.slice(0, 16) + '-' + stamp + '.tar.gz');
      copyRangeToFile(source, tempArchive);
      archiveOnDisk = tempArchive;
    }
    extractArchive(archiveOnDisk, tmpDir);
    const extractedNode = path.join(tmpDir, nodeExecutableName());
    const extractedEntry = path.join(tmpDir, DSH_ENTRY_REL);
    if (!existingFile(extractedNode) || !existingFile(extractedEntry)) throw fail('内置 DSH 运行时归档缺少 ' + nodeExecutableName() + ' 或 DSH 入口文件', 'DSH_BUNDLE_INCOMPLETE');
    let manifest = null; try { manifest = JSON.parse(fs.readFileSync(path.join(tmpDir, 'manifest.json'), 'utf8')); } catch {}
    if (!manifest || manifest.platform !== process.platform || manifest.arch !== process.arch) throw fail('内置 DSH 运行时与当前平台不匹配（需要 ' + process.platform + '-' + process.arch + '）', 'DSH_BUNDLE_PLATFORM_MISMATCH');
    if (process.platform !== 'win32') fs.chmodSync(extractedNode, 0o755);
    fs.writeFileSync(path.join(tmpDir, '.lanlink-ready.json'), JSON.stringify({ schema: 1, sha256: sha, version: BUNDLED_DSH_VERSION, platform: process.platform, arch: process.arch }), 'utf8');
    try { fs.rmSync(destDir, { recursive: true, force: true }); } catch {}
    fs.renameSync(tmpDir, destDir);
  } catch (err) {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    if (err && err.code) throw err;
    throw fail('准备内置 DSH 运行时失败：' + (err && err.message || err), 'DSH_BUNDLE_FAILED');
  } finally { if (tempArchive) try { fs.rmSync(tempArchive, { force: true }); } catch {} }
  return { command: nodeExe, entry, profile: opts.profile || 'sdk-minimal', version: BUNDLED_DSH_VERSION, root: destDir, sha256: sha };
}

/** Append archive bytes and a fixed footer to an executable (build-time helper). */
export function appendRuntimeArchive(executablePath, archivePath, outputPath = executablePath) {
  if (path.resolve(outputPath) !== path.resolve(executablePath)) fs.copyFileSync(executablePath, outputPath);
  const length = fs.statSync(archivePath).size;
  if (!length) throw fail('DSH 运行时归档为空');
  const sha = hashFileSync(archivePath);
  const fdOut = fs.openSync(outputPath, 'r+');
  try {
    let pos = fs.fstatSync(fdOut).size;
    const buf = Buffer.allocUnsafe(1024 * 1024);
    const fdIn = fs.openSync(archivePath, 'r');
    try {
      let read = 0;
      while (read < length) {
        const n = fs.readSync(fdIn, buf, 0, Math.min(buf.length, length - read), read);
        if (!n) throw fail('读取 DSH 运行时归档时提前结束');
        fs.writeSync(fdOut, buf, 0, n, pos);
        pos += n; read += n;
      }
    } finally { fs.closeSync(fdIn); }
    const footer = Buffer.alloc(BUNDLE_FOOTER_SIZE);
    BUNDLE_MAGIC.copy(footer, 0);
    Buffer.from(sha, 'hex').copy(footer, 8);
    footer.writeBigUInt64LE(BigInt(length), 40);
    fs.writeSync(fdOut, footer, 0, footer.length, pos);
  } finally { fs.closeSync(fdOut); }
  return { length, sha256: sha, outputPath: path.resolve(outputPath) };
}

export function inspectBundledRuntime(opts = {}) {
  const source = locateRuntimeArchive(opts);
  if (!source) return null;
  return { kind: source.kind, file: source.file, offset: source.offset, length: source.length, sha256: source.sha256 || hashFileSync(source.file, source.offset, source.length) };
}
