import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { makeTempDir, rmDir, apiClient, connectWs } from "./helpers.mjs";
import { createLanLinkServer } from "../server/src/app.mjs";
import { keyPair, publicKeys, signedManifest } from "../server/src/release-signing.mjs";

let app, api, dataDir, installDir, memberToken, adminToken, feedText;
const pkg = Buffer.from("MZ-v19-api-update-payload");
const sha = new Bun.CryptoHasher("sha256").update(pkg).digest("hex");
beforeAll(async () => {
  dataDir = makeTempDir("lanlink-update-api-");
  installDir = makeTempDir("lanlink-update-install-");
  fs.writeFileSync(path.join(installDir, "LANLink-Server.exe"), "old-server-for-api-test");
  fs.writeFileSync(path.join(installDir, "LANLink-Update.exe"), "helper-for-api-test");
  const key = keyPair("update-api-key");
  feedText = JSON.stringify(signedManifest({ keyId: key.keyId, version: "1.10.1", notes: "服务更新\n请重启", releaseUrl: "https://example.invalid/releases/v1.10.1", packages: [{ releaseType: "server", platform: "win32", arch: "x64", version: "1.10.1", url: "https://example.invalid/LANLink-Server.exe", size: pkg.length, sha256: sha, format: "raw" }] }, key));
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false, updatePlatform: "win32", updateArch: "x64", updateKeys: publicKeys(key), updateFeedUrl: "https://example.invalid/update-manifest.json", updateFetchImpl: async (url) => String(url).includes("manifest") ? new Response(feedText) : new Response(pkg), updateOriginalPath: path.join(installDir, "LANLink-Server.exe"), updateHelperPath: path.join(installDir, "LANLink-Update.exe"), updateAutoCheck: false });
  api = apiClient("http://127.0.0.1:" + app.port);
  const a = await api.request("/api/auth/login", { method: "POST", json: { username: "admin", password: "Admin#123", deviceName: "api-admin" } });
  expect(a.status).toBe(200); adminToken = a.data.token;
  let r = await api.request("/api/admin/settings", { method: "PUT", token: adminToken, json: { registrationMode: "open" } });
  expect(r.status).toBe(200);
  r = await api.request("/api/auth/register", { method: "POST", json: { username: "updatemember", password: "member123", nickname: "Update Member", deviceName: "api-member" } });
  expect(r.status).toBe(200); memberToken = r.data.token;
});
afterAll(async () => { if (app) await app.stop(); rmDir(dataDir); rmDir(installDir); });
describe("v1.9 signed update API", () => {
  test("public status is read-only and admin routes require an administrator", async () => {
    let r = await api.request("/api/updates/status");
    expect(r.status).toBe(200); expect(r.data.enabled).toBe(true); expect(r.data.current).toBe("1.10.0"); expect(r.data.job).toBeUndefined();
    expect((await api.request("/api/admin/updates", { token: memberToken })).status).toBe(403);
    expect((await api.request("/api/admin/updates/check", { method: "POST", token: memberToken })).status).toBe(403);
    expect((await api.request("/api/admin/updates/install", { method: "POST", token: memberToken })).status).toBe(403);
  });
  test("admin check verifies signature and publishes the update notice over WebSocket", async () => {
    const adminWs = await connectWs("http://127.0.0.1:" + app.port, adminToken);
    const memberWs = await connectWs("http://127.0.0.1:" + app.port, memberToken);
    await adminWs.next("hello"); await memberWs.next("hello");
    const r = await api.request("/api/admin/updates/check", { method: "POST", token: adminToken });
    expect(r.status).toBe(200); expect(r.data.loaded).toBe(true); expect(r.data.available).toBe(true);
    expect(r.data.latest).toBe("1.10.1"); expect(r.data.notes).toContain("请重启"); expect(r.data.canInstall).toBe(true);
    const an = await adminWs.next("update:notice"); const mn = await memberWs.next("update:notice");
    expect(an.latest).toBe("1.10.1"); expect(an.available).toBe(true); expect(an.loaded).toBe(true);
    expect(mn.latest).toBe("1.10.1"); expect(mn.available).toBe(true); expect(mn.loaded).toBe(true);
    const after = await api.request("/api/updates/status");
    expect(after.data.latest).toBe("1.10.1"); expect(after.data.available).toBe(true); expect(after.data.notes).toContain("请重启");
    await adminWs.close(); await memberWs.close();
  });
});
