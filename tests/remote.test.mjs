import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { makeTempDir, rmDir, apiClient, login } from "./helpers.mjs";
import { createLanLinkServer } from "../server/src/app.mjs";

let app, api, base, dataDir, adminToken;
let alice, bob, charlie;
let tokens = {};
let ids = {};
let alicePc, alicePhone, bobPc, charlieWeb;
let lastWelcome;

function connectRemote(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, "ws") + "/ws/remote?token=" + encodeURIComponent(token));
    const inbox = [];
    const waiters = [];
    const binaryInbox = [];
    const binaryWaiters = [];
    let opened = false;
    let closed = false;
    function deliverString(data) {
      let msg; try { msg = JSON.parse(String(data)); } catch { return; }
      const idx = waiters.findIndex((w) => w.pred(msg));
      if (idx >= 0) { const w = waiters.splice(idx, 1)[0]; clearTimeout(w.timer); w.resolve(msg); }
      else inbox.push(msg);
    }
    function deliverBinary(bytes) {
      const i = binaryWaiters.findIndex((w) => w.pred(bytes));
      if (i >= 0) { const w = binaryWaiters.splice(i, 1)[0]; clearTimeout(w.timer); w.resolve(bytes); }
      else binaryInbox.push(bytes);
    }
    ws.addEventListener("message", async (ev) => {
      if (typeof ev.data === "string") { deliverString(ev.data); return; }
      try {
        let bytes;
        if (ev.data instanceof ArrayBuffer) bytes = new Uint8Array(ev.data);
        else if (ArrayBuffer.isView(ev.data)) bytes = new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength);
        else if (ev.data && typeof ev.data.arrayBuffer === "function") bytes = new Uint8Array(await ev.data.arrayBuffer());
        if (bytes) deliverBinary(bytes);
      } catch {}
    });
    const client = {
      ws, deviceId: null,
      next(pred, timeout = 3000) {
        const fn = typeof pred === "string" ? (m) => m.type === pred : pred;
        const i = inbox.findIndex(fn);
        if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
        return new Promise((res, rej) => {
          const w = { pred: fn, resolve: res };
          w.timer = setTimeout(() => { const j = waiters.indexOf(w); if (j >= 0) waiters.splice(j, 1); rej(new Error("Timed out waiting for remote websocket message")); }, timeout);
          waiters.push(w);
        });
      },
      nextBinary(sessionId, timeout = 2000) {
        const pred = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false) === sessionId;
        const i = binaryInbox.findIndex(pred);
        if (i >= 0) return Promise.resolve(binaryInbox.splice(i, 1)[0]);
        return new Promise((res, rej) => {
          const w = { pred, resolve: res };
          w.timer = setTimeout(() => { const j = binaryWaiters.indexOf(w); if (j >= 0) binaryWaiters.splice(j, 1); rej(new Error("Timed out waiting for binary frame")); }, timeout);
          binaryWaiters.push(w);
        });
      },
      drainBinary() { binaryInbox.length = 0; },
      send(obj) { ws.send(JSON.stringify(obj)); },
      sendBytes(bytes) { ws.send(bytes); },
      close() { return new Promise((res) => { if (closed || ws.readyState === WebSocket.CLOSED) return res(); ws.addEventListener("close", () => res(), { once: true }); try { ws.close(); } catch { res(); } }); },
    };
    ws.addEventListener("close", () => { closed = true; });
    ws.addEventListener("open", () => { opened = true; resolve(client); });
    ws.addEventListener("error", () => { if (!opened) reject(new Error("remote websocket connection failed")); });
    setTimeout(() => { if (!opened) reject(new Error("remote websocket connect timeout")); }, 4000);
  });
}

async function hello(client, deviceId, name, capable = true, platform = "win32", appVersion = "1.4.0") {
  client.deviceId = deviceId;
  client.send({ type: "remote:hello", deviceId, name, platform, appVersion, capable });
  return await client.next("remote:welcome");
}

function makeFrame(sessionId, seq, width = 640, height = 360) {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
  const out = new Uint8Array(12 + jpeg.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, sessionId, false); dv.setUint32(4, seq, false);
  dv.setUint16(8, width, false); dv.setUint16(10, height, false);
  out.set(jpeg, 12);
  return out;
}

