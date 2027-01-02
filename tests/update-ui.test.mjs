import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { makeTempDir, rmDir, apiClient } from "./helpers.mjs";
import { createLanLinkServer } from "../server/src/app.mjs";
import { keyPair, publicKeys, signedManifest } from "../server/src/release-signing.mjs";
import { setToken } from "../web/src/utils/http.js";

let app, api, dataDir, installDir, adminToken, store;
const pkg = Buffer.from("MZ-v112-update-ui-payload");
const sha = new Bun.CryptoHasher("sha256").update(pkg).digest("hex");
const realFetch = globalThis.fetch.bind(globalThis);
const fetchCalls = [];

beforeAll(async () => {
  dataDir = makeTempDir("lanlink-update-ui-");
  installDir = makeTempDir("lanlink-update-ui-install-");
  fs.writeFileSync(path.join(installDir, "LANLink-Server.exe"), "old-server-for-ui-test");
  fs.writeFileSync(path.join(installDir, "LANLink-Update.exe"), "helper-for-ui-test");
  const key = keyPair("update-ui-key");
  const feed = JSON.stringify(signedManifest({ keyId: key.keyId, version: "1.12.2", notes: "更新中心回归测试", releaseUrl: "https://example.invalid/releases/v1.12.2", packages: [{ releaseType: "server", platform: "win32", arch: "x64", version: "1.12.2", url: "https://example.invalid/LANLink-Server.exe", size: pkg.length, sha256: sha, format: "raw" }] }, key));
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false, updatePlatform: "win32", updateArch: "x64", updateKeys: publicKeys(key), updateFeedUrl: "https://example.invalid/update-manifest.json", updateFetchImpl: async (url) => String(url).includes("manifest") ? new Response(feed) : new Response(pkg), updateOriginalPath: path.join(installDir, "LANLink-Server.exe"), updateHelperPath: path.join(installDir, "LANLink-Update.exe"), updateAutoCheck: false });
  const base = "http://127.0.0.1:" + app.port;
  api = apiClient(base);
  const login = await api.request("/api/auth/login", { method: "POST", json: { username: "admin", password: "Admin#123", deviceName: "update-ui-admin" } });
  expect(login.status).toBe(200);
  adminToken = login.data.token;
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  globalThis.fetch = (input, init) => { fetchCalls.push({ url: String(input), init: init || {} }); return realFetch(new URL(String(input), base).href, init); };
  store = await import("../web/src/store/index.js");
  setToken(adminToken);
  store.state.me = { id: 1, role: "admin", username: "admin" };
  store.state.config.version = "1.12.1";
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  try { delete globalThis.localStorage; } catch {}
  if (app) await app.stop();
  rmDir(dataDir);
  rmDir(installDir);
});

describe("v1.12.1 update center JSON requests", () => {
  test("admin check sends a JSON object body and loads the signed feed", async () => {
    fetchCalls.length = 0;
    await store.checkForUpdates(true);
    const checkCall = fetchCalls.find((c) => c.url.includes("/api/admin/updates/check"));
    expect(checkCall).toBeTruthy();
    expect(checkCall.init.method).toBe("POST");
    expect(checkCall.init.headers["Content-Type"]).toBe("application/json");
    expect(checkCall.init.body).toBe("{}");
    expect(store.state.update.error).toBe("");
    expect(store.state.update.status.loaded).toBe(true);
    expect(store.state.update.status.latest).toBe("1.12.2");
    expect(store.state.update.status.available).toBe(true);
  });
  test("install request is JSON too (server-side rejection is not BAD_JSON)", async () => {
    fetchCalls.length = 0;
    store.state.update.status = { ...(store.state.update.status || {}), canInstall: true };
    await store.installUpdateLatest();
    const installCall = fetchCalls.find((c) => c.url.includes("/api/admin/updates/install"));
    expect(installCall).toBeTruthy();
    expect(installCall.init.headers["Content-Type"]).toBe("application/json");
    expect(installCall.init.body).toBe("{}");
    expect(store.state.update.error).not.toBe("请求数据不是有效的 JSON");
  });
  test("hosted plugin save uses the json option for its request body", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dir, "../web/src/components/AdminPluginsPanel.vue"), "utf8");
    const line = src.split(/\r?\n/).find((l) => l.includes("/api/admin/plugins/hosted/"));
    expect(line).toContain("json: { enabled: p.enabled, config }");
    expect(line).not.toContain("body:");
  });
});
