// Cross-platform target descriptions shared by build scripts and runtime helpers.
import path from 'node:path';

export const TARGETS = Object.freeze([
  { id: 'win32-x64', platform: 'win32', arch: 'x64', goos: 'windows', goarch: 'amd64', osLabel: 'Windows' },
  { id: 'linux-x64', platform: 'linux', arch: 'x64', goos: 'linux', goarch: 'amd64', osLabel: 'Linux' },
  { id: 'linux-arm64', platform: 'linux', arch: 'arm64', goos: 'linux', goarch: 'arm64', osLabel: 'Linux' },
  { id: 'darwin-x64', platform: 'darwin', arch: 'x64', goos: 'darwin', goarch: 'amd64', osLabel: 'macOS' },
  { id: 'darwin-arm64', platform: 'darwin', arch: 'arm64', goos: 'darwin', goarch: 'arm64', osLabel: 'macOS' },
]);
const PLATFORM_ALIASES = { win32: 'win32', windows: 'win32', win: 'win32', linux: 'linux', darwin: 'darwin', mac: 'darwin', macos: 'darwin', osx: 'darwin' };
const ARCH_ALIASES = { x64: 'x64', amd64: 'x64', x86_64: 'x64', arm64: 'arm64', aarch64: 'arm64' };

export function normalizePlatform(value) { return PLATFORM_ALIASES[String(value || '').toLowerCase()] || null; }
export function normalizeArch(value) { return ARCH_ALIASES[String(value || '').toLowerCase()] || null; }
export function findTarget(value, arch) {
  if (value && typeof value === 'object') return value;
  if (!arch && typeof value === 'string' && value.includes('-')) {
    const hit = TARGETS.find((t) => t.id === value.toLowerCase()); if (hit) return hit;
    const cut = value.lastIndexOf('-'); arch = value.slice(cut + 1); value = value.slice(0, cut);
  }
  const platform = normalizePlatform(value || process.platform); const a = normalizeArch(arch || process.arch);
  const hit = TARGETS.find((t) => t.platform === platform && t.arch === a);
  if (!hit) throw new Error('不支持的构建目标: ' + [value, arch].filter(Boolean).join('/') + '；可用: ' + TARGETS.map((t) => t.id).join(', '));
  return hit;
}
/** Parses --target=linux-x64; a bare target id is accepted as the first positional argument too. */
export function targetFromArgv(argv, fallback = 'win32-x64') {
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (a.startsWith('--target=')) return findTarget(a.slice(9));
    if (a === '--target') return findTarget(argv[++i]);
  }
  return findTarget(fallback);
}
export function nodeExecutableName(platform = process.platform) { return platform === 'win32' ? 'node.exe' : 'node'; }
export function frpBinaryName(platform = process.platform) { return platform === 'win32' ? 'frpc.exe' : 'frpc'; }
export function frpcGzipAsset(platform, arch) {
  const t = findTarget(platform, arch);
  return t.platform === 'win32' ? 'frpc.exe.gz' : 'frpc-v0.72.1-' + t.goos + '-' + t.goarch + '.gz';
}
export function serverArtifactName(platform, arch) {
  const t = findTarget(platform, arch);
  return t.platform === 'win32' ? 'LANLink-Server.exe' : 'LANLink-Server-' + (t.platform === 'darwin' ? 'macOS' : 'Linux') + '-' + t.arch;
}
export function clientArtifactName(platform, arch) {
  const t = findTarget(platform, arch);
  if (t.platform === 'win32') return 'LANLink-Client.exe';
  return 'LANLink-Client-' + (t.platform === 'darwin' ? 'macOS' : 'Linux') + '-' + t.arch + '.tar.gz';
}
export function runtimeArchivePath(root, target) {
  return target.platform === 'win32' ? path.join(root, 'runtime', 'dsh-runtime.tar.gz') : path.join(root, 'runtime', 'v17', target.id, 'dsh-runtime.tar.gz');
}
export function runtimeManifestPath(root, target) {
  return target.platform === 'win32' ? path.join(root, 'runtime', 'dsh-runtime.json') : path.join(root, 'runtime', 'v17', target.id, 'dsh-runtime.json');
}