async function requestSession(requester, host, mode, grantedMode) {
  requester.send({ type: "remote:request", targetDeviceId: host.deviceId, mode, note: "请协助处理演示文稿" });
  const created = await requester.next((m) => m.type === "remote:request:created" && m.request.targetDeviceId === host.deviceId && m.request.status === "pending");
  const incoming = await host.next((m) => m.type === "remote:request:new" && m.request.id === created.request.id);
  expect(incoming.request.requestedMode).toBe(mode);
  host.send({ type: "remote:respond", id: created.request.id, accept: true, grantedMode: grantedMode || mode });
  const [a, b] = await Promise.all([
    requester.next((m) => m.type === "remote:session:started" && m.session.id === created.request.id),
    host.next((m) => m.type === "remote:session:started" && m.session.id === created.request.id),
  ]);
  expect(a.session.status).toBe("active"); expect(b.session.id).toBe(a.session.id);
  return a.session;
}

beforeAll(async () => {
  dataDir = makeTempDir("lanlink-remote-");
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false });
  base = "http://127.0.0.1:" + app.port;
  api = apiClient(base);
  adminToken = (await login(api, "admin", "Admin#123", "admin-remote-test")).token;
  let r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "alice", password: "alice123", nickname: "小艾" } });
  expect(r.status).toBe(200); alice = r.data.user;
  r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "bob", password: "bob12345", nickname: "小博" } });
  expect(r.status).toBe(200); bob = r.data.user;
  r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "charlie", password: "charlie123", nickname: "小陈" } });
  expect(r.status).toBe(200); charlie = r.data.user;
  tokens.alicePc = (await login(api, "alice", "alice123", "Alice PC")).token;
  tokens.alicePhone = (await login(api, "alice", "alice123", "Alice Phone")).token;
  tokens.bobPc = (await login(api, "bob", "bob12345", "Bob PC")).token;
  tokens.charlieWeb = (await login(api, "charlie", "charlie123", "Chrome")).token;
  ids.alicePc = "u" + alice.id + "_alicepc001";
  ids.alicePhone = "u" + alice.id + "_aliceph001";
  ids.bobPc = "u" + bob.id + "_bobpc0001";
  ids.charlieWeb = "u" + charlie.id + "_charliew01";
  alicePc = await connectRemote(tokens.alicePc); await hello(alicePc, ids.alicePc, "Alice PC");
  alicePhone = await connectRemote(tokens.alicePhone); await hello(alicePhone, ids.alicePhone, "Alice Phone");
  bobPc = await connectRemote(tokens.bobPc); await hello(bobPc, ids.bobPc, "Bob PC");
  charlieWeb = await connectRemote(tokens.charlieWeb);
  lastWelcome = await hello(charlieWeb, ids.charlieWeb, "Chrome 浏览器", false, "web", "1.4.0");
});

afterAll(async () => {
  for (const c of [alicePc, alicePhone, bobPc, charlieWeb]) { try { await c?.close(); } catch {} }
  try { await app?.stop(); } catch {}
  if (dataDir) rmDir(dataDir);
});

