import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn as nodeSpawn } from "node:child_process";
import { ensureBundledDshRuntime } from "./dsh-bundle.mjs";

/**
 * Shared DeepSeek Harness (DSH) stdio JSON-RPC client.
 * Works in the Bun server (Bun.spawn) and in the Electron main process
 * (node:child_process).  One DSH child process runs exactly one agent turn.
 */
export class DshError extends Error {
  constructor(message, code = "DSH_ERROR") {
    super(message);
    this.name = "DshError";
    this.code = code;
  }
}

const MAX_STDERR = 6000;
const MAX_REPLY = 24000;

function redact(text, secret) {
  let s = String(text || "");
  if (secret) s = s.split(String(secret)).join("[已隐去密钥]");
  return s.slice(-MAX_STDERR);
}

class DshProcess {
  constructor({ command, args, cwd, env, secret }) {
    this.command = command;
    this.args = args;
    this.cwd = cwd;
    this.env = env;
    this.secret = secret;
    this.pending = new Map();
    this.waiters = [];
    this.notificationListeners = new Set();
    this.nextId = 1;
    this.stdoutBuf = "";
    this.stderr = "";
    this.exited = false;
    this.exitInfo = null;
    this._exitResolve = null;
    this.exitPromise = new Promise((resolve) => { this._exitResolve = resolve; });
    this._start();
  }

  _start() {
    if (typeof globalThis.Bun !== "undefined" && typeof globalThis.Bun.spawn === "function") {
      let proc;
      try {
        proc = globalThis.Bun.spawn([this.command, ...this.args], {
          cwd: this.cwd,
          env: this.env,
          stdin: "pipe",
          stdout: "pipe",
          stderr: "pipe",
        });
      } catch (err) {
        throw new DshError("无法启动 DSH 运行时：" + (err && err.message ? err.message : String(err)), "SPAWN_FAILED");
      }
      this.proc = proc;
      this._writeRaw = (text) => {
        try { proc.stdin.write(text); } catch (err) { throw new DshError("写入 DSH 运行时失败：" + err.message, "STDIN_FAILED"); }
      };
      const decoder = new TextDecoder();
      (async () => {
        try {
          for await (const chunk of proc.stdout) this._onData(decoder.decode(chunk, { stream: true }));
          this._onData(decoder.decode());
        } catch (err) { this.stderr = redact(this.stderr + "\nstdout reader: " + err.message, this.secret); }
      })();
      (async () => {
        try {
          const dec = new TextDecoder();
          for await (const chunk of proc.stderr) this.stderr = redact(this.stderr + dec.decode(chunk, { stream: true }), this.secret);
        } catch {}
      })();
      proc.exited.then((code) => this._handleExit(code, null), (err) => this._handleExit(null, String(err)));
    } else {
      let child;
      try {
        child = nodeSpawn(this.command, this.args, {
          cwd: this.cwd,
          env: this.env,
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (err) {
        throw new DshError("无法启动 DSH 运行时：" + (err && err.message ? err.message : String(err)), "SPAWN_FAILED");
      }
      this.proc = child;
      this._writeRaw = (text) => {
        try { child.stdin.write(text); } catch (err) { throw new DshError("写入 DSH 运行时失败：" + err.message, "STDIN_FAILED"); }
      };
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => this._onData(chunk));
      child.stderr.on("data", (chunk) => { this.stderr = redact(this.stderr + chunk, this.secret); });
      child.on("error", (err) => {
        this.stderr = redact(this.stderr + "\n" + err.message, this.secret);
        this._handleExit(null, err.message);
      });
      child.on("exit", (code, signal) => this._handleExit(code, signal));
    }
  }

  _onData(text) {
    this.stdoutBuf += text;
    let idx;
    while ((idx = this.stdoutBuf.indexOf("\n")) !== -1) {
      const line = this.stdoutBuf.slice(0, idx).replace(/\r$/, "").trim();
      this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      this._handleMessage(msg);
    }
  }

  _sending(obj) {
    this._writeRaw(JSON.stringify(obj) + "\n");
  }

  _handleMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    const hasId = Object.prototype.hasOwnProperty.call(msg, "id");
    if (typeof msg.method === "string" && hasId) {
      // Server -> client request (approval, user question, ...). We opt out of
      // interactive approvals, so decline unknown requests instead of hanging.
      try { this._sending({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Not supported by LANLink host" } }); } catch {}
      return;
    }
    if (typeof msg.method === "string") {
      for (const listener of [...this.notificationListeners]) {
        try { listener(msg.method, msg.params || {}); } catch {}
      }
      for (const waiter of [...this.waiters]) {
        if (waiter.method !== msg.method) continue;
        let matched = false;
        try { matched = waiter.predicate(msg.params || {}); } catch { matched = false; }
        if (!matched) continue;
        clearTimeout(waiter.timer);
        this.waiters = this.waiters.filter((w) => w !== waiter);
        waiter.resolve(msg.params || {});
      }
      return;
    }
    if (hasId) {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(msg.id);
      if (msg.error) {
        const errText = msg.error && (msg.error.message || msg.error.data?.message || JSON.stringify(msg.error));
        pending.reject(new DshError(redact(String(errText || "DSH 请求失败"), this.secret), "DSH_RPC_ERROR"));
      } else {
        pending.resolve(msg.result);
      }
    }
  }

  _handleExit(code, signal) {
    if (this.exited) return;
    this.exited = true;
    this.exitInfo = { code, signal };
    const tail = this.stderr.trim();
    const why = "DSH 运行时已退出" + (code !== null && code !== undefined ? "（代码 " + code + "）" : "") + (tail ? "：" + tail.slice(-1600) : "");
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new DshError(why, "DSH_EXITED"));
    }
    this.pending.clear();
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new DshError(why, "DSH_EXITED"));
    }
    this.waiters = [];
    this._exitResolve(this.exitInfo);
  }

