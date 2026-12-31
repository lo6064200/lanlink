import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { makeTempDir, rmDir, apiClient, connectWs } from "./helpers.mjs";
import { createLanLinkServer } from "../server/src/app.mjs";
import { ensurePluginDependencyLink, runDshJob } from "../shared/dsh-proc.mjs";

let app, api, base, dataDir, adminToken, aliceToken, bobToken, alice, bob, wsAlice;
const builtinIds = ["ll-clock", "ll-meeting-minutes", "ll-doc-polish", "ll-moli"];
const promptMarker = "LANLINK_SKILL_PROMPT_MARKER_42";
let uploadId = "";
let uploadPrompt = "";

async function makeArchive(files) {
  const dir = makeTempDir("lanlink-plugin-archive-");
  const tarPath = path.join(dir, "fixture.tgz");
  await Bun.Archive.write(tarPath, files);
  const buf = fs.readFileSync(tarPath);
  rmDir(dir);
  return buf;
}

function upload(token, buffer, name = "fixture.tgz") {
  return api.request("/api/admin/plugins/upload", { method: "POST", token, body: buffer, headers: { "x-file-name": name } });
}

async function loginToken(username, password, device = "plugin-test") {
  const r = await api.request("/api/auth/login", { method: "POST", json: { username, password, deviceName: device } });
  expect(r.status).toBe(200);
  return r.data.token;
}

beforeAll(async () => {
  dataDir = makeTempDir("lanlink-plugins-");
  app = await createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, adminPassword: "Admin#123", quiet: true, autoStopOnSignal: false });
  base = "http://127.0.0.1:" + app.port;
  api = apiClient(base);
  adminToken = await loginToken("admin", "Admin#123", "admin-plugin-test");
  let r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "alice", password: "alice123", nickname: "小艾" } });
  expect(r.status).toBe(200); alice = r.data.user;
  r = await api.request("/api/admin/users", { method: "POST", token: adminToken, json: { username: "bob", password: "bob12345", nickname: "小博" } });
  expect(r.status).toBe(200); bob = r.data.user;
  aliceToken = await loginToken("alice", "alice123", "alice-plugin-pc");
  bobToken = await loginToken("bob", "bob12345", "bob-plugin-pc");
});

afterAll(async () => {
  try { await wsAlice?.close(); } catch {}
  try { await app?.stop(); } catch {}
  if (dataDir) rmDir(dataDir);
});

