#!/usr/bin/env node
// Build the small, Ed25519-signed update manifest uploaded with a GitHub release.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {signedManifest, publicKeys} from '../server/src/release-signing.mjs';
import {verifyFeed, parseVersion} from '../shared/update-common.mjs';

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const root = path.resolve(import.meta.dir, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = arg('version', pkg.version);
if (!parseVersion(version)) throw new Error('Invalid --version');
const releaseDir = path.resolve(root, arg('release-dir', 'release'));
const tag = arg('tag', 'v' + version);
const owner = arg('repo', 'lo6064200/lanlink');
const base = arg('base-url', `https://github.com/${owner}/releases/download/${tag}`);
const out = path.resolve(root, arg('out', 'release/update-manifest.json'));
const keyPath = path.resolve(root, arg('key', process.env.LANLINK_UPDATE_SIGNING_KEY || ''));
const notesPath = arg('notes', '') ? path.resolve(root, arg('notes', '')) : null;
if (!fs.existsSync(keyPath)) throw new Error('Missing --key / LANLINK_UPDATE_SIGNING_KEY for the release signing key');
const key = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
if (!key.keyId || !key.privateKey || !key.publicKey) throw new Error('Invalid signing key JSON');
const rawPub = Buffer.from(key.publicKey, 'base64');
if (rawPub.length !== 44 || !key.keyId.startsWith('lanlink-')) throw new Error('Expected an Ed25519 keyId and SPKI DER public key');
const notes = notesPath && fs.existsSync(notesPath)
  ? fs.readFileSync(notesPath, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  : [`LANLink ${version} 已发布。`];
if (notes.length > 60) throw new Error('Too many release note lines (max 60)');
// The five single-file servers get automatic updates where a helper is supported;
// only the Windows portable client is a single replaceable executable.
const files = [
  ['win32', 'x64', 'server', 'LANLink-Server.exe', 'raw'],
  ['linux', 'x64', 'server', 'LANLink-Server-Linux-x64', 'raw'],
  ['linux', 'arm64', 'server', 'LANLink-Server-Linux-arm64', 'raw'],
  ['darwin', 'x64', 'server', 'LANLink-Server-macOS-x64', 'raw'],
  ['darwin', 'arm64', 'server', 'LANLink-Server-macOS-arm64', 'raw'],
  ['win32', 'x64', 'portable', 'LANLink-Client.exe', 'raw'],
  ['darwin', 'x64', 'download', `LANLink-macOS-${version}-x64.zip`, 'zip'],
  ['darwin', 'arm64', 'download', `LANLink-macOS-${version}-arm64.zip`, 'zip'],
];
const packages = [];
for (const [platform, arch, releaseType, name, format] of files) {
  const full = path.join(releaseDir, name);
  if (!fs.existsSync(full)) throw new Error('Missing release artifact: ' + name);
  const blob = fs.readFileSync(full);
  packages.push({ platform, arch, releaseType, version, format, url: `${base}/${encodeURIComponent(name)}`, size: blob.length, sha256: crypto.createHash('sha256').update(blob).digest('hex') });
}
const raw = { version, keyId: key.keyId, notes, releaseUrl: `https://github.com/${owner}/releases/tag/${tag}`, builtAt: new Date().toISOString(), packages };
const text = JSON.stringify(signedManifest(raw, key), null, 2) + '\n';
const verified = verifyFeed(text, publicKeys(key), '0.0.0', '0.0.0');
if (!verified) throw new Error('Built manifest failed its own independent verification');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, text);
console.log(JSON.stringify({ out: path.relative(root, out), version, keyId: key.keyId, packages: verified.packageMap, bytes: Buffer.byteLength(text), sha256: crypto.createHash('sha256').update(text).digest('hex') }, null, 2));