  request(method, params = {}, timeoutMs = 30000) {
    if (this.exited) return Promise.reject(new DshError("DSH 运行时已退出", "DSH_EXITED"));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new DshError("DSH 请求超时：" + method, "DSH_TIMEOUT"));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      try { this._sending({ jsonrpc: "2.0", id, method, params }); }
      catch (err) { clearTimeout(timer); this.pending.delete(id); reject(err); }
    });
  }

  waitNotification(method, predicate, timeoutMs) {
    const holder = {};
    const promise = new Promise((resolve, reject) => {
      const waiter = { method, predicate, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new DshError("等待 DSH 响应超时：" + method, "DSH_TIMEOUT"));
      }, timeoutMs);
      this.waiters.push(waiter);
      holder.waiter = waiter;
    });
    return {
      promise,
      cancel: () => {
        const w = holder.waiter;
        if (!w) return;
        clearTimeout(w.timer);
        this.waiters = this.waiters.filter((x) => x !== w);
      },
    };
  }

  onNotification(listener) {
    this.notificationListeners.add(listener);
    return () => this.notificationListeners.delete(listener);
  }

  async stopGracefully() {
    if (this.exited) return;
    try { await this.request("shutdown", {}, 2500); } catch {}
    await Promise.race([this.exitPromise, new Promise((r) => setTimeout(r, 1500))]);
    if (!this.exited) {
      try { this.proc.kill(); } catch {}
      await Promise.race([this.exitPromise, new Promise((r) => setTimeout(r, 1000))]);
    }
  }

  kill() { if (!this.exited) { try { this.proc.kill(); } catch {} } }
}

export function makeDshPatch(workspace) {
  // Multi-user safety: LANLink uses DSH personas for conversation only.
  // Shell, terminal and filesystem tools are disabled so an arbitrary member
  // prompt cannot get code execution on the server or another user's device.
  // The read-only web lookup tools are re-enabled explicitly for online search.
  return [
    { id: "session-log-deepseek", disabled: true },
    { id: "plugin-package-inventory-deepseek", disabled: true },
    { id: "tool-fs", disabled: true },
    { id: "terminal-bash", disabled: true },
    { id: "terminal-pwsh", disabled: true },
    { id: "persistent-bash", disabled: true },
    { id: "persistent-pwsh", disabled: true },
    { id: "sandbox-policy", config: { mode: "workspace-write", workspaceRoot: workspace } },
    { insert: [
      { id: "web", name: "@deepseek-ai/dsh-web", config: { fetchProvider: "http" } },
      { id: "web-search-deepseek", name: "@deepseek-ai/dsh-web-search-deepseek", config: { apiKeyEnv: "DEEPSEEK_API_KEY" } },
      { id: "web-deepseek-api", name: "@deepseek-ai/dsh-web-deepseek-api" },
      { id: "web-fetch-http", name: "@deepseek-ai/dsh-web-fetch-http" },
      { id: "tool-web", name: "@deepseek-ai/dsh-tool-web", config: { fetch: true, searchTimeoutMs: 60000 } },
    ] },
  ];
}

