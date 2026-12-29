import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { makeTempDir, rmDir, apiClient, login } from "./helpers.mjs";
import { createLanLinkServer, VERSION } from "../server/src/app.mjs";

const ROOT = path.resolve(import.meta.dir, "..");
const frpsPath = path.join(ROOT, ".cache", "frp", "frps.exe");
const frpcPath = path.join(ROOT, ".cache", "frp", "frpc.exe");
const hasFrps = fs.existsSync(frpsPath) && fs.existsSync(frpcPath);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let app, api, base, dataDir, adminToken, memberToken;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}
async function uniqueFreePorts(count) {
  const out = [];
  while (out.length < count) { const p = await freePort(); if (!out.includes(p)) out.push(p); }
  return out;
}
function portOpen(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    let done = false;
    const finish = (ok) => { if (done) return; done = true; try { sock.destroy(); } catch {} resolve(ok); };
    sock.setTimeout(350, () => finish(false));
    sock.once("connect", () => finish(true));
    sock.once("error", () => finish(false));
  });
}
async function waitFor(fn, timeout = 5000, label = "condition") {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (err) { last = err; }
    await delay(60);
  }
  throw new Error("Timed out waiting for " + label + (last ? ": " + last.message : ""));
}
async function waitHealth(url, timeout = 6000) {
  return waitFor(async () => {
    const res = await fetch(url + "/api/health");
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.ok ? data : null;
  }, timeout, "FRP tunnel health at " + url);
}

beforeAll(async () => {
  if (hasFrps) process.env.LANLINK_FRPC_PATH = frpcPath;
  dataDir = makeTempDir("lanlink-frp-");
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false });
  base = "http://127.0.0.1:" + app.port;
  api = apiClient(base);
  const admin = await login(api, "admin", "Admin#123", "frp-admin-test");
  adminToken = admin.token;
  let r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "frpmember", password: "frpmember123", nickname: "FRP 成员" } });
  expect(r.status).toBe(200);
  const member = await login(api, "frpmember", "frpmember123", "frp-member-test");
  memberToken = member.token;
});

afterAll(async () => {
  try { await app?.stop(); } catch {}
  if (hasFrps) delete process.env.LANLINK_FRPC_PATH;
  if (dataDir) rmDir(dataDir);
});

