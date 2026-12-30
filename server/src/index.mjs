#!/usr/bin/env bun
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { createLanLinkServer, VERSION } from "./app.mjs";
import { loadEmbeddedKeys } from "./update-entry.mjs";
import { materializeEmbeddedHelper } from "./update-helper-materialize.mjs";
import crypto from "node:crypto";

function parseArgs(argv) {
  const out = { port: Number(process.env.LANLINK_PORT) || 3210, host: process.env.LANLINK_HOST || "0.0.0.0", dataDir: process.env.LANLINK_DATA_DIR || "", webDir: process.env.LANLINK_WEB_DIR || "", open: true, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port" || a === "-p") out.port = Number(argv[++i]);
    else if (a === "--host") out.host = argv[++i];
    else if (a === "--data-dir") out.dataDir = argv[++i];
    else if (a === "--web-dir") out.webDir = argv[++i];
    else if (a === "--no-open") out.open = false;
    else if (a === "--quiet") out.quiet = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--version" || a === "-v") out.version = true;
  }
  return out;
}

function isCompiled() {
  return !/^bun(\.exe)?$/i.test(path.basename(process.execPath));
}
function lanAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const item of nets[name] || []) {
      if (item.family === "IPv4" && !item.internal) out.push({ name, address: item.address });
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.version) { console.log("LANLink Server " + VERSION); process.exit(0); }
if (args.help) {
  console.log("LANLink Server " + VERSION);
  const command = isCompiled() ? path.basename(process.execPath) : "bun server/src/index.mjs";
  console.log("用法: " + command + " [--port 3210] [--host 0.0.0.0] [--data-dir 目录] [--no-open]");
  console.log("首次启动默认管理员: admin / admin123（可用环境变量 LANLINK_ADMIN_PASSWORD 覆盖）");
  process.exit(0);
}
if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) { console.error("无效端口: " + args.port); process.exit(1); }

const dataDir = args.dataDir || (isCompiled() ? path.join(path.dirname(process.execPath), "lanlink-data") : path.join(process.cwd(), "lanlink-data"));
const webDir = args.webDir ? path.resolve(args.webDir) : "";
let app;
try {
  const updateOriginal = process.env.LANLINK_UPDATE_ORIGINAL || process.execPath;
  const updateKeys = await loadEmbeddedKeys(process.env.LANLINK_UPDATE_PUBLIC_KEY || "");
  if (isCompiled()) { try {
    const { DEFAULT_UPDATE_HELPERS } = await import("./embedded-update-helpers.mjs").catch(() => ({}));
    let helperDir = path.dirname(updateOriginal); try { helperDir = path.dirname(fs.realpathSync.native(updateOriginal)); } catch {}
    materializeEmbeddedHelper({ map: DEFAULT_UPDATE_HELPERS, kind: "server", platform: process.platform, arch: process.arch, dir: helperDir });
  } catch {} }
  app = await createLanLinkServer({ port: args.port, hostname: args.host, dataDir, webDir, quiet: args.quiet,
    updateKeys, updateStandalone: isCompiled(), updateAutoCheck: !!updateKeys,
    updateOriginalPath: updateOriginal });
} catch (err) {
  console.error("");
  console.error("[LANLink] 服务启动失败: " + (err && err.message ? err.message : String(err)));
  if (String(err && err.code).includes("EADDRINUSE") || String(err && err.message).includes("already in use")) console.error("端口 " + args.port + " 已被占用，请关闭占用程序，或用 --port 3211 指定其他端口。");
  process.exit(1);
}
const port = app.port;
const localUrl = "http://127.0.0.1:" + port;
const nets = lanAddresses();
if (!args.quiet) {
  console.log("");
  console.log("  ┌──────────────────────────────────────────────────────────────┐");
  console.log("  │  邻语 LANLink · 局域网即时通讯服务端                         │");
  console.log("  └──────────────────────────────────────────────────────────────┘");
  console.log("  本机管理后台 : " + localUrl);
  if (nets.length) for (const n of nets) console.log("  局域网访问   : http://" + n.address + ":" + port + "   (" + n.name + ")");
  else console.log("  局域网访问   : 未检测到局域网 IPv4 地址（仅本机可访问）");
  console.log("  数据目录     : " + app.dataDir);
  console.log("  客户端里填写 : " + (nets[0] ? "http://" + nets[0].address + ":" + port : localUrl));
  if (app.bootstrap) console.log("  初始管理员   : admin / " + app.bootstrap.password + "  （首次登录后请修改密码）");
  const firewallHint = process.platform === "win32" ? "Windows 防火墙" : process.platform === "darwin" ? "macOS 防火墙或路由器" : "Linux 防火墙（如 ufw/firewalld）或路由器";
  console.log("  提示         : 其他电脑若无法访问，请在 " + firewallHint + " 放行 TCP " + port + " 端口。");
  console.log("  停止服务     : 在此窗口按 Ctrl+C");
  console.log("");
}
if (args.open && !args.quiet && !process.env.LANLINK_NO_OPEN) {
  try {
    const cmd = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
    const cmdArgs = process.platform === "win32" ? ["/c", "start", "", localUrl] : [localUrl];
    Bun.spawn({ cmd: [cmd, ...cmdArgs], stdout: "ignore", stderr: "ignore", stdin: "ignore" }).unref?.();
  } catch {}
}

// The native helper reads this file after replacing and starting this executable.
async function reportUpdateReady() {
  const readyFile = process.env.LANLINK_UPDATE_READY_FILE, jobId = process.env.LANLINK_UPDATE_JOB_ID;
  if (!readyFile || !jobId) return;
  try {
    const hash = crypto.createHash("sha256"), fd = fs.openSync(process.env.LANLINK_UPDATE_ORIGINAL || process.execPath, "r"), chunk = Buffer.allocUnsafe(1024 * 1024);
    try { let n; while ((n = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) hash.update(chunk.subarray(0, n)); } finally { fs.closeSync(fd); }
    const tmp = readyFile + ".tmp-" + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ jobId, sha256: hash.digest("hex"), version: VERSION }), { mode: 0o600 });
    fs.renameSync(tmp, readyFile);
  } catch (err) { console.error("[LANLink update] 无法写入就绪确认: " + (err?.message || err)); }
}
await reportUpdateReady();