// DSH bundle patches load the plugin by absolute file path. Its bare imports
// (for example @deepseek-ai/dsh-tools) must therefore also see the bundled
// runtime dependencies. A junction in the installed plugin directory supplies
// that resolution without copying the whole runtime per plugin.
export function ensurePluginDependencyLink(pluginDir, runtimeRoot) {
  try {
    const target = path.join(runtimeRoot, "node_modules");
    if (!fs.statSync(target).isDirectory()) return false;
    const link = path.join(pluginDir, "node_modules");
    let st = null;
    try { st = fs.lstatSync(link); } catch (e) { if (e.code !== "ENOENT") return false; }
    if (st) {
      if (st.isSymbolicLink()) {
        try { if (fs.realpathSync(link) === fs.realpathSync(target)) return true; } catch {}
        try { fs.unlinkSync(link); } catch { return false; }
      } else if (st.isDirectory()) {
        // Bun on Windows reports a directory junction as a directory. Its
        // device/inode identity still matches the target, unlike a copied dir.
        const ts = fs.statSync(target);
        if (st.dev === ts.dev && st.ino && st.ino === ts.ino) return true;
        return false;
      } else return false;
    }
    fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
    // Record ownership so uninstall can detach the junction with rmdir instead
    // of recursive delete (Bun follows a Windows junction during rmSync).
    try { fs.writeFileSync(path.join(pluginDir, ".lanlink-runtime-link"), path.resolve(target), "utf8"); } catch {}
    return true;
  } catch { return false; }
}

function sessionEventText(event) {
  const message = event && event.data && event.data.message;
  const blocks = message && (message.content || message.contentBlocks);
  if (Array.isArray(blocks)) {
    return blocks.filter((b) => b && b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n").trim();
  }
  if (typeof (message && message.text) === "string") return message.text.trim();
  return "";
}

function summarizeTurnEvents(events) {
  let finalResponse = "";
  let finishReason = "";
  let errorMessage = "";
  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    if (event.type === "assistant/message") {
      const text = sessionEventText(event);
      if (text) finalResponse = text;
    }
    if (event.type === "turn/end") {
      const reason = (event.data && event.data.reason) || {};
      finishReason = String(reason.kind || reason.type || "");
      if (finishReason === "error") {
        const failure = reason.error || reason.failure || {};
        errorMessage = String(failure.message || failure.error || JSON.stringify(failure) || "AI 调用失败");
      }
    }
  }
  return { finalResponse, finishReason, errorMessage };
}

/** Map one DSH session event to the user-visible work-log entries (thinking, text, tools, status). */
export function workEventsFromDsh(event) {
  if (!event || typeof event !== "object") return [];
  const data = event.data || {};
  const out = [];
  const clip = (v, n = 6000) => String(v || "").replace(/\u0000/g, "").slice(0, n);
  const push = (kind, content) => { const text = clip(content); if (text.trim()) out.push({ kind, content: text }); };
  if (event.type === "assistant/message") {
    const blocks = data.message && (data.message.content || data.message.contentBlocks);
    if (Array.isArray(blocks)) {
      for (const b of blocks) {
        if (!b) continue;
        if (b.type === "reasoning" && typeof b.text === "string") push("thinking", b.text);
        else if (b.type === "text" && typeof b.text === "string") push("text", b.text);
      }
    }
  } else if (event.type === "tool/call") {
    let args = data.arguments;
    if (typeof args !== "string") { try { args = JSON.stringify(args || {}); } catch { args = ""; } }
    push("tool_call", "调用工具 " + String(data.name || "tool") + (args ? "：" + args : ""));
  } else if (event.type === "tool/result") {
    const message = data.message || {};
    const blocks = Array.isArray(message.content) ? message.content : [];
    const text = blocks.filter((b) => b && b.type === "text").map((b) => b.text).join("\n");
    push("tool_result", (message.isError ? "工具返回错误：" : "工具返回：") + (text || (data.error && (data.error.reason || data.error.name)) || "（无文本输出）"));
  } else if (event.type === "turn/end") {
    const reason = data.reason || {};
    const kind = String(reason.kind || reason.type || "completed");
    push("status", kind === "completed" ? "本轮思考与执行完成" : "本轮结束：" + kind);
  }
  return out;
}