describe("LANLink remote desktop relay", () => {
  test("remote endpoints require a logged-in session; history is empty at start", async () => {
    expect((await api.request("/api/remote/sessions")).status).toBe(401);
    let r = await api.request("/ws/remote");
    expect(r.status).toBe(401);
    r = await api.request("/ws/remote?token=" + encodeURIComponent(tokens.alicePc));
    expect(r.status).toBe(400);
    r = await api.request("/api/remote/sessions", { token: tokens.alicePc });
    expect(r.status).toBe(200);
    expect(r.data.sessions).toEqual([]);
  });

  test("logged-in devices register, report capability, and reject a device id belonging to another user", async () => {
    const devices = lastWelcome.devices;
    const byId = new Map(devices.map((d) => [d.deviceId, d]));
    expect(byId.size).toBe(4);
    expect(byId.get(ids.alicePc).online).toBe(true);
    expect(byId.get(ids.alicePc).capable).toBe(true);
    expect(byId.get(ids.alicePhone).userId).toBe(alice.id);
    expect(byId.get(ids.bobPc).nickname).toBe("小博");
    expect(byId.get(ids.charlieWeb).capable).toBe(false);
    expect(byId.get(ids.charlieWeb).self).toBe(true);
    expect(lastWelcome.device.deviceId).toBe(ids.charlieWeb);
    expect(lastWelcome.device.self).toBe(true);

    const intruder = await connectRemote(tokens.alicePc);
    intruder.send({ type: "remote:hello", deviceId: ids.bobPc, name: "Spoof", capable: true });
    const err = await intruder.next("remote:error");
    expect(err.code).toBe("REMOTE_BAD_DEVICE");
    await intruder.close();

    const notReady = await connectRemote(tokens.alicePc);
    notReady.send({ type: "remote:request", targetDeviceId: ids.bobPc, mode: "assist" });
    const err2 = await notReady.next("remote:error");
    expect(err2.code).toBe("REMOTE_NOT_READY");
    await notReady.close();
  });

  test("any logged-in client can request to view; targets still need capability, and hosts can turn requests off", async () => {
    alicePc.send({ type: "remote:request", targetDeviceId: ids.alicePc, mode: "assist" });
    let err = await alicePc.next((m) => m.type === "remote:error" && m.code === "REMOTE_SELF");
    expect(err.action).toBe("request");

    charlieWeb.send({ type: "remote:request", targetDeviceId: ids.bobPc, mode: "assist" });
    const webRequest = await charlieWeb.next((m) => m.type === "remote:request:created" && m.request.targetDeviceId === ids.bobPc);
    expect(webRequest.request.requestedMode).toBe("assist");
    await bobPc.next((m) => m.type === "remote:request:new" && m.request.id === webRequest.request.id);
    bobPc.send({ type: "remote:respond", id: webRequest.request.id, accept: false });
    await charlieWeb.next((m) => m.type === "remote:request:update" && m.request.id === webRequest.request.id && m.request.status === "rejected");
    await bobPc.next((m) => m.type === "remote:request:update" && m.request.id === webRequest.request.id && m.request.status === "rejected");

    alicePc.send({ type: "remote:request", targetDeviceId: ids.charlieWeb, mode: "assist" });
    err = await alicePc.next((m) => m.type === "remote:error" && m.code === "REMOTE_UNSUPPORTED");

    const mobile = await connectRemote(tokens.charlieWeb);
    await hello(mobile, "u" + charlie.id + "_mobile0001", "小陈的手机", false, "android", "1.8.0");
    mobile.send({ type: "remote:request", targetDeviceId: ids.bobPc, mode: "control" });
    err = await mobile.next((m) => m.type === "remote:error" && m.code === "REMOTE_VIEW_ONLY");
    expect(err.action).toBe("request");
    mobile.send({ type: "remote:request", targetDeviceId: ids.bobPc, mode: "assist" });
    const mobileRequest = await mobile.next((m) => m.type === "remote:request:created" && m.request.targetDeviceId === ids.bobPc);
    await bobPc.next((m) => m.type === "remote:request:new" && m.request.id === mobileRequest.request.id);
    bobPc.send({ type: "remote:respond", id: mobileRequest.request.id, accept: false });
    await mobile.next((m) => m.type === "remote:request:update" && m.request.id === mobileRequest.request.id && m.request.status === "rejected");
    await bobPc.next((m) => m.type === "remote:request:update" && m.request.id === mobileRequest.request.id && m.request.status === "rejected");

    // A mobile viewer may ask for control, but consent always downgrades to view-only and its input is refused.
    const mobileView = await requestSession(mobile, bobPc, "assist", "control");
    expect(mobileView.grantedMode).toBe("assist");
    mobile.send({ type: "remote:input", id: mobileView.id, event: { kind: "text", text: "mobile must not control" } });
    err = await mobile.next((m) => m.type === "remote:error" && m.code === "REMOTE_VIEW_ONLY");
    expect(err.action).toBe("input");
    mobile.send({ type: "remote:end", id: mobileView.id });
    await Promise.all([
      mobile.next((m) => m.type === "remote:session:ended" && m.session.id === mobileView.id),
      bobPc.next((m) => m.type === "remote:session:ended" && m.session.id === mobileView.id),
    ]);
    await mobile.close();

    // A Linux desktop host can share its screen for viewing, but input injection is Windows-only.
    const linuxHost = await connectRemote(tokens.charlieWeb);
    await hello(linuxHost, "u" + charlie.id + "_linuxhost01", "小陈的 Linux", true, "linux", "1.8.0");
    alicePc.send({ type: "remote:request", targetDeviceId: linuxHost.deviceId, mode: "control" });
    err = await alicePc.next((m) => m.type === "remote:error" && m.code === "REMOTE_VIEW_ONLY");
    expect(err.action).toBe("request");
    const linuxView = await requestSession(alicePc, linuxHost, "assist");
    expect(linuxView.grantedMode).toBe("assist");
    alicePc.send({ type: "remote:input", id: linuxView.id, event: { kind: "text", text: "linux host cannot inject input" } });
    err = await alicePc.next((m) => m.type === "remote:error" && m.code === "REMOTE_VIEW_ONLY");
    expect(err.action).toBe("input");
    alicePc.send({ type: "remote:end", id: linuxView.id });
    await Promise.all([
      alicePc.next((m) => m.type === "remote:session:ended" && m.session.id === linuxView.id),
      linuxHost.next((m) => m.type === "remote:session:ended" && m.session.id === linuxView.id),
    ]);
    await linuxHost.close();

    bobPc.send({ type: "remote:preferences", allowAssist: false, allowControl: false });
    await alicePc.next((m) => m.type === "remote:devices" && m.devices.some((d) => d.deviceId === ids.bobPc && d.allowAssist === false && d.allowControl === false), 3000);

    alicePc.send({ type: "remote:request", targetDeviceId: ids.bobPc, mode: "assist" });
    await alicePc.next((m) => m.type === "remote:error" && m.code === "REMOTE_DISABLED");
    alicePc.send({ type: "remote:request", targetDeviceId: ids.bobPc, mode: "control" });
    await alicePc.next((m) => m.type === "remote:error" && m.code === "REMOTE_DISABLED");

    bobPc.send({ type: "remote:preferences", allowAssist: true, allowControl: true });
    await alicePc.next((m) => m.type === "remote:devices" && m.devices.some((d) => d.deviceId === ids.bobPc && d.allowAssist === true && d.allowControl === true), 3000);
  });

  test("the target can decline, the requester can cancel, and stale responses are rejected", async () => {
    alicePc.send({ type: "remote:request", targetDeviceId: ids.bobPc, mode: "assist" });
    let created = await alicePc.next((m) => m.type === "remote:request:created" && m.request.status === "pending");
    await bobPc.next((m) => m.type === "remote:request:new" && m.request.id === created.request.id);
    bobPc.send({ type: "remote:respond", id: created.request.id, accept: false });
    const [a, b] = await Promise.all([
      alicePc.next((m) => m.type === "remote:request:update" && m.request.id === created.request.id),
      bobPc.next((m) => m.type === "remote:request:update" && m.request.id === created.request.id),
    ]);
    expect(a.request.status).toBe("rejected"); expect(b.request.status).toBe("rejected");

    alicePhone.send({ type: "remote:request", targetDeviceId: ids.bobPc, mode: "assist" });
    created = await alicePhone.next((m) => m.type === "remote:request:created" && m.request.status === "pending");
    await bobPc.next((m) => m.type === "remote:request:new" && m.request.id === created.request.id);
    alicePhone.send({ type: "remote:cancel", id: created.request.id });
    const cancelled = await alicePhone.next((m) => m.type === "remote:request:update" && m.request.id === created.request.id);
    expect(cancelled.request.status).toBe("cancelled");
    await bobPc.next((m) => m.type === "remote:request:update" && m.request.id === created.request.id);
    bobPc.send({ type: "remote:respond", id: created.request.id, accept: true });
    const stale = await bobPc.next((m) => m.type === "remote:error" && m.code === "REMOTE_NOT_PENDING");
    expect(stale.action).toBe("respond");
  });

  test("view-only consent blocks input, but still relays host JPEG frames to the controller", async () => {
    const s = await requestSession(alicePc, bobPc, "control", "assist");
    expect(s.grantedMode).toBe("assist");
    alicePc.send({ type: "remote:input", id: s.id, event: { kind: "mouse", action: "move", x: 0.5, y: 0.5 } });
    const err = await alicePc.next((m) => m.type === "remote:error" && m.code === "REMOTE_VIEW_ONLY");
    expect(err.action).toBe("input");
    await expect(bobPc.next("remote:input", 250)).rejects.toThrow();

    alicePc.drainBinary();
    const frame = makeFrame(s.id, 1);
    bobPc.sendBytes(frame);
    const got = await alicePc.nextBinary(s.id, 2500);
    expect(Array.from(got)).toEqual(Array.from(frame));

    bobPc.drainBinary();
    alicePc.sendBytes(frame);
    await expect(bobPc.nextBinary(s.id, 300)).rejects.toThrow();

    alicePc.send({ type: "remote:end", id: s.id });
    await Promise.all([
      alicePc.next((m) => m.type === "remote:session:ended" && m.session.id === s.id),
      bobPc.next((m) => m.type === "remote:session:ended" && m.session.id === s.id),
    ]);
    bobPc.sendBytes(makeFrame(s.id, 2));
    await expect(alicePc.nextBinary(s.id, 300)).rejects.toThrow();
  });

  test("control relays sanitized mouse/key/text input and two controller devices can watch one host", async () => {
    const s1 = await requestSession(alicePc, bobPc, "control", "control");
    expect(s1.grantedMode).toBe("control");
    const inputs = [
      { kind: "mouse", action: "move", x: 2, y: -1 },
      { kind: "mouse", action: "down", x: 0.25, y: 0.75, button: "right" },
      { kind: "mouse", action: "wheel", x: 0.5, y: 0.5, deltaY: 99999 },
      { kind: "key", action: "down", vk: 65 },
      { kind: "text", text: "你好" },
    ];
    for (const ev of inputs) {
      alicePc.send({ type: "remote:input", id: s1.id, event: ev });
      const got = await bobPc.next((m) => m.type === "remote:input" && m.id === s1.id);
      expect(got.event.kind).toBe(ev.kind);
      if (ev.kind === "mouse") { expect(got.event.x).toBeGreaterThanOrEqual(0); expect(got.event.x).toBeLessThanOrEqual(1); if (ev.action === "wheel") expect(got.event.deltaY).toBe(2000); if (ev.action === "down") expect(got.event.button).toBe("right"); }
      if (ev.kind === "key") expect(got.event.vk).toBe(65);
      if (ev.kind === "text") expect(got.event.text).toBe("你好");
    }
    alicePc.send({ type: "remote:input", id: s1.id, event: { kind: "key", action: "down", vk: 9999 } });
    const bad = await alicePc.next((m) => m.type === "remote:error" && m.code === "REMOTE_BAD_INPUT");
    expect(bad.action).toBe("input");

    const s2 = await requestSession(alicePhone, bobPc, "control", "control");
    expect(s2.id).not.toBe(s1.id);
    alicePc.drainBinary(); alicePhone.drainBinary();
    bobPc.sendBytes(makeFrame(s1.id, 10));
    const f1 = await alicePc.nextBinary(s1.id);
    expect(f1.length).toBe(26);
    bobPc.sendBytes(makeFrame(s2.id, 11));
    const f2 = await alicePhone.nextBinary(s2.id);
    expect(new DataView(f2.buffer, f2.byteOffset, f2.byteLength).getUint16(8, false)).toBe(640);

    alicePhone.send({ type: "remote:input", id: s2.id, event: { kind: "mouse", action: "up", x: 0.1, y: 0.2, button: "left" } });
    const secondInput = await bobPc.next((m) => m.type === "remote:input" && m.id === s2.id);
    expect(secondInput.event.action).toBe("up");

    bobPc.send({ type: "remote:end", id: s1.id, reason: "host_stop" });
    const [endA, endB] = await Promise.all([
      alicePc.next((m) => m.type === "remote:session:ended" && m.session.id === s1.id),
      bobPc.next((m) => m.type === "remote:session:ended" && m.session.id === s1.id),
    ]);
    expect(endA.session.endReason).toBe("host_stop");
    expect(endB.session.endedBy).toBe(bob.id);
    alicePc.drainBinary();
    bobPc.sendBytes(makeFrame(s1.id, 12));
    await expect(alicePc.nextBinary(s1.id, 300)).rejects.toThrow();
    bobPc.sendBytes(makeFrame(s2.id, 13));
    await alicePhone.nextBinary(s2.id);
    alicePc.send({ type: "remote:input", id: s1.id, event: { kind: "key", action: "up", vk: 65 } });
    const endedErr = await alicePc.next((m) => m.type === "remote:error" && m.code === "REMOTE_NOT_ACTIVE");
    expect(endedErr.action).toBe("input");

    alicePhone.send({ type: "remote:end", id: s2.id, reason: "done" });
    await Promise.all([
      alicePhone.next((m) => m.type === "remote:session:ended" && m.session.id === s2.id),
      bobPc.next((m) => m.type === "remote:session:ended" && m.session.id === s2.id),
    ]);
  });

  test("pending requests expire on timeout and cannot be accepted afterwards", async () => {
    alicePc.send({ type: "remote:request", targetDeviceId: ids.bobPc, mode: "assist" });
    const created = await alicePc.next((m) => m.type === "remote:request:created" && m.request.status === "pending");
    await bobPc.next((m) => m.type === "remote:request:new" && m.request.id === created.request.id);
    app.db.query("UPDATE remote_sessions SET expires_at = ? WHERE id = ?").run(Date.now() - 1, created.request.id);
    app.remoteService.sweep();
    const [a, b] = await Promise.all([
      alicePc.next((m) => m.type === "remote:request:update" && m.request.id === created.request.id),
      bobPc.next((m) => m.type === "remote:request:update" && m.request.id === created.request.id),
    ]);
    expect(a.request.status).toBe("expired"); expect(b.request.status).toBe("expired");
    expect(a.request.endReason).toBe("timeout");
    bobPc.send({ type: "remote:respond", id: created.request.id, accept: true });
    await bobPc.next((m) => m.type === "remote:error" && m.code === "REMOTE_NOT_PENDING");
  });

  test("history is visible only to the participants and excludes pending or active sessions", async () => {
    const r = await api.request("/api/remote/sessions", { token: tokens.alicePhone });
    expect(r.status).toBe(200);
    const list = r.data.sessions;
    expect(list.length).toBeGreaterThanOrEqual(4);
    expect(list.every((s) => s.status !== "pending" && s.status !== "active")).toBe(true);
    expect(list.some((s) => s.endReason === "host_stop")).toBe(true);
    expect(list.some((s) => s.status === "rejected")).toBe(true);
    expect(list.some((s) => s.status === "cancelled")).toBe(true);
    expect(list.some((s) => s.endReason === "timeout")).toBe(true);
    const adminView = await api.request("/api/remote/sessions", { token: adminToken });
    expect(adminView.status).toBe(200); expect(adminView.data.sessions).toEqual([]);
    const charlieView = await api.request("/api/remote/sessions", { token: tokens.charlieWeb });
    expect(charlieView.data.sessions.length).toBeGreaterThanOrEqual(2);
    expect(charlieView.data.sessions.every((s) => (s.requesterUserId === charlie.id || s.targetUserId === charlie.id) && s.status !== "pending" && s.status !== "active")).toBe(true);
    expect(charlieView.data.sessions.some((s) => s.requesterUserId === charlie.id && s.status === "rejected")).toBe(true);
    expect(charlieView.data.sessions.some((s) => s.targetUserId === charlie.id && s.grantedMode === "assist" && s.endReason === "ended")).toBe(true);
    expect(charlieView.data.sessions.some((s) => s.status === "ended" && s.grantedMode === "assist")).toBe(true);
  });

  test("logout closes the remote socket and ends that device's active session; host disconnect notifies controller", async () => {
    const s = await requestSession(alicePc, bobPc, "control", "control");
    const logout = await api.request("/api/auth/logout", { method: "POST", token: tokens.alicePc });
    expect(logout.status).toBe(200);
    const ended = await bobPc.next((m) => m.type === "remote:session:ended" && m.session.id === s.id, 3000);
    expect(ended.session.endReason).toBe("device_disconnected");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect((await api.request("/api/remote/sessions", { token: tokens.alicePc })).status).toBe(401);

    const s2 = await requestSession(alicePhone, bobPc, "assist", "assist");
    await bobPc.close();
    const ended2 = await alicePhone.next((m) => m.type === "remote:session:ended" && m.session.id === s2.id, 3000);
    expect(ended2.session.endReason).toBe("device_disconnected");
    const devs = app.remoteService.devices(alice.id);
    expect(devs.find((d) => d.deviceId === ids.bobPc).online).toBe(false);
  });
});