describe("LANLink server-managed plugins", () => {
  test("starts with an empty server catalog; only admins manage plugins and absent plugins cannot be enabled", async () => {
    expect((await api.request("/api/plugins/marketplace")).status).toBe(401);
    let r = await api.request("/api/plugins/marketplace", { token: aliceToken });
    expect(r.status).toBe(200);
    expect(r.data.plugins).toEqual([]);
    expect(r.data.enabledCount).toBe(0);
    expect(JSON.stringify(r.data)).not.toContain("ll-clock");

    r = await api.request("/api/admin/plugins", { token: aliceToken });
    expect(r.status).toBe(403);
    r = await api.request("/api/admin/plugins/install", { method: "POST", token: aliceToken, json: { key: "ll-clock" } });
    expect(r.status).toBe(403);
    r = await upload(aliceToken, Buffer.from("not-an-archive"), "x.tgz");
    expect(r.status).toBe(403);

    r = await api.request("/api/plugins/ll-clock/install", { method: "POST", token: aliceToken });
    expect(r.status).toBe(404);
    expect(r.data.error.code).toBe("PLUGIN_NOT_AVAILABLE");
    r = await api.request("/api/admin/plugins/install", { method: "POST", token: adminToken, json: { key: "no-such-plugin" } });
    expect(r.status).toBe(404);

    r = await api.request("/api/admin/plugins", { token: adminToken });
    expect(r.status).toBe(200);
    expect(r.data.plugins).toEqual([]);
    expect(r.data.catalog.map((p) => p.id)).toEqual(builtinIds);
    expect(r.data.catalog.every((p) => p.installed === false)).toBe(true);
    expect(r.data.stats).toEqual({ total: 0, installed: 0, userInstalls: 0 });
  });

  test("admin install unlocks the plugin for everyone; per-user enabling drives the server runtime prompt and tool patch", async () => {
    wsAlice = await connectWs(base, aliceToken);
    let r = await api.request("/api/admin/plugins/install", { method: "POST", token: adminToken, json: { key: "ll-clock" } });
    expect(r.status).toBe(200);
    let p = r.data.plugins.find((x) => x.id === "ll-clock");
    expect(p).toBeTruthy();
    expect(p.installed).toBe(true); expect(p.kind).toBe("dsh"); expect(p.source).toBe("builtin"); expect(p.userCount).toBe(0);
    let ev = await wsAlice.next("plugins:update", 3000);
    expect(ev.type).toBe("plugins:update");

    const installedDir = path.join(dataDir, "plugins", "installed", "ll-clock");
    const runtimePatch = path.join(dataDir, "plugins", "runtime", "ll-clock.json");
    expect(fs.existsSync(path.join(installedDir, "index.mjs"))).toBe(true);
    expect(fs.existsSync(runtimePatch)).toBe(true);
    const patchRows = JSON.parse(fs.readFileSync(runtimePatch, "utf8"));
    expect(patchRows[0].insert[0].name).toBe(path.join(installedDir, "index.mjs"));

    r = await api.request("/api/plugins/marketplace", { token: aliceToken });
    expect(r.status).toBe(200);
    expect(r.data.plugins.map((x) => x.id)).toEqual(["ll-clock"]);
    expect(r.data.plugins[0].installedForMe).toBe(false);
    expect(r.data.enabledCount).toBe(0);
    expect(app.pluginService.runContextForUser(alice.id).plugins).toEqual([]);

    r = await api.request("/api/plugins/ll-clock/install", { method: "POST", token: aliceToken });
    expect(r.status).toBe(200);
    r = await api.request("/api/plugins/marketplace", { token: aliceToken });
    expect(r.data.plugins[0].installedForMe).toBe(true); expect(r.data.enabledCount).toBe(1);
    r = await api.request("/api/plugins/marketplace", { token: bobToken });
    expect(r.data.plugins[0].installedForMe).toBe(false); expect(r.data.enabledCount).toBe(0);
    let ctx = app.pluginService.runContextForUser(alice.id);
    expect(ctx.plugins.map((x) => x.id)).toEqual(["ll-clock"]);
    expect(ctx.patchPaths).toEqual([runtimePatch]);
    expect(ctx.moduleDirs).toEqual([installedDir]);
    expect(ctx.skillPrompt).toBe("");
    expect(app.pluginService.runContextForUser(bob.id).patchPaths).toEqual([]);

    // A broken server installation must fail loudly before DSH launches, never silently drop the enabled tool.
    const parkedPatch = runtimePatch + ".test-parked";
    const missingWork = makeTempDir("lanlink-plugin-missing-");
    fs.renameSync(runtimePatch, parkedPatch);
    try {
      const missingCtx = app.pluginService.runContextForUser(alice.id);
      expect(missingCtx.patchPaths).toEqual([runtimePatch]);
      let missingErr = null;
      try {
        await runDshJob({
          workspace: path.join(missingWork, "missing-work"), dshHome: path.join(missingWork, "missing-home"),
          runtime: { command: process.execPath }, prompt: "test",
          pluginPatchPaths: missingCtx.patchPaths, pluginModuleDirs: missingCtx.moduleDirs,
        });
      } catch (e) { missingErr = e; }
      expect(missingErr?.code).toBe("DSH_PLUGIN_MISSING");
    } finally {
      fs.renameSync(parkedPatch, runtimePatch);
      rmDir(missingWork);
    }
    const missingDirWork = makeTempDir("lanlink-plugin-missing-dir-");
    try {
      let missingDirErr = null;
      try {
        await runDshJob({
          workspace: path.join(missingDirWork, "missing-dir-work"), dshHome: path.join(missingDirWork, "missing-dir-home"),
          runtime: { command: process.execPath }, prompt: "test",
          pluginPatchPaths: [], pluginModuleDirs: [path.join(missingDirWork, "absent-plugin")],
        });
      } catch (e) { missingDirErr = e; }
      expect(missingDirErr?.code).toBe("DSH_PLUGIN_MISSING");
    } finally { rmDir(missingDirWork); }

    // Baseline: with no active plugin for Alice, her selected online device receives the job.
    r = await api.request("/api/plugins/ll-clock/install", { method: "DELETE", token: aliceToken });
    expect(r.status).toBe(200);
    r = await api.request("/api/ai/hosts", { method: "POST", token: aliceToken, json: { name: "Alice plugin worker", platform: "win32", version: "1.3.0" } });
    expect(r.status).toBe(200);
    const hostId = r.data.host.id;
    app.aiService.hostConnections.set(hostId, { ws: null, userId: alice.id });
    r = await api.request("/api/ai/me/preferences", { method: "PUT", token: aliceToken, json: { hostId } });
    expect(r.status).toBe(200);
    expect(app.aiService._chooseHost({ user_id: alice.id })).toBe(hostId);

    r = await api.request("/api/plugins/ll-clock/install", { method: "POST", token: aliceToken });
    expect(r.status).toBe(200);
    expect(app.aiService._chooseHost({ user_id: alice.id })).toBe("server");
    app.aiService.hostBusy.set("server", { test: true });
    expect(app.aiService._chooseHost({ user_id: alice.id })).toBeNull();
    app.aiService.hostBusy.delete("server");
    app.aiService.hostConnections.delete(hostId);
    r = await api.request("/api/ai/me/preferences", { method: "PUT", token: aliceToken, json: { hostId: "" } });
    expect(r.status).toBe(200);
  });

  test("server uninstall removes tools and all user enablements; deleting an installed plugin is rejected", async () => {
    let r = await api.request("/api/admin/plugins/ll-clock", { method: "DELETE", token: adminToken });
    expect(r.status).toBe(409);
    expect(r.data.error.code).toBe("PLUGIN_INSTALLED");
    r = await api.request("/api/admin/plugins/ll-clock/uninstall", { method: "POST", token: adminToken });
    expect(r.status).toBe(200);
    let p = r.data.plugins.find((x) => x.id === "ll-clock");
    expect(p.installed).toBe(false); expect(p.userCount).toBe(0); expect(p.canReinstall).toBe(true);
    expect(fs.existsSync(path.join(dataDir, "plugins", "installed", "ll-clock"))).toBe(false);
    expect(fs.existsSync(path.join(dataDir, "plugins", "runtime", "ll-clock.json"))).toBe(false);
    r = await api.request("/api/plugins/marketplace", { token: aliceToken });
    expect(r.data.plugins).toEqual([]);
    expect(app.pluginService.runContextForUser(alice.id)).toMatchObject({ plugins: [], patchPaths: [], moduleDirs: [], skillPrompt: "" });
    r = await api.request("/api/plugins/ll-clock/install", { method: "POST", token: aliceToken });
    expect(r.status).toBe(404); expect(r.data.error.code).toBe("PLUGIN_NOT_AVAILABLE");

    r = await api.request("/api/admin/plugins/install", { method: "POST", token: adminToken, json: { key: "ll-clock" } });
    expect(r.status).toBe(200);
    r = await api.request("/api/plugins/marketplace", { token: aliceToken });
    expect(r.data.plugins[0].installedForMe).toBe(false); // server uninstall cleared user mappings
    r = await api.request("/api/plugins/ll-clock/install", { method: "POST", token: aliceToken });
    expect(r.status).toBe(200);
  });

  test("an admin-uploaded skill appears in the marketplace only after server install; enabling injects the prompt", async () => {
    uploadPrompt = "你是周报助手。当用户要求整理周报时，请按本周进展、下周计划、风险与求助三部分输出。标记：" + promptMarker;
    const buf = await makeArchive({
      "lanlink-plugin.json": JSON.stringify({ id: "weekly-report", name: "周报助手", version: "1.0.0", description: "把零散记录整理为周报", category: "办公", kind: "skill", prompt: uploadPrompt }),
      "README.md": "Weekly report prompt skill.",
    });
    let r = await upload(adminToken, buf, "weekly-report.tgz");
    expect(r.status).toBe(200);
    let p = r.data.plugins.find((x) => x.slug === "weekly-report");
    expect(p).toBeTruthy();
    uploadId = p.id;
    expect(p.kind).toBe("skill"); expect(p.source).toBe("upload"); expect(p.installed).toBe(true);
    expect(p.name).toBe("周报助手"); expect(p.version).toBe("1.0.0"); expect(p.size).toBe("提示词技能");
    expect(p.prompt).toBeUndefined();
    expect(JSON.stringify(r.data)).not.toContain(promptMarker);

    r = await api.request("/api/plugins/marketplace", { token: bobToken });
    p = r.data.plugins.find((x) => x.id === uploadId);
    expect(p).toBeTruthy(); expect(p.installedForMe).toBe(false);
    expect(p.prompt).toBeUndefined();
    expect(JSON.stringify(r.data)).not.toContain(promptMarker);
    expect(app.pluginService.runContextForUser(bob.id).skillPrompt).toBe("");

    r = await api.request("/api/plugins/" + uploadId + "/install", { method: "POST", token: bobToken });
    expect(r.status).toBe(200);
    let ctx = app.pluginService.runContextForUser(bob.id);
    expect(ctx.skillPrompt).toContain(promptMarker);
    expect(ctx.patchPaths).toEqual([]);
    expect(ctx.plugins.find((x) => x.id === uploadId).kind).toBe("skill");

    r = await api.request("/api/plugins/marketplace", { token: aliceToken });
    expect(r.data.plugins.find((x) => x.id === uploadId).installedForMe).toBe(false);
    r = await api.request("/api/plugins/" + uploadId + "/install", { method: "POST", token: aliceToken });
    expect(r.status).toBe(200);
    ctx = app.pluginService.runContextForUser(alice.id);
    expect(ctx.skillPrompt).toContain(promptMarker);
    expect(ctx.skillPrompt).toContain("[LANLink 服务端插件技能]");
    expect(ctx.skillPrompt.endsWith(uploadPrompt)).toBe(true);
  });

  test("uploaded plugins can be uninstalled, reinstalled from the stored archive, and permanently deleted after uninstall", async () => {
    let r = await api.request("/api/admin/plugins/" + uploadId, { method: "DELETE", token: adminToken });
    expect(r.status).toBe(409); expect(r.data.error.code).toBe("PLUGIN_INSTALLED");
    r = await api.request("/api/admin/plugins/" + uploadId + "/uninstall", { method: "POST", token: adminToken });
    expect(r.status).toBe(200);
    let p = r.data.plugins.find((x) => x.id === uploadId);
    expect(p.installed).toBe(false); expect(p.userCount).toBe(0); expect(p.canReinstall).toBe(true);
    expect(app.pluginService.runContextForUser(alice.id).skillPrompt).toBe("");
    expect(app.pluginService.runContextForUser(bob.id).skillPrompt).toBe("");
    r = await api.request("/api/plugins/" + uploadId + "/install", { method: "POST", token: aliceToken });
    expect(r.status).toBe(404);
    r = await api.request("/api/plugins/marketplace", { token: aliceToken });
    expect(r.data.plugins.some((x) => x.id === uploadId)).toBe(false);

    r = await api.request("/api/admin/plugins/" + uploadId + "/reinstall", { method: "POST", token: adminToken, json: {} });
    expect(r.status).toBe(200);
    p = r.data.plugins.find((x) => x.id === uploadId);
    expect(p.installed).toBe(true); expect(p.userCount).toBe(0);
    r = await api.request("/api/plugins/" + uploadId + "/install", { method: "POST", token: aliceToken });
    expect(r.status).toBe(200);
    expect(app.pluginService.runContextForUser(alice.id).skillPrompt).toContain(promptMarker);

    r = await api.request("/api/admin/plugins/" + uploadId + "/uninstall", { method: "POST", token: adminToken });
    expect(r.status).toBe(200);
    r = await api.request("/api/admin/plugins/" + uploadId, { method: "DELETE", token: adminToken });
    expect(r.status).toBe(200);
    expect(r.data.plugins.some((x) => x.id === uploadId)).toBe(false);
    r = await api.request("/api/admin/plugins", { token: adminToken });
    expect(r.data.plugins.some((x) => x.id === uploadId)).toBe(false);
    expect(r.data.plugins.find((x) => x.id === "ll-clock").installed).toBe(true);
  });

  test("upload validation rejects corrupt, native-bundle, incomplete and escaping packages without changing the catalog", async () => {
    let r = await upload(adminToken, Buffer.from("this is not a gzip tar archive"), "broken.tgz");
    expect(r.status).toBe(400); expect(r.data.error.code).toBe("PLUGIN_BAD_ARCHIVE");
    r = await upload(adminToken, await makeArchive({ "README.md": "no manifest here" }), "missing.tgz");
    expect(r.status).toBe(400); expect(r.data.error.code).toBe("PLUGIN_MANIFEST");
    r = await upload(adminToken, await makeArchive({
      "package.json": JSON.stringify({ name: "native-dsh-sample", version: "1.0.0", dsh: { bundle: true } }),
      "index.mjs": "export const name='x'; export function apply(){}",
    }), "native.tgz");
    expect(r.status).toBe(400); expect(r.data.error.message).toContain("原生 DSH 插件包");
    r = await upload(adminToken, await makeArchive({
      "lanlink-plugin.json": JSON.stringify({ id: "bad-skill", name: "坏技能", version: "1.0.0", kind: "skill", prompt: "太短" }),
    }), "bad-skill.tgz");
    expect(r.status).toBe(400); expect(r.data.error.code).toBe("PLUGIN_MANIFEST");
    r = await upload(adminToken, await makeArchive({
      "lanlink-plugin.json": JSON.stringify({ id: "missing-entry", name: "缺入口", version: "1.0.0", kind: "dsh", entry: "not-there.mjs" }),
      "index.mjs": "export const name='x';",
    }), "missing-entry.tgz");
    expect(r.status).toBe(400); expect(r.data.error.code).toBe("PLUGIN_MANIFEST");
    r = await upload(adminToken, await makeArchive({
      "lanlink-plugin.json": JSON.stringify({ id: "escape-patch", name: "越界补丁", version: "1.0.0", kind: "dsh", entry: "index.mjs", patch: "dsh.patch.json" }),
      "index.mjs": "export const name='x';",
      "dsh.patch.json": JSON.stringify([{ insert: [{ id: "escape-plugin", name: "../../outside.mjs" }] }]),
    }), "escape.tgz");
    expect(r.status).toBe(400); expect(r.data.error.code).toBe("PLUGIN_MANIFEST");
    r = await api.request("/api/admin/plugins", { token: adminToken });
    expect(r.data.plugins.map((x) => x.slug)).toEqual(["ll-clock"]);

    // A built-in id stays reserved even after its record is permanently deleted.
    r = await api.request("/api/admin/plugins/ll-clock/uninstall", { method: "POST", token: adminToken });
    expect(r.status).toBe(200);
    r = await api.request("/api/admin/plugins/ll-clock", { method: "DELETE", token: adminToken });
    expect(r.status).toBe(200);
    const reserved = await makeArchive({
      "lanlink-plugin.json": JSON.stringify({ id: "ll-clock", name: "占用时钟", version: "1.0.0", kind: "skill", prompt: "这是一个试图占用内置插件标识的上传提示词技能。" }),
    });
    r = await upload(adminToken, reserved, "reserved.tgz");
    expect(r.status).toBe(409); expect(r.data.error.code).toBe("PLUGIN_DUPLICATE");
    r = await api.request("/api/admin/plugins/install", { method: "POST", token: adminToken, json: { key: "ll-clock" } });
    expect(r.status).toBe(200);
    expect(r.data.plugins.find((x) => x.id === "ll-clock").installed).toBe(true);
  });

  test("a custom DSH plugin patch is rewritten to an absolute entry path and its module can be linked to the bundled runtime dependencies", async () => {
    const tar = await makeArchive({
      "lanlink-plugin.json": JSON.stringify({ id: "custom-dsh-tool", name: "自定义 DSH 工具", version: "1.2.3", description: "uploaded DSH patch test", category: "工具", kind: "dsh", entry: "index.mjs", patch: "dsh.patch.json" }),
      "index.mjs": "export const name = 'custom-dsh-tool'; export const inject = ['tools']; export function apply() {}",
      "dsh.patch.json": JSON.stringify([{ insert: [{ id: "custom-dsh-tool", name: "./index.mjs" }] }]),
    });
    let r = await upload(adminToken, tar, "custom-dsh-tool.tgz");
    expect(r.status).toBe(200);
    const p = r.data.plugins.find((x) => x.slug === "custom-dsh-tool");
    expect(p).toBeTruthy(); expect(p.installed).toBe(true); expect(p.kind).toBe("dsh");
    const patchPath = path.join(dataDir, "plugins", "runtime", p.id + ".json");
    const rows = JSON.parse(fs.readFileSync(patchPath, "utf8"));
    expect(rows[0].insert[0].name).toBe(path.join(dataDir, "plugins", "installed", p.id, "index.mjs"));

    const temp = makeTempDir("lanlink-plugin-link-");
    try {
      const runtimeRoot = path.join(temp, "runtime");
      const pluginDir = path.join(temp, "plugin");
      fs.mkdirSync(path.join(runtimeRoot, "node_modules", "@deepseek-ai", "dsh-tools"), { recursive: true });
      fs.mkdirSync(pluginDir, { recursive: true });
      expect(ensurePluginDependencyLink(pluginDir, runtimeRoot)).toBe(true);
      // On Windows a junction is observable as a directory with the target identity.
      expect(fs.existsSync(path.join(pluginDir, "node_modules", "@deepseek-ai", "dsh-tools"))).toBe(true);
      expect(ensurePluginDependencyLink(pluginDir, runtimeRoot)).toBe(true);
    } finally { rmDir(temp); }

    // Removing the server plugin must detach a runtime dependency junction safely.
    const marker = path.join(temp, "deps-marker.txt");
    const runtimeRoot2 = path.join(temp, "runtime2");
    const pluginDir2 = path.join(dataDir, "plugins", "installed", p.id);
    fs.mkdirSync(path.join(runtimeRoot2, "node_modules", "@deepseek-ai", "dsh-tools"), { recursive: true });
    fs.writeFileSync(marker, "kept");
    expect(ensurePluginDependencyLink(pluginDir2, runtimeRoot2)).toBe(true);
    r = await api.request("/api/admin/plugins/" + p.id + "/uninstall", { method: "POST", token: adminToken });
    expect(r.status).toBe(200);
    expect(fs.existsSync(pluginDir2)).toBe(false);
    expect(fs.readFileSync(marker, "utf8")).toBe("kept");
    expect(fs.existsSync(path.join(runtimeRoot2, "node_modules", "@deepseek-ai", "dsh-tools"))).toBe(true);
  });
});