/**
 * Run one DSH turn. job = {
 *   workspace, dshHome, apiKey, persona, description, agentName,
 *   prompt, history, dshSessionId, resume, newSessionId,
 *   runtime:{command,entry,profile}, provider, model, apiBaseUrl, timeoutMs
 * }
 */
export async function runDshJob(job) {
  const workspace = path.resolve(String(job.workspace || ""));
  const dshHome = path.resolve(String(job.dshHome || ""));
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(dshHome, { recursive: true });
  const patchPath = path.join(workspace, ".lanlink-dsh-patch.json");
  fs.writeFileSync(patchPath, JSON.stringify(makeDshPatch(workspace)), "utf8");
  const runtime = job.runtime || {};
  let command = String(runtime.command || "").trim();
  let entry = String(runtime.entry || "").trim();
  let profile = String(runtime.profile || "sdk-minimal").trim() || "sdk-minimal";
  let runtimeRoot = "";
  if (!command) {
    try {
      const bundled = await ensureBundledDshRuntime({ cacheDir: path.join(path.dirname(dshHome), "runtime"), profile });
      command = bundled.command;
      entry = bundled.entry;
      profile = bundled.profile || profile;
      runtimeRoot = bundled.root || "";
    } catch (bundleErr) {
      throw new DshError(String(bundleErr && bundleErr.message || bundleErr), bundleErr && bundleErr.code || "DSH_BUNDLE_ERROR");
    }
  }
  if (!command) throw new DshError("尚未配置 DSH 运行时命令", "DSH_NOT_CONFIGURED");
  const args = [];
  if (entry) args.push(entry);
  args.push("--profile", profile);
  const pluginPatches = [];
  for (const candidate of Array.isArray(job.pluginPatchPaths) ? job.pluginPatchPaths : []) {
    const pluginPatch = path.resolve(String(candidate || ""));
    try { if (!fs.statSync(pluginPatch).isFile()) throw new Error("not a file"); }
    catch { throw new DshError("已启用的服务端插件文件缺失，请管理员重新安装该插件。", "DSH_PLUGIN_MISSING"); }
    pluginPatches.push(pluginPatch);
  }
  const pluginModuleDirs = [];
  for (const candidate of Array.isArray(job.pluginModuleDirs) ? job.pluginModuleDirs : []) {
    const pluginDir = path.resolve(String(candidate || ""));
    try { if (!fs.statSync(pluginDir).isDirectory()) throw new Error("not a directory"); }
    catch { throw new DshError("已启用的服务端插件文件缺失，请管理员重新安装该插件。", "DSH_PLUGIN_MISSING"); }
    pluginModuleDirs.push(pluginDir);
  }
  // Plugin layers go before the LANLink safety layer: its disabled shell and
  // filesystem rows must remain the last word even if a plugin declares them.
  for (const pluginPatch of pluginPatches) args.push("--patch", pluginPatch);
  args.push("--patch", patchPath);
  if (runtimeRoot) {
    for (const pluginDir of pluginModuleDirs) {
      ensurePluginDependencyLink(pluginDir, runtimeRoot);
    }
  }
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.toUpperCase().startsWith("DSH_")) continue;
    if (k === "DEEPSEEK_API_KEY" || k === "DEEPSEEK_BASE_URL") continue;
    if (k === "ELECTRON_RUN_AS_NODE" || k.toUpperCase() === "LANLINK_MOLI_BIN") continue;
    env[k] = v;
  }
  env.DSH_HOME = dshHome;
  env.DEEPSEEK_API_KEY = String(job.apiKey || "");
  if (job.apiBaseUrl) env.DEEPSEEK_BASE_URL = String(job.apiBaseUrl);
  // Only an enabled server-managed Moli plugin supplies the browser executable.
  // Inherited LANLINK_MOLI_BIN is stripped above so no ambient path can enable it.
  if (job.moliBinaryPath) {
    const moliBinary = path.resolve(String(job.moliBinaryPath));
    try { if (!fs.statSync(moliBinary).isFile()) throw new Error("not a file"); }
    catch { throw new DshError("Moli 浏览器运行时缺失，请管理员重新安装插件或更新客户端后再试。", "DSH_MOLI_MISSING"); }
    env.LANLINK_MOLI_BIN = moliBinary;
  }
  let systemPrompt = String(job.persona || "你是一个乐于助人的 AI 助手。");
  if (job.description) systemPrompt += "\n\n你的职责说明：\n" + String(job.description);
  if (job.agentName) systemPrompt += "\n\n你正在 LANLink（局域网即时通讯工具）中，以“" + String(job.agentName).slice(0, 60) + "”的身份和用户对话。请使用用户使用的语言，给出清晰、实用的回答。";
  if (job.skillPrompt) systemPrompt += "\n" + String(job.skillPrompt);
  env.DSH_SYSTEM_PROMPT = systemPrompt;

  const secret = String(job.apiKey || "");
  const timeoutMs = Math.max(30000, Number(job.timeoutMs) || 600000);
  let proc = null;
  try {
    proc = new DshProcess({ command, args, cwd: workspace, env, secret });
    await proc.request("initialize", {
      cwd: workspace,
      approvalRequests: false,
      provider: String(job.provider || "deepseek-official"),
      model: String(job.model || "deepseek-flash"),
      reasoningEffort: ["off", "low", "high", "max"].includes(job.reasoningEffort) ? job.reasoningEffort : "high",
      capabilities: { userQuestions: false },
    }, 60000);

    let sessionId = job.newSessionId || crypto.randomUUID();
    let resumed = false;
    if (job.resume && job.dshSessionId) {
      try {
        await proc.request("session/resume", { sessionId: String(job.dshSessionId) }, 60000);
        sessionId = String(job.dshSessionId);
        resumed = true;
      } catch {
        // The runtime home was wiped or the old session was interrupted. Fall
        // back to a fresh session seeded with the server-held transcript.
        resumed = false;
      }
    }
    if (!resumed && job.resume && !job.newSessionId) sessionId = crypto.randomUUID();

    const imageBlocks = Array.isArray(job.images) ? job.images.filter((b) => b && b.type === "image" && typeof b.data === "string" && b.mimeType).map((b) => ({
      type: "image", data: b.data, mimeType: b.mimeType, ...(b.name ? { name: String(b.name).slice(0, 120) } : {}),
    })).slice(0, 4) : [];
    let text = String(job.prompt || "");
    if (!text.trim() && imageBlocks.length) text = "请查看并理解我发送的图片。";
    if (!resumed && job.history) {
      text = "[以下是本对话此前保存的聊天记录，供你延续上下文]\n" + String(job.history) + "\n[当前用户消息]\n" + text;
    }
    // A leading slash would be interpreted as a DSH command; keep it as text.
    if (text.trimStart().startsWith("/")) text = " " + text;
    if (!text.trim()) throw new DshError("没有可发送给 AI 的内容", "EMPTY_PROMPT");

    // session/prompt queues ordinary text without interpreting a leading slash.
    // Completion for an ordinary prompt is observed by awaiting session/wait;
    // the text itself comes from assistant/message events of this session.
    const events = [];
    const off = proc.onNotification((method, params) => {
      if (method !== "session.event" || !params || params.sessionId !== sessionId) return;
      const event = params.event || params;
      if (event && typeof event === "object") events.push(event);
      for (const item of workEventsFromDsh(event)) {
        try { job.onWork?.(item); } catch {}
      }
    });
    let done;
    try {
      await proc.request("session/prompt", {
        sessionId,
        contentBlocks: [...imageBlocks, { type: "text", text }],
      }, 60000);
      try {
        await proc.request("session/wait", { sessionId }, timeoutMs);
      } catch (waitErr) {
        const summary = summarizeTurnEvents(events);
        if (summary.errorMessage) {
          throw new DshError("AI 调用失败：" + redact(summary.errorMessage, secret), "DSH_TURN_ERROR");
        }
        throw waitErr;
      }
    } finally {
      off();
    }
    done = summarizeTurnEvents(events);
    if (done.errorMessage) {
      throw new DshError("AI 调用失败：" + redact(done.errorMessage, secret), "DSH_TURN_ERROR");
    }
    let finalResponse = done.finalResponse || "";
    if (!finalResponse) throw new DshError("AI 没有返回文本内容", "DSH_EMPTY");
    if (finalResponse.length > MAX_REPLY) finalResponse = finalResponse.slice(0, MAX_REPLY) + "\n\n…（回复过长，已截断）";
    return {
      finalResponse,
      finishReason: String(done.finishReason || "completed"),
      dshSessionId: sessionId,
      resumed,
    };
  } finally {
    if (proc) {
      try { await proc.stopGracefully(); } catch {}
      proc.kill();
    }
    try { fs.rmSync(patchPath, { force: true }); } catch {}
  }
}