describe("FRP public IPv4 access", () => {
  test("admin API validates config and never returns the FRP token", async () => {
    let r = await api.request("/api/admin/frp");
    expect(r.status).toBe(401);
    r = await api.request("/api/admin/frp", { token: memberToken });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/frp", { token: adminToken });
    expect(r.status).toBe(200);
    expect(r.data.config.enabled).toBe(false);
    expect(r.data.status.state).toBe("stopped");
    if (hasFrps) expect(r.data.binary.available).toBe(true);
    expect(r.data.binary.version).toBe("0.72.1");

    const badInputs = [
      { serverAddr: "https://frp.example.com" },
      { serverAddr: "frp.example.com", serverPort: 7000, proxyType: "tcp", remotePort: 70000 },
      { serverAddr: "frp.example.com", proxyName: "bad name" },
      { serverAddr: "frp.example.com", publicUrl: "https://user:pass@chat.example.com" },
      { serverAddr: "frp.example.com", proxyType: "http" },
    ];
    for (const bad of badInputs) {
      r = await api.request("/api/admin/frp", { method: "PUT", token: adminToken, json: bad });
      expect(r.status).toBe(400);
      expect(r.data.error.code).toBe("BAD_FRP_CONFIG");
    }
    r = await api.request("/api/admin/frp", { token: adminToken });
    expect(r.data.config.serverAddr).toBe("");
    expect(r.data.config.enabled).toBe(false);

    const token = "frp-secret-token-should-not-leak";
    r = await api.request("/api/admin/frp", { method: "PUT", token: adminToken, json: {
      serverAddr: "frp.example.com", serverPort: 7000, proxyName: "lanlink-test", proxyType: "tcp",
      remotePort: 15000, authToken: token, publicUrl: "https://chat.example.com/",
    } });
    expect(r.status).toBe(200);
    expect(r.data.config.serverAddr).toBe("frp.example.com");
    expect(r.data.config.hasToken).toBe(true);
    expect(r.data.config.publicUrl).toBe("https://chat.example.com");
    expect(r.data.publicUrl).toBe("https://chat.example.com");
    expect(JSON.stringify(r.data)).not.toContain(token);
    expect(r.data.status.state).toBe("stopped");

    r = await api.request("/api/admin/frp", { method: "PUT", token: adminToken, json: { proxyName: "lanlink-renamed" } });
    expect(r.status).toBe(200);
    expect(r.data.config.hasToken).toBe(true);
    expect(JSON.stringify(r.data)).not.toContain(token);
    r = await api.request("/api/admin/frp", { method: "PUT", token: adminToken, json: { clearToken: true, publicUrl: "" } });
    expect(r.status).toBe(200);
    expect(r.data.config.hasToken).toBe(false);
    expect(r.data.publicUrl).toBe("http://frp.example.com:15000");
  });

  test.skipIf(!fs.existsSync(path.join(ROOT, "server", "src", "embedded-frp.mjs")))("embedded frpc is extracted from the server module when no external binary exists", async () => {
    const saved = process.env.LANLINK_FRPC_PATH;
    delete process.env.LANLINK_FRPC_PATH;
    const embeddedDir = makeTempDir("lanlink-frp-embedded-");
    let embeddedApp;
    try {
      embeddedApp = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir: embeddedDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false });
      const embeddedApi = apiClient("http://127.0.0.1:" + embeddedApp.port);
      const admin = await login(embeddedApi, "admin", "Admin#123", "frp-embedded-test");
      const r = await embeddedApi.request("/api/admin/frp", { token: admin.token });
      expect(r.status).toBe(200);
      expect(r.data.binary.available).toBe(true);
      expect(r.data.binary.source).toBe("embedded");
      expect(r.data.binary.version).toBe("0.72.1");
      const extracted = path.join(embeddedDir, "frp", "bin", "frpc.exe");
      expect(fs.existsSync(extracted)).toBe(true);
      expect(fs.statSync(extracted).size).toBe(17434624);
      expect(fs.readFileSync(extracted).subarray(0, 2).toString()).toBe("MZ");
    } finally {
      try { await embeddedApp?.stop(); } catch {}
      rmDir(embeddedDir);
      if (saved !== undefined) process.env.LANLINK_FRPC_PATH = saved;
    }
  });

  test.skipIf(!hasFrps)("real frps + bundled-protocol frpc exposes the server over a public TCP port", async () => {
    const [frpsPort, remotePort, remotePort2] = await uniqueFreePorts(3);
    const frpsDir = makeTempDir("lanlink-frps-");
    const token = "frp-e2e-token-2026";
    const cfgPath = path.join(frpsDir, "frps.toml");
    fs.writeFileSync(cfgPath, ["bindPort = " + frpsPort, "[auth]", "method = \"token\"", "token = \"" + token + "\"", ""].join("\n"));
    let frpsLog = "";
    const frps = spawn(frpsPath, ["-c", cfgPath], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    frps.stdout.on("data", (d) => { frpsLog += String(d); });
    frps.stderr.on("data", (d) => { frpsLog += String(d); });
    try {
      const up = await waitFor(() => portOpen(frpsPort), 6000, "frps listening");
      expect(up).toBe(true);

      let r = await api.request("/api/admin/frp", { method: "PUT", token: adminToken, json: {
        serverAddr: "127.0.0.1", serverPort: frpsPort, proxyName: "lanlink-v15-e2e", proxyType: "tcp",
        remotePort, authToken: token, publicUrl: "", enabled: false,
      } });
      if (r.status !== 200) throw new Error("FRP PUT failed: " + JSON.stringify(r.data));
      r = await api.request("/api/admin/frp/start", { method: "POST", token: adminToken });
      if (r.status !== 200) throw new Error("FRP start failed: " + JSON.stringify(r.data));
      if (r.data.status.state !== "running") throw new Error("frpc did not start: " + JSON.stringify(r.data.status) + " frps=" + frpsLog);
      expect(r.data.config.enabled).toBe(true);
      expect(r.data.publicUrl).toBe("http://127.0.0.1:" + remotePort);

      const health = await waitHealth("http://127.0.0.1:" + remotePort);
      expect(health.ok).toBe(true);
      expect(health.version).toBe(VERSION);
      expect(app.version).toBe(VERSION);
      let pub = await api.request("/api/public/config");
      expect(pub.data.frp.enabled).toBe(true);
      expect(pub.data.frp.running).toBe(true);
      expect(pub.data.frp.publicUrl).toBe("http://127.0.0.1:" + remotePort);

      // Changing a running tunnel restarts frpc and applies the new remote port.
      r = await api.request("/api/admin/frp", { method: "PUT", token: adminToken, json: { remotePort: remotePort2 } });
      if (r.status !== 200) throw new Error("FRP update failed: " + JSON.stringify(r.data));
      if (r.data.status.state !== "running") throw new Error("frpc did not restart: " + JSON.stringify(r.data.status));
      expect(r.data.config.remotePort).toBe(remotePort2);
      const health2 = await waitHealth("http://127.0.0.1:" + remotePort2);
      expect(health2.version).toBe(VERSION);
      await waitFor(async () => { try { await fetch("http://127.0.0.1:" + remotePort + "/api/health"); return false; } catch { return true; } }, 4000, "old FRP port closed");

      r = await api.request("/api/admin/frp/stop", { method: "POST", token: adminToken });
      expect(r.status).toBe(200);
      expect(r.data.config.enabled).toBe(false);
      expect(r.data.status.state).toBe("stopped");
      pub = await api.request("/api/public/config");
      expect(pub.data.frp.running).toBe(false);
      expect(pub.data.frp.enabled).toBe(false);
      await waitFor(async () => { try { await fetch("http://127.0.0.1:" + remotePort2 + "/api/health"); return false; } catch { return true; } }, 4000, "FRP port closed after stop");
    } finally {
      if (frps.exitCode === null) {
        await new Promise((resolve) => { let done = false; const finish = () => { if (done) return; done = true; resolve(); }; frps.once("exit", finish); try { frps.kill(); } catch { finish(); } setTimeout(finish, 1500); });
      }
      rmDir(frpsDir);
    }
  }, 30000);
});
