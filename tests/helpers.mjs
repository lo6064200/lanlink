import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function makeTempDir(prefix = "lanlink-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
export function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

export function apiClient(baseUrl) {
  async function request(pathname, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (opts.token) headers.Authorization = "Bearer " + opts.token;
    let body = opts.body;
    if (opts.json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(opts.json); }
    const res = await fetch(baseUrl + pathname, { method: opts.method || "GET", headers, body });
    const type = res.headers.get("content-type") || "";
    let data;
    if (type.includes("application/json")) data = await res.json();
    else if (opts.raw) data = await res.arrayBuffer();
    else data = await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  return { request };
}

export function connectWs(baseUrl, token) {
  return new Promise((resolve, reject) => {
    const wsUrl = baseUrl.replace(/^http/, "ws") + "/ws?token=" + encodeURIComponent(token);
    const ws = new WebSocket(wsUrl);
    const inbox = [];
    const waiters = [];
    let opened = false;
    ws.addEventListener("message", (ev) => {
      let msg; try { msg = JSON.parse(String(ev.data)); } catch { return; }
      const idx = waiters.findIndex((w) => w.pred(msg));
      if (idx >= 0) { const w = waiters.splice(idx, 1)[0]; clearTimeout(w.timer); w.resolve(msg); }
      else inbox.push(msg);
    });
    const client = {
      ws,
      next(pred, timeout = 3000) {
        const fn = typeof pred === "string" ? (m) => m.type === pred : pred;
        const i = inbox.findIndex(fn);
        if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
        return new Promise((res, rej) => {
          const w = { pred: fn, resolve: res };
          w.timer = setTimeout(() => { const j = waiters.indexOf(w); if (j >= 0) waiters.splice(j, 1); rej(new Error("Timed out waiting for websocket message")); }, timeout);
          waiters.push(w);
        });
      },
      send(obj) { ws.send(JSON.stringify(obj)); },
      close() { return new Promise((res) => { if (ws.readyState === WebSocket.CLOSED) return res(); ws.addEventListener("close", () => res(), { once: true }); try { ws.close(); } catch { res(); } }); },
    };
    ws.addEventListener("open", () => { opened = true; resolve(client); });
    ws.addEventListener("error", () => { if (!opened) reject(new Error("WebSocket connection failed")); });
    setTimeout(() => { if (!opened) reject(new Error("WebSocket connect timeout")); }, 4000);
  });
}

export async function login(client, username, password, device = "test") {
  const r = await client.request("/api/auth/login", { method: "POST", json: { username, password, deviceName: device } });
  if (r.status !== 200) throw new Error("login failed for " + username + ": " + JSON.stringify(r.data));
  return r.data;
}
