/**
 * LANLink UI smoke test.
 *
 * Runs the real Bun server in-process and mounts the production Vue bundle in
 * happy-dom, then drives the UI through DOM events for the main user journeys.
 * This is the browserless verification path for restricted environments.
 */
import { Window } from "happy-dom";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { EventEmitter } from "node:events";
import { createLanLinkServer } from "../server/src/app.mjs";
import { MOLI_ARCHIVES } from "../shared/moli-feature.mjs";

const ROOT = path.resolve(import.meta.dir, "..");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lanlink-ui-smoke-"));
const uiMoliRelease = {
  tag_name: "v1.1.39", draft: false, prerelease: false, published_at: "2026-12-31T00:00:00Z", body: "UI update-check fixture",
  assets: Object.entries(MOLI_ARCHIVES).map(([, a]) => ({ name: a.archive, size: a.size, digest: "sha256:" + a.sha256 })),
};
const server = await createLanLinkServer({
  dataDir, port: 0, hostname: "127.0.0.1", quiet: true,
  adminPassword: "Admin#123", webDir: path.join(ROOT, "web", "dist"),
  moliUpdate: { fetchImpl: async () => new Response(JSON.stringify(uiMoliRelease), { status: 200, headers: { "content-type": "application/json" } }) },
});
const BASE = "http://127.0.0.1:" + server.port;
const win = new Window({ url: BASE + "/", width: 1440, height: 900 });
const doc = win.document;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
let alice, bob;
let state;

function assert(cond, message) {
  if (!cond) throw new Error("ASSERT FAILED: " + message);
  console.log("  ok - " + message);
}
async function waitFor(pred, timeout = 7000, label = "condition") {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { if (pred()) return; } catch {}
    await sleep(40);
  }
  throw new Error("TIMEOUT waiting for " + label);
}
async function step(name, fn) {
  console.log("\n[UI] " + name);
  await fn();
  results.push(name);
}
function click(el) {
  if (!el) throw new Error("click: element missing");
  el.click();
}
function textAll(sel) { return [...doc.querySelectorAll(sel)].map((e) => e.textContent.replace(/\s+/g, " ").trim()); }
function buttonByText(text, root = doc) {
  return [...root.querySelectorAll("button")].find((b) => b.textContent.includes(text));
}
function setValue(el, value) {
  if (!el) throw new Error("setValue: element missing");
  const proto = Object.getPrototypeOf(el);
  const desc = Object.getOwnPropertyDescriptor(proto, "value");
  if (desc && desc.set) desc.set.call(el, value); else el.value = value;
  el.dispatchEvent(new win.Event("input", { bubbles: true }));
}
function selectOption(el, value) {
  el.value = value;
  el.dispatchEvent(new win.Event("change", { bubbles: true }));
}
function submitForm(form) { form.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true })); }
async function api(pathname, method = "GET", body, token) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(BASE + pathname, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("API " + method + " " + pathname + " -> " + res.status + " " + JSON.stringify(data));
  return data;
}
let aiHostSocket = null;
let employeeHostClient = null;
let remoteUiSocket = null;
function connectAiHost(hostToken) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(BASE.replace(/^http/, "ws") + "/api/ai/hosts/ws?token=" + encodeURIComponent(hostToken));
    aiHostSocket = ws;
    const inbox = []; const waiters = [];
    ws.addEventListener("message", (ev) => {
      let msg; try { msg = JSON.parse(String(ev.data)); } catch { return; }
      const i = waiters.findIndex((w) => w.pred(msg));
      if (i >= 0) { const w = waiters.splice(i, 1)[0]; clearTimeout(w.timer); w.resolve(msg); } else inbox.push(msg);
    });
    const client = {
      ws,
      next(pred, timeout = 5000, label = "host message") {
        const fn = typeof pred === "string" ? (m) => m.type === pred : pred;
        const i = inbox.findIndex(fn);
        if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
        return new Promise((res, rej) => { const w = { pred: fn, resolve: res }; w.timer = setTimeout(() => { const j = waiters.indexOf(w); if (j >= 0) waiters.splice(j, 1); rej(new Error("TIMEOUT waiting for " + label)); }, timeout); waiters.push(w); });
      },
      send(obj) { ws.send(JSON.stringify(obj)); },
    };
    let opened = false; ws.addEventListener("open", () => { opened = true; resolve(client); });
    ws.addEventListener("error", () => { if (!opened) reject(new Error("AI host websocket failed to connect")); });
    setTimeout(() => { if (!opened) reject(new Error("AI host websocket connect timeout")); }, 5000);
  });
}

function connectRemoteUiTest(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(BASE.replace(/^http/, "ws") + "/ws/remote?token=" + encodeURIComponent(token));
    remoteUiSocket = ws;
    const inbox = []; const waiters = [];
    ws.addEventListener("message", (ev) => {
      if (typeof ev.data !== "string") return;
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      const i = waiters.findIndex((w) => w.pred(msg));
      if (i >= 0) { const w = waiters.splice(i, 1)[0]; clearTimeout(w.timer); w.resolve(msg); } else inbox.push(msg);
    });
    const client = {
      ws,
      next(pred, timeout = 5000, label = "remote websocket message") {
        const fn = typeof pred === "string" ? (m) => m.type === pred : pred;
        const i = inbox.findIndex(fn);
        if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
        return new Promise((res, rej) => { const w = { pred: fn, resolve: res }; w.timer = setTimeout(() => { const j = waiters.indexOf(w); if (j >= 0) waiters.splice(j, 1); rej(new Error("TIMEOUT waiting for " + label)); }, timeout); waiters.push(w); });
      },
      send(obj) { ws.send(JSON.stringify(obj)); },
      close() { try { ws.close(); } catch {} },
    };
    let opened = false;
    ws.addEventListener("open", () => { opened = true; resolve(client); });
    ws.addEventListener("error", () => { if (!opened) reject(new Error("Remote websocket failed to connect")); });
    setTimeout(() => { if (!opened) reject(new Error("Remote websocket connect timeout")); }, 5000);
  });
}

try {
  for (const key of ["window", "document", "location", "history", "localStorage", "sessionStorage", "HTMLElement", "Element", "Node", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "InputEvent", "DragEvent", "ClipboardEvent", "File", "FileReader", "Blob", "DOMException", "MutationObserver", "ResizeObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "matchMedia"]) {
    if (win[key] !== undefined) { try { globalThis[key] = win[key]; } catch {} }
  }
  for (const key of Object.getOwnPropertyNames(win)) {
    if (key in globalThis) continue;
    try { const v = win[key]; if (v !== undefined) globalThis[key] = v; } catch {}
  }
  try { Object.defineProperty(globalThis, "navigator", { value: win.navigator, configurable: true }); } catch {}
  win.HTMLElement.prototype.scrollTo = function () {};
  win.HTMLElement.prototype.scrollIntoView = function () {};
  win.HTMLElement.prototype.setSelectionRange = win.HTMLElement.prototype.setSelectionRange || function () {};
  doc.hasFocus = () => true;
  try { Object.defineProperty(doc, "visibilityState", { value: "visible", configurable: true }); } catch {}
  win.confirm = () => true;
  win.alert = () => {};
  win.scrollTo = () => {};
  win.AudioContext = undefined;
  const realFetch = globalThis.fetch.bind(globalThis);
  const domFetch = (input, init) => realFetch(new URL(String(input), BASE).href, init);
  win.fetch = domFetch; globalThis.fetch = domFetch;
  globalThis.requestAnimationFrame ||= (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame ||= (id) => clearTimeout(id);
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  const origError = console.error;
  console.error = (...args) => { errors.push(args.map((x) => (x && x.stack) || String(x)).join(" ")); origError(...args); };

  doc.body.innerHTML = '<div id="app"></div>';
  await import(pathToFileURL(path.join(ROOT, "web", "dist", "assets", "app.js")).href + "?ui-smoke=" + Date.now());
  const ss = doc.querySelector("#app")._vnode.component.setupState;
  state = ss.state;

  async function loginAs(username, password, device) {
    await waitFor(() => !!doc.querySelector("#login-username"), 5000, "login form");
    setValue(doc.querySelector("#login-username"), username);
    setValue(doc.querySelector("#login-password"), password);
    setValue(doc.querySelector("#device-name"), device);
    submitForm(doc.querySelector("form.auth-form"));
    await waitFor(() => state.me && state.me.username === username, 9000, "login " + username);
  }
  async function changePasswordViaDialog(oldPwd, newPwd) {
    await waitFor(() => state.ui.profileOpen && state.ui.profileTab === "security", 4000, "security dialog");
    const pwdForm = [...doc.querySelectorAll("form.profile-form")].find((f) => f.textContent.includes("修改密码"));
    assert(!!pwdForm, "password form is rendered in account-security dialog");
    const inputs = [...pwdForm.querySelectorAll("input")];
    assert(inputs.length === 3, "password form has old/new/confirm inputs");
    setValue(inputs[0], oldPwd); setValue(inputs[1], newPwd); setValue(inputs[2], newPwd);
    submitForm(pwdForm);
    await waitFor(() => state.me && state.me.mustChangePassword === false, 5000, "password change completes");
    click(doc.querySelector('[aria-label="关闭个人设置"]'));
    await waitFor(() => !state.ui.profileOpen, 2000, "profile dialog closes");
  }

  await step("1. Boot, login screen, and initial admin login", async () => {
    await waitFor(() => state.booted === true, 7000, "app booted");
    await waitFor(() => !!doc.querySelector("#login-username"), 4000, "login inputs");
    assert(doc.title.includes("LANLink"), "document title is set");
    assert(doc.querySelector("form.auth-form"), "login form renders");
    assert(!!doc.querySelector("#device-name"), "device name field renders");
    await loginAs("admin", "Admin#123", "UI Smoke Admin");
    assert(state.me.role === "admin", "admin role loaded");
    assert(state.me.mustChangePassword === true, "first login forces password change");
    await waitFor(() => state.ui.profileOpen, 3000, "first-login password dialog opens");
    assert(state.ui.profileTab === "security", "account-security tab is preselected");
    await waitFor(() => state.wsStatus === "connected", 5000, "websocket connected");
    assert(state.wsStatus === "connected", "WebSocket realtime connection established");
  });

  await step("2. Change initial admin password through ProfileDialog", async () => {
    await changePasswordViaDialog("Admin#123", "Admin#456");
    assert(state.me.mustChangePassword === false, "mustChangePassword cleared after UI password change");
    await waitFor(() => !!doc.querySelector(".app-shell"), 3000, "app shell visible");
    assert(!!doc.querySelector(".sidebar"), "sidebar renders after closing dialog");
  });

  await step("3. Admin saves site mode/settings through AdminView", async () => {
    ss.selectTab("admin");
    await waitFor(() => state.admin.loaded === true && !!doc.querySelector(".admin-view"), 6000, "admin view loaded");
    click([...doc.querySelectorAll(".admin-nav-item")].find((b) => b.textContent.includes("系统设置")));
    await waitFor(() => !!doc.querySelector(".admin-settings-card"), 3000, "settings form");
    const card = doc.querySelector(".admin-settings-card");
    const nameInput = card.querySelector("input.input");
    setValue(nameInput, "邻语 LANLink 测试");
    const community = card.querySelector('input[type="radio"][value="community"]');
    community.checked = true;
    community.dispatchEvent(new win.Event("change", { bubbles: true }));
    const regOpen = card.querySelector('.registration-mode-cards input[type="radio"][value="open"]');
    regOpen.checked = true;
    regOpen.dispatchEvent(new win.Event("change", { bubbles: true }));
    submitForm(card);
    await waitFor(() => state.config.siteName === "邻语 LANLink 测试" && state.config.mode === "community" && state.config.registrationMode === "open" && state.config.allowRegistration === true, 5000, "settings saved");
    assert(doc.title.includes("邻语 LANLink 测试"), "site name title updates after save");
    assert(!!state.admin.settings && state.admin.settings.registrationMode === "open" && state.admin.settings.allowRegistration === true, "admin settings state updated");
  });

  await step("4. Admin creates department and members (API setup after UI settings save)", async () => {
    click([...doc.querySelectorAll(".admin-nav-item")].find((b) => b.textContent.includes("部门架构")));
    await waitFor(() => !!doc.querySelector(".dept-create-panel input"), 2500, "department form");
    setValue(doc.querySelector('.dept-create-panel input[placeholder*="技术部"]'), "产品研发部");
    click(buttonByText("创建部门"));
    await waitFor(() => state.departments.length === 1, 5000, "department created");
    const deptId = state.departments[0].id;
    const adminToken = state.token;
    alice = (await api("/api/admin/users", "POST", { username: "alice", password: "Alice#123", nickname: "Alice 陈", role: "member", departmentId: deptId, title: "产品经理" }, adminToken)).user;
    bob = (await api("/api/admin/users", "POST", { username: "bob", password: "Bob#12345", nickname: "Bob 李", role: "member", departmentId: deptId, title: "后端工程师" }, adminToken)).user;
    assert(alice.username === "alice" && bob.username === "bob", "two admin-created members exist");
    await waitFor(() => state.users.some((u) => u.username === "alice"), 5000, "directory state includes newly created alice via realtime update");
  });

  await step("5. Directory search and one-to-one chat from directory card", async () => {
    ss.selectTab("directory");
    await waitFor(() => !!doc.querySelector(".directory-view"), 3000, "directory view");
    click(buttonByText("刷新"));
    await waitFor(() => doc.querySelectorAll(".dir-card").length === 3, 4000, "three directory cards after refresh");
    assert(state.users.length === 3, "directory contains admin + two members");
    const search = doc.querySelector('.directory-search input, input[aria-label="搜索通讯录"]');
    assert(!!search, "directory search field exists");
    setValue(search, "Alice");
    await waitFor(() => doc.querySelectorAll(".dir-card").length === 1, 2500, "search filters to Alice");
    assert(doc.querySelector(".dir-card .dir-name").textContent.includes("Alice"), "filtered card is Alice");
    setValue(search, "");
    await waitFor(() => doc.querySelectorAll(".dir-card").length === 3, 2500, "search cleared");
    const card = [...doc.querySelectorAll(".dir-card")].find((c) => c.textContent.includes("Alice 陈"));
    click(buttonByText("发消息", card));
    await waitFor(() => state.activeId && state.activeDetail && state.activeDetail.type === "direct" && !state.loadingConversation, 6000, "direct conversation opened");
    assert(state.activeDetail.peer && state.activeDetail.peer.username === "alice", "direct conversation peer is alice");
    await waitFor(() => !!doc.querySelector(".composer-textarea"), 2500, "composer visible");
    setValue(doc.querySelector(".composer-textarea"), "你好 Alice，这是 UI 冒烟测试消息");
    await waitFor(() => !doc.querySelector(".send-btn").disabled, 2000, "send button enabled after typing");
    click(doc.querySelector(".send-btn"));
    await waitFor(() => state.messages.some((m) => m.type === "text" && m.content === "你好 Alice，这是 UI 冒烟测试消息"), 6000, "text message sent");
    assert(doc.body.textContent.includes("你好 Alice，这是 UI 冒烟测试消息"), "sent message is rendered in chat DOM");
    await waitFor(() => doc.querySelector(".composer-textarea").value === "", 2000, "composer cleared after first send");
    setValue(doc.querySelector(".composer-textarea"), "这是傻瓜测试");
    await waitFor(() => !doc.querySelector(".send-btn").disabled, 2000, "send button enabled for filtered message");
    click(doc.querySelector(".send-btn"));
    await waitFor(() => state.messages.some((m) => m.filtered === true), 6000, "sensitive-word message arrives");
    const filtered = state.messages.find((m) => m.filtered === true);
    assert(filtered.content.includes("**") && !filtered.content.includes("傻瓜"), "sensitive word is masked");
  });

  await step("6. Create a group with two members in NewChatDialog and send @mention", async () => {
    click(doc.querySelector(".add-conv"));
    await waitFor(() => state.ui.newChatOpen === true, 2000, "new-chat dialog opens");
    await waitFor(() => !!doc.querySelector(".new-chat-dialog"), 2000, "new-chat dialog DOM");
    click([...doc.querySelectorAll(".new-chat-tab")].find((b) => b.textContent.includes("群聊")));
    await waitFor(() => !!doc.querySelector("#new-group-name"), 2000, "group mode name input");
    setValue(doc.querySelector("#new-group-name"), "UI 冒烟协作群");
    await waitFor(() => doc.querySelectorAll(".new-chat-row").length === 2, 3000, "two group candidates");
    for (const row of [...doc.querySelectorAll(".new-chat-row")]) row.click();
    await waitFor(() => doc.querySelector(".new-chat-selected").textContent.includes("已选择 2 位成员"), 2000, "two candidates selected");
    click(buttonByText("创建群聊"));
    await waitFor(() => state.activeDetail && state.activeDetail.type === "group" && state.activeDetail.name === "UI 冒烟协作群" && !state.loadingConversation, 7000, "group created and opened");
    assert(state.members.length === 3, "group has owner and two invited members");
    assert(state.ui.newChatOpen === false, "new-chat dialog closes after group creation");
    setValue(doc.querySelector(".composer-textarea"), "@Alice 陈 大家好，群聊已建立");
    await waitFor(() => !doc.querySelector(".send-btn").disabled, 2000, "group send enabled");
    click(doc.querySelector(".send-btn"));
    await waitFor(() => state.messages.some((m) => m.content.includes("群聊已建立")), 6000, "group message sent");
    const gm = state.messages.find((m) => m.content.includes("群聊已建立"));
    assert(Array.isArray(gm.mentions) && gm.mentions.includes(alice.id), "@mention id is captured by composer");
    assert(state.conversations.some((c) => c.type === "group" && c.name === "UI 冒烟协作群"), "group appears in conversation list");
  });

  await step("7. Admin group management shows the new group", async () => {
    ss.selectTab("admin");
    await waitFor(() => state.admin.groups.some((g) => g.name === "UI 冒烟协作群"), 6000, "admin group list loaded");
    const g = state.admin.groups.find((g) => g.name === "UI 冒烟协作群");
    assert(g.memberCount === 3 && Array.isArray(g.members) && g.members.length === 3, "admin group has members detail");
    click([...doc.querySelectorAll(".admin-nav-item")].find((b) => b.textContent.includes("群聊管理")));
    await waitFor(() => !!doc.querySelector(".admin-group-card") && doc.body.textContent.includes("UI 冒烟协作群"), 2500, "admin group card rendered");
  });

  await step("8. Logout, login as Alice, forced password change, and see unread conversations", async () => {
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout returns to login");
    await loginAs("alice", "Alice#123", "UI Smoke Alice");
    assert(state.me.mustChangePassword === true, "invited member must change initial password");
    await changePasswordViaDialog("Alice#123", "Alice#456");
    await waitFor(() => state.conversations.length >= 2, 4000, "Alice conversations loaded");
    assert(state.conversations.some((c) => c.type === "group" && c.name === "UI 冒烟协作群"), "Alice sees the group");
    assert(state.conversations.some((c) => c.type === "direct" && c.peer && c.peer.username === "admin"), "Alice sees direct chat with admin");
    assert(state.conversations.some((c) => (c.unread || 0) > 0), "unread counters present for Alice");
  });

  await step("9. Alice opens direct chat, reads history, replies through Composer", async () => {
    const directIndex = state.conversations.findIndex((c) => c.type === "direct" && c.peer && c.peer.username === "admin");
    const directItem = doc.querySelectorAll(".conv-item")[directIndex];
    assert(!!directItem, "direct conversation row is in sidebar");
    click(directItem);
    await waitFor(() => state.activeDetail && state.activeDetail.type === "direct" && !state.loadingConversation, 5000, "Alice direct chat open");
    await waitFor(() => state.messages.some((m) => m.content === "你好 Alice，这是 UI 冒烟测试消息"), 3000, "Alice sees admin message history");
    setValue(doc.querySelector(".composer-textarea"), "收到，Alice 已回复");
    await waitFor(() => !doc.querySelector(".send-btn").disabled, 2000, "Alice send enabled");
    click(doc.querySelector(".send-btn"));
    await waitFor(() => state.messages.some((m) => m.content === "收到，Alice 已回复" && m.senderId === state.me.id), 6000, "Alice reply sent");
    assert(state.messages.some((m) => m.content.includes("**") && m.filtered), "filtered admin message is visible to Alice");
  });

  await step("10. Logout and self-register a community member through LoginView", async () => {
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout from Alice");
    assert(doc.body.textContent.includes("注册"), "registration tab is visible when registration is open");
    click([...doc.querySelectorAll('.auth-tabs button')].find((b) => b.textContent.trim() === "注册"));
    await waitFor(() => !!doc.querySelector("#reg-username"), 2500, "registration form");
    setValue(doc.querySelector("#reg-username"), "charlie");
    setValue(doc.querySelector("#reg-nickname"), "Charlie 周");
    setValue(doc.querySelector("#reg-password"), "Charlie#123");
    setValue(doc.querySelector("#reg-confirm"), "Charlie#123");
    submitForm(doc.querySelector("form.auth-form"));
    await waitFor(() => state.me && state.me.username === "charlie", 8000, "registered and logged in as charlie");
    assert(state.me.role === "member", "self-registered user is a member");
    assert(state.config.mode === "community" && state.config.allowRegistration === true, "community registration remains enabled");
  });


  await step("11. Admin configures AI settings, encrypted company key and persona agent", async () => {
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout charlie");
    await loginAs("admin", "Admin#456", "UI Smoke Admin AI");
    ss.selectTab("admin");
    await waitFor(() => state.admin.loaded === true && !!doc.querySelector(".admin-view"), 5000, "admin view after AI step");
    click([...doc.querySelectorAll(".admin-nav-item")].find((b) => b.textContent.includes("AI 助手")));
    await waitFor(() => !!doc.querySelector(".ai-admin-section") && state.admin.ai.loaded === true, 6000, "AI admin panel loaded");
    assert(!!doc.querySelector("#ai-company-key"), "company API key input renders");
    const prevAiSettings = state.admin.ai.settings;
    selectOption(doc.querySelector("#ai-reasoning-effort"), "max");
    submitForm(doc.querySelector(".ai-admin-section form.ai-admin-card"));
    await waitFor(() => state.admin.ai.settings !== prevAiSettings, 4000, "AI settings saved");
    assert(state.admin.ai.settings.enabled === true && state.admin.ai.settings.allowPersonalKeys === true, "AI engine and personal keys are enabled");
    assert(state.admin.ai.settings.reasoningEffort === "max" && state.admin.ai.settings.dshCommand === "", "deep reasoning is configurable and blank runtime uses bundled DSH");
    setValue(doc.querySelector("#ai-company-key"), "sk-company-smoke-1234567890");
    await waitFor(() => !doc.querySelector(".ai-company-key-form button[type=submit]").disabled, 2000, "company key save enabled");
    submitForm(doc.querySelector(".ai-company-key-form"));
    await waitFor(() => state.admin.ai.companyKey.set === true, 5000, "company key stored");
    assert(state.admin.ai.companyKey.hint.endsWith("7890"), "company key hint shows only suffix");
    assert(!doc.body.innerHTML.includes("sk-company-smoke-1234567890"), "full company key is never echoed in the DOM");
    await waitFor(() => state.ai.status && state.ai.status.hasCompanyKey === true, 5000, "AI status shows company key");
    click(buttonByText("新建 AI 助手"));
    await waitFor(() => !!doc.querySelector("#ai-agent-name"), 2000, "agent editor opens");
    setValue(doc.querySelector("#ai-agent-name"), "文案助手");
    setValue(doc.querySelector("#ai-agent-description"), "负责文案与品牌表达");
    setValue(doc.querySelector("#ai-agent-persona"), "你是一位资深文案，回答简洁、具体，始终使用中文。");
    setValue(doc.querySelector("#ai-agent-greeting"), "你好，我是文案助手。");
    submitForm(doc.querySelector(".ai-agent-editor form"));
    await waitFor(() => state.admin.ai.agents.length === 1 && state.admin.ai.agents[0].enabled === true, 5000, "agent created");
    const agent = state.admin.ai.agents[0];
    assert(agent.name === "文案助手" && agent.persona.includes("资深文案"), "agent stores display name and persona prompt");
    await waitFor(() => !doc.querySelector("#ai-agent-name") && !!doc.querySelector(".ai-admin-agent-row"), 3000, "agent row rendered, editor closed");
    assert(doc.querySelector(".ai-admin-agent-row").textContent.includes("文案助手"), "admin agent list shows persona agent");
    await waitFor(() => (state.ai.status?.agents || []).some((a) => a.id === agent.id), 5000, "agent exposed to members through status");
  });

  await step("12. Alice saves BYOK, chooses a device host and chats with the persona agent", async () => {
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout admin after AI setup");
    await loginAs("alice", "Alice#456", "UI Smoke Alice AI");
    const registeredHost = await api("/api/ai/hosts", "POST", { name: "Alice 的测试工位", platform: "win32", version: "1.2.0" }, state.token);
    const hostToken = registeredHost.token; const hostId = registeredHost.host.id;
    ss.selectTab("ai");
    await waitFor(() => !!doc.querySelector(".ai-view") && state.ai.status, 5000, "AI workbench mounted");
    await waitFor(() => doc.querySelectorAll(".ai-agent-card").length === 1, 4000, "AI agent card rendered");
    assert(doc.querySelector(".ai-agent-card").textContent.includes("文案助手"), "member sees admin-created agent card");
    setValue(doc.querySelector("#ai-personal-key"), "sk-personal-smoke-0987654321");
    submitForm(doc.querySelector(".ai-key-form"));
    await waitFor(() => state.ai.status && state.ai.status.personalKey.set === true, 6000, "personal key saved (BYOK)");
    assert(!doc.body.innerHTML.includes("sk-personal-smoke-0987654321"), "full personal key is never echoed in the DOM");
    selectOption(doc.querySelector("#ai-key-prefer"), "personal");
    await waitFor(() => state.ai.status.prefer === "personal", 4000, "personal key preference saved");
    assert((await api("/api/ai/status", "GET", undefined, state.token)).prefer === "personal", "server stores key preference");
    await waitFor(() => state.ai.status.hosts.some((h) => h.id === hostId), 4000, "registered host appears in AI status");
    const hostClient = await connectAiHost(hostToken);
    await hostClient.next("host:welcome");
    await waitFor(() => state.ai.status.hosts.some((h) => h.id === hostId && h.online === true), 5000, "device host is online");
    selectOption(doc.querySelector("#ai-host-pref"), hostId);
    await waitFor(() => state.ai.status.selectedHostId === hostId, 4000, "device host selected");
    assert(!!doc.querySelector(".ai-host-row .ai-selected-tag"), "selected host badge is rendered");
    click(doc.querySelector(".ai-agent-start"));
    await waitFor(() => state.activeDetail && state.activeDetail.peer && state.activeDetail.peer.isAgent && !state.loadingConversation, 6000, "agent chat opened");
    await waitFor(() => !!doc.querySelector(".ai-chat-banner"), 3000, "AI chat banner rendered");
    assert(doc.querySelector(".ai-chat-banner").textContent.includes("负责文案与品牌表达"), "AI banner uses persona description");
    const capsText = doc.querySelector(".ai-capability-row")?.textContent || "";
    assert(capsText.includes("图片理解") && capsText.includes("联网搜索") && capsText.includes("深度思考 · max") && capsText.includes("内置 DSH"), "AI chat advertises bundled vision, web search and max reasoning");
    assert(!!doc.querySelector(".ai-header-chip"), "agent header chip rendered");
    assert(!doc.querySelector('[aria-label="语音通话"]') && !doc.querySelector('[aria-label="视频通话"]'), "audio/video call buttons are hidden for an agent peer");
    setValue(doc.querySelector(".composer-textarea"), "请帮我写一句新品发布会开场白");
    await waitFor(() => !doc.querySelector(".send-btn").disabled, 2000, "send enabled for agent chat");
    click(doc.querySelector(".send-btn"));
    await waitFor(() => state.messages.some((m) => m.content === "请帮我写一句新品发布会开场白" && m.senderId === state.me.id), 5000, "prompt message sent");
    const jobMsg = await hostClient.next("host:run", 6000, "device host receives AI job");
    assert(jobMsg.job.prompt === "请帮我写一句新品发布会开场白", "host job carries the chat prompt");
    assert(jobMsg.job.persona.includes("资深文案"), "host job carries persona prompt");
    assert(jobMsg.job.apiKey === "sk-personal-smoke-0987654321" && jobMsg.job.apiKeySource === "personal", "host job uses the user's chosen personal key");
    assert(jobMsg.job.reasoningEffort === "max" && jobMsg.job.runtime.profile === "sdk-minimal" && jobMsg.job.runtime.command === "", "host job carries the reasoning level and a blank runtime for its bundled DSH");
    hostClient.send({ type: "host:result", runId: jobMsg.runId, ok: true, result: { finalResponse: "预见未来，从现在开始。", finishReason: "completed", dshSessionId: "dsh-ui-smoke-1" } });
    await waitFor(() => state.messages.some((m) => m.senderId === state.activeDetail.peer.id && m.content.includes("预见未来")), 6000, "agent reply rendered after host result");
    await waitFor(() => state.ai.runs[state.activeId]?.status === "done", 3000, "AI run marked complete");
    assert(doc.body.textContent.includes("预见未来，从现在开始。"), "AI response visible in the chat DOM");
  });

  await step("13. Relogin on another device and resume the server-persisted AI history", async () => {
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout Alice after AI chat");
    await loginAs("alice", "Alice#456", "UI Smoke Alice 第二设备");
    await waitFor(() => state.conversations.some((c) => c.type === "direct" && c.peer && c.peer.isAgent), 5000, "agent conversation appears after relogin");
    const agentConvIndex = state.conversations.findIndex((c) => c.type === "direct" && c.peer && c.peer.isAgent);
    const agentConv = state.conversations[agentConvIndex];
    click(doc.querySelectorAll(".conv-item")[agentConvIndex]);
    await waitFor(() => state.activeDetail && state.activeDetail.peer && state.activeDetail.peer.isAgent && !state.loadingConversation, 6000, "agent conversation reopens on second device");
    await waitFor(() => state.messages.some((m) => m.content.includes("预见未来")), 5000, "AI history restored after relogin");
    assert(state.messages.some((m) => m.content === "请帮我写一句新品发布会开场白"), "user prompt restored from server history");
    assert(doc.body.textContent.includes("预见未来，从现在开始。"), "AI reply visible on the second device");
    const latestStatus = await api("/api/ai/status", "GET", undefined, state.token);
    assert(latestStatus.personalKey.set === true, "personal key stays on the account for other devices");
    await waitFor(() => !!doc.querySelector(".ai-chat-banner"), 3000, "AI banner shows again on second device");
    assert(state.activeId === agentConv.id, "same server conversation id is restored across devices");
  });


  function navByText(text) {
    return [...doc.querySelectorAll(".nav-item")].find((b) => b.textContent.replace(/\s+/g, " ").trim() === text);
  }
  async function settlePlugins() {
    await sleep(180);
    await waitFor(() => !state.plugins.loading && !state.admin.plugins.loading, 5000, "plugin requests settle");
    await sleep(80);
  }
  async function openPluginMarketAs(username, password, device) {
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout before plugin check");
    await loginAs(username, password, device);
    await waitFor(() => state.wsStatus === "connected", 5000, "plugin websocket connected");
    const nav = navByText("插件");
    assert(!!nav, "sidebar exposes a plugin marketplace tab");
    click(nav);
    await waitFor(() => state.tab === "plugins" && state.plugins.loaded && !state.plugins.loading, 6000, "plugin marketplace loaded");
    await settlePlugins();
  }
  async function openAdminPluginsAs(username, password, device) {
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout before admin plugin check");
    await loginAs(username, password, device);
    await waitFor(() => state.wsStatus === "connected", 5000, "admin plugin websocket connected");
    click(navByText("管理"));
    await waitFor(() => state.tab === "admin" && !!doc.querySelector(".admin-nav-item"), 5000, "admin view rendered");
    const adminTab = [...doc.querySelectorAll(".admin-nav-item")].find((b) => b.textContent.includes("服务端插件"));
    assert(!!adminTab, "admin navigation exposes the server plugin console");
    click(adminTab);
    await waitFor(() => state.admin.sub === "plugins" && !!doc.querySelector(".plugin-admin"), 5000, "server plugin console rendered");
    await waitFor(() => state.admin.plugins.loaded && !state.admin.plugins.loading, 6000, "admin plugin list loaded");
    await settlePlugins();
  }

  await step("14. Member plugin market is empty until the server installs a plugin", async () => {
    assert(state.me.username === "alice", "Alice session is active before plugin checks");
    click(navByText("插件"));
    await waitFor(() => state.tab === "plugins" && state.plugins.loaded && !state.plugins.loading, 6000, "empty marketplace loaded");
    assert(state.plugins.items.length === 0, "no server-installed plugins are listed initially");
    const market = doc.querySelector(".plugin-market");
    assert(!!market && market.textContent.includes("插件市场暂时为空"), "marketplace shows an explicit empty state");
    assert(market.textContent.includes("只展示服务器已经安装的插件"), "marketplace explains server-managed consistency");
    assert(market.textContent.includes("仅服务端已安装"), "marketplace displays its server-only trust marker");
    assert(!market.querySelector('input[type="file"]') && !buttonByText("上传", market), "member marketplace has no upload or arbitrary install control");
  });

  await step("15. Admin installs a built-in DSH tool from the server plugin console", async () => {
    await openAdminPluginsAs("admin", "Admin#456", "UI Smoke Plugin Admin");
    assert(state.admin.plugins.catalog.length === 4, "admin console lists the four built-in plugins including Moli");
    assert(state.admin.plugins.stats.installed === 0, "no plugin is installed before the admin action");
    assert(doc.querySelector(".plugin-admin").textContent.includes("还没有插件记录"), "admin records start empty");
    const moliCard = [...doc.querySelectorAll(".plugin-catalog-card")].find((c) => c.textContent.includes("Moli 智能浏览器"));
    assert(!!moliCard && moliCard.textContent.includes("员工 Agent") && moliCard.textContent.includes("Moli 无头浏览器"), "admin catalog explains the Moli browser built for employee agents");
    const moliUpdater = doc.querySelector('[data-testid="moli-updater"]');
    assert(!!moliUpdater && moliUpdater.textContent.includes("v1.1.38") && moliUpdater.textContent.includes("尚未检查"), "admin sees the installed Moli runtime version and update-check panel");
    click(buttonByText("检查官方更新", moliUpdater));
    await waitFor(() => state.admin.plugins.moliUpdate?.latest?.version === "1.1.39" && !state.admin.plugins.loading && moliUpdater.textContent.includes("发现新版本 v1.1.39"), 6000, "Moli official update check result in admin UI");
    assert(moliUpdater.textContent.includes("lexmount/moli") && state.admin.plugins.moliUpdate.installed === false, "checked official release is shown before Moli is installed, with installation still required");
    const card = [...doc.querySelectorAll(".plugin-catalog-card")].find((c) => c.textContent.includes("团队时钟"));
    assert(!!card, "team clock built-in catalog card is rendered");
    click(buttonByText("安装到服务器", card));
    await waitFor(() => state.admin.plugins.stats.installed === 1 && state.admin.plugins.items.some((p) => p.slug === "ll-clock" && p.installed), 6000, "built-in plugin installed through UI");
    await settlePlugins();
    const marketAfter = await api("/api/plugins/marketplace", "GET", undefined, state.token);
    assert(marketAfter.plugins.length === 1 && marketAfter.plugins[0].slug === "ll-clock", "server-installed plugin appears in the member marketplace API");
    assert(doc.body.textContent.includes("已卸载，可重装") === false, "installed catalog card is no longer offering install");
  });

  await step("16. Member sees only that plugin and enables or disables it for their own AI", async () => {
    await openPluginMarketAs("alice", "Alice#456", "UI Smoke Alice Plugin");
    assert(state.plugins.items.length === 1 && state.plugins.items[0].slug === "ll-clock", "member sees exactly the server-installed plugin");
    let market = doc.querySelector(".plugin-market");
    assert(market.textContent.includes("团队时钟"), "installed plugin card is visible to the member");
    assert(!market.textContent.includes("会议纪要"), "an uninstalled built-in plugin is absent from the member market");
    assert(!market.textContent.includes("Moli 智能浏览器"), "server has not installed Moli, so members cannot see or enable it");
    click(buttonByText("为我的 AI 启用", market));
    await waitFor(() => state.plugins.items[0]?.installedForMe && state.plugins.enabledCount === 1, 6000, "plugin enabled for Alice via UI");
    await settlePlugins();
    assert(server.pluginService.hasForUser(alice.id), "server records Alice's per-user enablement");
    const context = server.pluginService.runContextForUser(alice.id);
    assert(context.patchPaths.length === 1 && context.patchPaths[0].endsWith("ll-clock.json"), "enabled tool plugin generates an absolute server-side DSH patch path");
    market = doc.querySelector(".plugin-market");
    click(buttonByText("停用", market));
    await waitFor(() => state.plugins.items[0]?.installedForMe === false && state.plugins.enabledCount === 0, 6000, "plugin disabled for Alice via UI");
    await settlePlugins();
    assert(!server.pluginService.hasForUser(alice.id), "disabling immediately removes Alice's plugin context on the server");
    market = doc.querySelector(".plugin-market");
    click(buttonByText("为我的 AI 启用", market));
    await waitFor(() => state.plugins.items[0]?.installedForMe, 6000, "plugin enabled again for the uninstall test");
    await settlePlugins();
    assert(server.pluginService.hasForUser(alice.id), "second enable is immediately effective server-side");
  });

  await step("17. Admin uninstall hides the tool and clears opt-ins; reinstall, upload and delete work from the console", async () => {
    await openAdminPluginsAs("admin", "Admin#456", "UI Smoke Plugin Admin 2");
    let record = [...doc.querySelectorAll(".plugin-admin-record")].find((el) => el.textContent.includes("团队时钟"));
    assert(!!record, "installed team clock record is listed for the admin");
    assert(record.textContent.includes("1 人已启用"), "admin record reports the member enablement count");
    click(buttonByText("卸载", record));
    await waitFor(() => state.admin.plugins.stats.installed === 0 && state.admin.plugins.items.find((p) => p.slug === "ll-clock")?.installed === false, 6000, "plugin uninstalled via admin UI");
    await settlePlugins();
    assert(server.pluginService.marketplace(alice.id).plugins.length === 0, "uninstalled plugin is hidden from every member marketplace");
    assert(!server.pluginService.hasForUser(alice.id), "global uninstall clears Alice's enabled context");
    record = [...doc.querySelectorAll(".plugin-admin-record")].find((el) => el.textContent.includes("团队时钟"));
    assert(record.textContent.includes("已卸载"), "admin record reflects the uninstalled state");
    click(buttonByText("重新安装", record));
    await waitFor(() => state.admin.plugins.stats.installed === 1 && state.admin.plugins.items.some((p) => p.slug === "ll-clock" && p.installed), 6000, "plugin reinstalled through admin UI");
    await settlePlugins();
    assert(!server.pluginService.hasForUser(alice.id), "reinstall does not silently restore member opt-in");

    const bundlePath = path.join(dataDir, "ui-weekly-plugin.tgz");
    await Bun.Archive.write(bundlePath, {
      "lanlink-plugin.json": JSON.stringify({ id: "ui-weekly", name: "界面周报助手", version: "1.2.0", kind: "skill", category: "办公", description: "UI 冒烟测试上传的提示词技能", prompt: "UI_WEEKLY_PLUGIN_PROMPT：请将输入整理为周报，分为进展、风险、下周计划。" }),
      "README.md": "# UI weekly skill\n",
    });
    const fileInput = doc.querySelector('.plugin-upload-block input[type="file"]');
    assert(!!fileInput, "admin plugin console exposes a plugin package file input");
    const archiveFile = new win.File([fs.readFileSync(bundlePath)], "ui-weekly-plugin.tgz", { type: "application/gzip" });
    Object.defineProperty(fileInput, "files", { configurable: true, value: [archiveFile] });
    fileInput.dispatchEvent(new win.Event("change", { bubbles: true }));
    await waitFor(() => doc.querySelector(".plugin-upload-block").textContent.includes("ui-weekly-plugin.tgz"), 4000, "chosen upload filename is displayed");
    click(buttonByText("上传并安装", doc.querySelector(".plugin-upload-block")));
    await waitFor(() => state.admin.plugins.items.some((p) => p.slug === "ui-weekly" && p.installed), 8000, "uploaded prompt skill installed through admin UI");
    await settlePlugins();
    assert(state.admin.plugins.stats.installed === 2, "uploaded skill joins the installed server catalog");
    const marketAfterUpload = await api("/api/plugins/marketplace", "GET", undefined, state.token);
    assert(marketAfterUpload.plugins.length === 2 && marketAfterUpload.plugins.some((p) => p.slug === "ui-weekly"), "uploaded prompt skill becomes visible to members immediately");

    let uploadedRecord = [...doc.querySelectorAll(".plugin-admin-record")].find((el) => el.textContent.includes("界面周报助手"));
    assert(!!uploadedRecord, "uploaded plugin record is rendered in the admin console");
    click(buttonByText("卸载", uploadedRecord));
    await waitFor(() => state.admin.plugins.items.find((p) => p.slug === "ui-weekly")?.installed === false, 6000, "uploaded skill uninstalled via UI");
    await settlePlugins();
    uploadedRecord = [...doc.querySelectorAll(".plugin-admin-record")].find((el) => el.textContent.includes("界面周报助手"));
    assert(!!uploadedRecord && buttonByText("彻底删除", uploadedRecord), "uninstalled upload offers permanent deletion");
    click(buttonByText("彻底删除", uploadedRecord));
    await waitFor(() => !state.admin.plugins.items.some((p) => p.slug === "ui-weekly"), 6000, "uploaded skill deleted through UI");
    await settlePlugins();
    assert(!server.pluginService.marketplace(alice.id).plugins.some((p) => p.slug === "ui-weekly"), "deleted skill is no longer available to members");
  });

  await step("18. Member sees the final server state: only the reinstalled plugin remains, with opt-in cleared", async () => {
    await openPluginMarketAs("alice", "Alice#456", "UI Smoke Alice Final Plugin");
    assert(state.plugins.items.length === 1 && state.plugins.items[0].slug === "ll-clock", "member market matches exactly the server's installed plugin list");
    assert(state.plugins.items[0].installedForMe === false && state.plugins.enabledCount === 0, "uninstall cleared Alice's previous enablement");
    const market = doc.querySelector(".plugin-market");
    assert(market.textContent.includes("团队时钟") && !market.textContent.includes("界面周报助手"), "deleted upload is absent from the member market after relogin");
    assert(market.textContent.includes("仅服务端已安装"), "server-only trust marker remains visible after relogin");
  });

  const bridgeCalls = { selected: [], inputAllowed: [], input: [] };

  await step("19. Desktop bridge enables remote page, screen source selection and server-backed preferences", async () => {
    const sources = [
      { id: "screen:1", name: "主屏幕", displayId: "1", thumbnail: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", width: 1920, height: 1080, scaleFactor: 1, primary: true },
      { id: "screen:2", name: "扩展屏幕", displayId: "2", thumbnail: "", width: 1280, height: 720, scaleFactor: 1, primary: false },
    ];
    win.lanlinkDesktop = {
      platform: "win32",
      remoteDesktop: {
        supported: true,
        async listSources() { return { sources, selectedSourceId: "screen:1" }; },
        async selectSource(id) { bridgeCalls.selected.push(id); return { sourceId: id }; },
        setInputAllowed(id, allowed) { bridgeCalls.inputAllowed.push([id, allowed]); return true; },
        sendInput(id, event) { bridgeCalls.input.push({ id, event }); return true; },
        onSourcesChanged(cb) { bridgeCalls.sourcesChanged = cb; return () => {}; },
      },
    };
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout before remote UI test");
    await loginAs("alice", "Alice#456", "UI Smoke Alice Remote");
    await waitFor(() => state.wsStatus === "connected", 5000, "remote UI websocket connected");
    await waitFor(() => state.remote.connected === true && state.remote.capable === true, 8000, "capable desktop bridge registers with remote relay");
    const navRemote = [...doc.querySelectorAll(".nav-item")].find((b) => b.textContent.includes("远程"));
    assert(!!navRemote, "sidebar exposes the remote desktop tab");
    click(navRemote);
    await waitFor(() => state.tab === "remote" && !!doc.querySelector(".remote-page"), 5000, "remote desktop page rendered");
    await waitFor(() => state.remote.sources.length === 2, 5000, "screen sources loaded through the desktop bridge");
    assert(state.remote.devices.some((d) => d.deviceId === state.remote.deviceId && d.self && d.capable), "current capable device is registered with the server");
    assert(doc.querySelectorAll(".remote-source-card").length === 2, "both screen sources render as cards");
    assert(doc.querySelector(".remote-source-card.selected").textContent.includes("主屏幕"), "primary screen is selected initially");
    const secondSource = [...doc.querySelectorAll(".remote-source-card")].find((c) => c.textContent.includes("扩展屏幕"));
    click(secondSource);
    await waitFor(() => state.remote.selectedSourceId === "screen:2" && bridgeCalls.selected.includes("screen:2"), 3000, "selecting the extension screen reaches the desktop bridge");
    let prefs = [...doc.querySelectorAll(".remote-prefs input[type=checkbox]")];
    assert(prefs.length === 2 && !prefs[0].disabled && !prefs[1].disabled, "assist and control preferences are enabled for a capable client");
    prefs[0].checked = false; prefs[0].dispatchEvent(new win.Event("change", { bubbles: true }));
    await waitFor(() => state.remote.devices.find((d) => d.deviceId === state.remote.deviceId)?.allowAssist === false, 4000, "preference change reaches the server");
    prefs = [...doc.querySelectorAll(".remote-prefs input[type=checkbox]")];
    prefs[0].checked = true; prefs[0].dispatchEvent(new win.Event("change", { bubbles: true }));
    await waitFor(() => state.remote.devices.find((d) => d.deviceId === state.remote.deviceId)?.allowAssist === true, 4000, "preference restored");
    assert(!doc.querySelector(".remote-browser-note"), "web-only capability notice is hidden on the mock Windows desktop bridge");
  });

  await step("20. Member requests control from the UI; peer accepts; overlay input is gated and ending cleans up", async () => {
    const bobLogin = await api("/api/auth/login", "POST", { username: "bob", password: "Bob#12345", deviceName: "UI Smoke Bob Remote" });
    assert(typeof bobLogin.token === "string" && bobLogin.token.length > 20, "Bob has a separate logged-in remote session token");
    remoteUiSocket = (await connectRemoteUiTest(bobLogin.token)).ws;
    const bobRemote = { ws: remoteUiSocket };
    const inbox = []; const waiters = [];
    remoteUiSocket.addEventListener("message", (ev) => {
      if (typeof ev.data !== "string") return;
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      const i = waiters.findIndex((w) => w.pred(msg));
      if (i >= 0) { const w = waiters.splice(i, 1)[0]; clearTimeout(w.timer); w.resolve(msg); } else inbox.push(msg);
    });
    bobRemote.next = (pred, timeout = 5000, label = "remote websocket message") => {
      const fn = typeof pred === "string" ? (m) => m.type === pred : pred;
      const i = inbox.findIndex(fn);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((res, rej) => { const w = { pred: fn, resolve: res }; w.timer = setTimeout(() => { const j = waiters.indexOf(w); if (j >= 0) waiters.splice(j, 1); rej(new Error("TIMEOUT waiting for " + label)); }, timeout); waiters.push(w); });
    };
    bobRemote.send = (obj) => remoteUiSocket.send(JSON.stringify(obj));
    const bobDeviceId = "u" + bob.id + "_uismokebob01";
    bobRemote.send({ type: "remote:hello", deviceId: bobDeviceId, name: "Bob 的冒烟工作站", platform: "win32", appVersion: "1.4.0", capable: true });
    const welcome = await bobRemote.next("remote:welcome", 5000, "Bob remote welcome");
    assert(welcome.device.deviceId === bobDeviceId, "Bob desktop device registered over remote WebSocket");
    await waitFor(() => state.remote.devices.some((d) => d.deviceId === bobDeviceId && d.online && d.capable && !d.self), 6000, "Bob's online capable device appears in Alice UI");
    const bobCard = [...doc.querySelectorAll(".remote-device-card")].find((c) => c.textContent.includes("Bob 的冒烟工作站"));
    assert(!!bobCard, "Bob device card is rendered for Alice");
    const requestControlButton = buttonByText("请求控制", bobCard);
    assert(!!requestControlButton && !requestControlButton.disabled, "request control action enabled for an online capable peer");
    setValue(doc.querySelector("#remote-note"), "UI 冒烟远程协助");
    click(requestControlButton);
    const incoming = await bobRemote.next((m) => m.type === "remote:request:new" && m.request.requesterUserId === alice.id, 5000, "Bob receives remote request");
    const requestId = incoming.request.id;
    assert(incoming.request.requestedMode === "control" && incoming.request.note === "UI 冒烟远程协助", "request mode and note reach the peer");
    await waitFor(() => state.remote.pending.some((p) => p.id === requestId), 4000, "pending request shown in Alice UI");
    assert(doc.body.textContent.includes("等待对方确认") && doc.body.textContent.includes("UI 冒烟远程协助"), "pending panel shows the request and its note");
    bobRemote.send({ type: "remote:respond", id: requestId, accept: true, grantedMode: "control" });
    const started = await bobRemote.next((m) => m.type === "remote:session:started" && m.session.id === requestId, 5000, "Bob receives session started");
    assert(started.session.grantedMode === "control", "host grants control to Alice");
    await waitFor(() => state.remote.active.some((s) => s.id === requestId) && state.remote.overlaySessionId === requestId, 6000, "active remote session opens the control overlay");
    await waitFor(() => !!doc.querySelector(".remote-overlay"), 4000, "remote control overlay is rendered");
    let overlay = doc.querySelector(".remote-overlay");
    assert(overlay.textContent.includes("正在控制") && overlay.textContent.includes("Bob 李"), "overlay identifies control mode and peer");
    assert(overlay.textContent.includes("可控制"), "overlay shows the granted control mode");
    await waitFor(() => bridgeCalls.inputAllowed.some(([id, allowed]) => id === requestId && allowed === true), 4000, "desktop input gate opens for the active control session");
    let composition = new win.Event("compositionend", { bubbles: true });
    Object.defineProperty(composition, "data", { value: "远程文字" });
    doc.querySelector(".remote-ime-input").dispatchEvent(composition);
    const relayedIme = await bobRemote.next((m) => m.type === "remote:input" && m.id === requestId && m.event.kind === "text" && m.event.text === "远程文字", 4000, "relayed IME text for the active control session");
    assert(relayedIme.event.text === "远程文字", "controller IME text is relayed through the server to the target device");
    win.dispatchEvent(new win.KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true }));
    const relayedKey = await bobRemote.next((m) => m.type === "remote:input" && m.id === requestId && m.event.kind === "text" && m.event.text === "a", 4000, "relayed keyboard text");
    assert(relayedKey.event.text === "a", "controller keyboard text is relayed through the server to the target device");
    click(doc.querySelector('.remote-overlay-tool[title*="收起"]'));
    await waitFor(() => state.remote.overlaySessionId === null && !doc.querySelector(".remote-overlay"), 3000, "minimize closes the overlay but keeps the active session");
    assert(state.remote.active.some((s) => s.id === requestId), "session remains active after minimize");
    await waitFor(() => bridgeCalls.inputAllowed.some(([id, allowed]) => id === requestId && allowed === false), 3000, "minimize closes the controller input gate");
    click(buttonByText("打开远程窗口", doc.querySelector(".remote-session")));
    await waitFor(() => !!doc.querySelector(".remote-overlay"), 3000, "active session can be reopened from the page");
    composition = new win.Event("compositionend", { bubbles: true });
    Object.defineProperty(composition, "data", { value: "重开后仍可控制" });
    doc.querySelector(".remote-ime-input").dispatchEvent(composition);
    const relayedReopen = await bobRemote.next((m) => m.type === "remote:input" && m.id === requestId && m.event.text === "重开后仍可控制", 4000, "reopened overlay relayed text");
    assert(relayedReopen.event.kind === "text", "reopened overlay restores input and relays text to the target device");
    overlay = doc.querySelector(".remote-overlay");
    click(buttonByText("结束会话", overlay));
    const ended = await bobRemote.next((m) => m.type === "remote:session:ended" && m.session.id === requestId, 5000, "Bob receives session end");
    assert(ended.session.status === "ended", "remote session is ended on the server");
    await waitFor(() => !state.remote.active.some((s) => s.id === requestId) && !state.remote.overlaySessionId, 5000, "ended session is cleared from active list and overlay");
    await waitFor(() => state.remote.history.some((s) => s.id === requestId && s.status === "ended"), 4000, "ended session is recorded in recent history");
    assert(doc.body.textContent.includes("最近远程记录") && doc.querySelectorAll(".remote-history-row").length >= 1, "history list is rendered");
    await waitFor(() => bridgeCalls.inputAllowed.some(([id, allowed]) => id === requestId && allowed === false), 3000, "ending the session closes the input gate");

    bobRemote.send({ type: "remote:request", targetDeviceId: state.remote.deviceId, mode: "control", note: "请帮我查看打印机" });
    const created = await bobRemote.next((m) => m.type === "remote:request:created" && m.request.note === "请帮我查看打印机", 5000, "Bob request created");
    const rejectId = created.request.id;
    await waitFor(() => !!doc.querySelector(".remote-dialog-layer"), 4000, "incoming remote request dialog appears");
    const dialog = doc.querySelector(".remote-dialog-layer");
    assert(dialog.textContent.includes("请求控制你的电脑"), "dialog states the control request clearly");
    assert(dialog.textContent.includes("请帮我查看打印机"), "dialog shows the requester's note");
    assert(dialog.textContent.includes("拒绝") && dialog.textContent.includes("仅允许查看") && dialog.textContent.includes("允许控制"), "dialog offers reject, view-only and allow-control decisions");
    click(buttonByText("拒绝", dialog));
    await waitFor(() => !doc.querySelector(".remote-dialog-layer") && !state.remote.pending.some((p) => p.id === rejectId), 4000, "reject closes the dialog and clears pending");
    const rejected = await bobRemote.next((m) => m.type === "remote:request:update" && m.request.id === rejectId, 4000, "Bob receives rejection");
    assert(rejected.request.status === "rejected", "server records the rejection");
    await waitFor(() => state.remote.history.some((s) => s.id === rejectId && s.status === "rejected"), 4000, "rejected request enters history");

    bobRemote.send({ type: "remote:request", targetDeviceId: state.remote.deviceId, mode: "control", note: "只看屏幕即可" });
    const created2 = await bobRemote.next((m) => m.type === "remote:request:created" && m.request.note === "只看屏幕即可", 5000, "Bob second request created");
    const assistId = created2.request.id;
    await waitFor(() => !!doc.querySelector(".remote-dialog-layer") && state.remote.pending.some((p) => p.id === assistId), 4000, "second incoming dialog opens");
    click(buttonByText("仅允许查看", doc.querySelector(".remote-dialog-layer")));
    const started2 = await bobRemote.next((m) => m.type === "remote:session:started" && m.session.id === assistId, 5000, "Bob sees view-only session started");
    assert(started2.session.grantedMode === "assist", "view-only choice grants assist instead of control");
    assert(started2.session.requesterUserId === bob.id, "Bob remains the requesting user");
    await waitFor(() => state.remote.history.some((s) => s.id === assistId && s.status === "ended"), 5000, "headless host capture failure ends the view-only session");
    const endedRecord = state.remote.history.find((s) => s.id === assistId);
    assert(endedRecord && endedRecord.endReason === "capture_failed", "session ends explicitly with capture_failed when screen capture is unavailable");
    await waitFor(() => (state.remote.captureError || "").includes("当前客户端不支持屏幕共享"), 4000, "UI explains the capture failure");
    assert(!state.remote.active.some((s) => s.id === assistId) && !doc.querySelector(".remote-dialog-layer"), "no active or pending session remains after the capture failure");
    assert(doc.body.textContent.includes("共享失败"), "history labels the capture failure");
  });

  await step("21. Approval registration: applicant waits in review queue; admin approves through UI", async () => {
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout Alice before approval mode");
    await loginAs("admin", "Admin#456", "UI Smoke Approval Admin");
    ss.selectTab("admin");
    await waitFor(() => state.admin.loaded === true && !!doc.querySelector(".admin-view"), 6000, "admin view for registration policy");
    click([...doc.querySelectorAll(".admin-nav-item")].find((b) => b.textContent.includes("系统设置")));
    await waitFor(() => !!doc.querySelector(".registration-mode-cards"), 3000, "registration mode cards");
    const approval = doc.querySelector('.registration-mode-cards input[type="radio"][value="approval"]');
    approval.checked = true;
    approval.dispatchEvent(new win.Event("change", { bubbles: true }));
    submitForm(doc.querySelector(".admin-settings-card"));
    await waitFor(() => state.config.registrationMode === "approval" && state.admin.settings.registrationMode === "approval", 5000, "approval registration mode saved");
    assert(state.config.allowRegistration === false, "approval mode does not allow immediate registration");
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout admin after approval mode");
    const regTab = [...doc.querySelectorAll('.auth-tabs [role="tab"]')].find((b) => b.textContent.includes("注册"));
    assert(!!regTab, "login page exposes registration in approval mode");
    click(regTab);
    await waitFor(() => !!doc.querySelector("#reg-username"), 2000, "registration form opens");
    assert(doc.body.textContent.includes("提交注册申请"), "button explains that an application is submitted");
    setValue(doc.querySelector("#reg-username"), "dora");
    setValue(doc.querySelector("#reg-nickname"), "Dora 杜");
    setValue(doc.querySelector("#reg-password"), "Dora#12345");
    setValue(doc.querySelector("#reg-confirm"), "Dora#12345");
    submitForm(doc.querySelector("form.auth-form"));
    await waitFor(() => !!doc.querySelector(".login-pending") && !state.me, 5000, "pending registration status");
    assert(doc.body.textContent.includes("管理员审核通过后即可登录"), "applicant sees the pending-review message");
    click(buttonByText("返回登录", doc.querySelector(".login-pending")));
    await waitFor(() => !!doc.querySelector("#login-username"), 2000, "back to login after pending");
    setValue(doc.querySelector("#login-username"), "dora");
    setValue(doc.querySelector("#login-password"), "Dora#12345");
    submitForm(doc.querySelector("form.auth-form"));
    await waitFor(() => !!state.loginError, 4000, "pending account cannot log in yet");
    assert(!state.me, "pending applicant has no session before approval");
    await loginAs("admin", "Admin#456", "UI Smoke Approval Reviewer");
    ss.selectTab("admin");
    await waitFor(() => state.admin.loaded === true && !!doc.querySelector(".admin-view"), 6000, "admin view for registration review");
    click([...doc.querySelectorAll(".admin-nav-item")].find((b) => b.textContent.includes("成员管理")));
    await waitFor(() => [...doc.querySelectorAll(".admin-reg-row")].some((r) => r.textContent.includes("dora")), 6000, "pending registration row");
    const regRow = [...doc.querySelectorAll(".admin-reg-row")].find((r) => r.textContent.includes("dora"));
    assert(regRow.textContent.includes("Dora 杜") && regRow.textContent.includes("待审核"), "review queue shows applicant and status");
    setValue(doc.querySelector(".admin-reg-note input"), "欢迎加入，UI 审核通过");
    click(buttonByText("通过并创建账号", regRow));
    await waitFor(() => state.users.some((u) => u.username === "dora"), 6000, "approved applicant becomes a user");
    await waitFor(() => ![...doc.querySelectorAll(".admin-reg-row")].some((r) => r.textContent.includes("dora")), 5000, "approved request leaves pending queue");
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout admin after approval");
    await loginAs("dora", "Dora#12345", "UI Smoke Dora");
    assert(state.me.username === "dora" && state.me.role === "member", "approved applicant can log in");
  });

  await step("22. Admin labels a connected computer as an employee Agent with persona and skills", async () => {
    click(doc.querySelector('[aria-label="退出登录"]'));
    await waitFor(() => state.me === null && !!doc.querySelector("#login-username"), 5000, "logout Dora before employee setup");
    await loginAs("admin", "Admin#456", "UI Smoke Employee Admin");
    const hostRes = await api("/api/ai/hosts", "POST", { name: "运营电脑", platform: "win32", version: "1.5.0" }, state.token);
    employeeHostClient = await connectAiHost(hostRes.token);
    await employeeHostClient.next("host:welcome", 5000, "employee host welcome");
    ss.selectTab("admin");
    await waitFor(() => state.admin.loaded === true && !!doc.querySelector(".admin-view"), 6000, "admin view for employee host");
    click([...doc.querySelectorAll(".admin-nav-item")].find((b) => b.textContent.includes("AI 助手")));
    await waitFor(() => state.admin.ai.loaded === true && state.admin.ai.hosts.some((h) => h.id === hostRes.host.id && h.online), 6000, "connected host appears in admin AI panel");
    const hostRow = [...doc.querySelectorAll(".employee-host-row")].find((r) => r.textContent.includes("运营电脑"));
    assert(!!hostRow && hostRow.textContent.includes("在线"), "online registered computer is listed");
    click(buttonByText("设为员工 Agent", hostRow));
    await waitFor(() => !!doc.querySelector("#employee-name"), 2000, "employee Agent editor opens");
    setValue(doc.querySelector("#employee-name"), "销售助理·小陈");
    setValue(doc.querySelector("#employee-description"), "整理客户线索、起草跟进邮件、维护销售日报");
    setValue(doc.querySelector("#employee-persona"), "你是公司销售助理，汇报简洁，所有客户跟进都给出下一步行动与截止时间。");
    setValue(doc.querySelector("#employee-skills"), "客户跟进：先给摘要，再给正文；整理日报时使用 Markdown 表格；引用数字必须标注来源。");
    setValue(doc.querySelector("#employee-greeting"), "你好，我是销售助理小陈。");
    submitForm(doc.querySelector("#employee-name").closest("form"));
    await waitFor(() => state.admin.ai.hosts.some((h) => h.id === hostRes.host.id && h.employeeAgentId), 6000, "host is bound to a new employee Agent");
    const boundHost = state.admin.ai.hosts.find((h) => h.id === hostRes.host.id);
    const employeeAgent = state.admin.ai.agents.find((a) => a.id === boundHost.employeeAgentId);
    assert(boundHost.employeeName === "销售助理·小陈" && !!employeeAgent, "bound employee name and agent are returned");
    assert(employeeAgent.persona.includes("销售助理") && employeeAgent.skills.includes("客户跟进") && employeeAgent.skills.includes("Markdown"), "employee persona and skills are saved");
    await waitFor(() => state.users.some((u) => u.username === employeeAgent.username && u.isAgent && u.nickname === "销售助理·小陈"), 5000, "employee Agent appears in the company directory");
    await waitFor(() => !doc.querySelector("#employee-name"), 5000, "employee editor closes after binding");
    assert(doc.querySelector(".employee-host-row.bound")?.textContent.includes("员工 Agent"), "host row shows employee binding");
  });

  await step("23. Admin configures FRP public endpoint through UI without leaking its token", async () => {
    click([...doc.querySelectorAll(".admin-nav-item")].find((b) => b.textContent.includes("公网接入")));
    await waitFor(() => !!doc.querySelector(".frp-admin-section") && !!doc.querySelector("#frp-server-addr"), 5000, "FRP admin panel rendered");
    setValue(doc.querySelector("#frp-server-addr"), "203.0.113.20");
    setValue(doc.querySelector("#frp-server-port"), "7000");
    setValue(doc.querySelector("#frp-remote-port"), "3210");
    setValue(doc.querySelector("#frp-auth-token"), "smoke-frp-secret");
    submitForm(doc.querySelector(".frp-config-card"));
    await waitFor(() => !!doc.querySelector(".frp-public-url") && doc.querySelector(".frp-public-url").textContent.includes("http://203.0.113.20:3210"), 5000, "FRP public URL derived and rendered");
    assert(!doc.body.innerHTML.includes("smoke-frp-secret"), "FRP auth token is not echoed after saving");
    const frpStatus = await api("/api/admin/frp", "GET", undefined, state.token);
    assert(frpStatus.config.serverAddr === "203.0.113.20" && frpStatus.config.remotePort === 3210, "FRP endpoint settings persisted");
    assert(frpStatus.config.hasToken === true && frpStatus.config.enabled === false, "FRP token is stored write-only and tunnel stays stopped");
    assert(frpStatus.publicUrl === "http://203.0.113.20:3210", "server derives the public IPv4 URL used by remote clients");
    assert(doc.querySelector(".frp-help-card")?.textContent.includes("frps.toml"), "FRP panel includes frps setup guidance");
  });

  await step("24. Admin defines custom positions and assigns them to a human manager and the employee Agent", async () => {
    click([...doc.querySelectorAll(".admin-nav-item")].find((b) => b.textContent.includes("职位等级")));
    await waitFor(() => !!doc.querySelector(".pos-form-panel") && state.admin.positions.length === 0, 5000, "positions panel rendered");
    let posForm = doc.querySelector(".pos-form-panel form");
    setValue(posForm.querySelector('input[maxlength="30"]'), "董事长");
    setValue(posForm.querySelector('input[type="number"]'), "100");
    submitForm(posForm);
    await waitFor(() => state.admin.positions.some((p) => p.name === "董事长" && p.rank === 100 && p.canManage === true), 5000, "chairman position created");
    posForm = doc.querySelector(".pos-form-panel form");
    setValue(posForm.querySelector('input[maxlength="30"]'), "员工");
    setValue(posForm.querySelector('input[type="number"]'), "10");
    const manageToggle = posForm.querySelector('.pos-toggle input[type="checkbox"]');
    manageToggle.checked = false;
    manageToggle.dispatchEvent(new win.Event("change", { bubbles: true }));
    submitForm(posForm);
    await waitFor(() => state.admin.positions.length === 2 && state.admin.positions.some((p) => p.name === "员工" && p.rank === 10 && p.canManage === false), 5000, "staff position created");
    const chairman = state.admin.positions.find((p) => p.name === "董事长");
    const staff = state.admin.positions.find((p) => p.name === "员工");
    const adminRow = [...doc.querySelectorAll(".pos-member-row")].find((r) => r.textContent.includes("@admin"));
    assert(!!adminRow, "admin appears in the position assignment list");
    selectOption(adminRow.querySelector(".pos-select"), String(chairman.id));
    await waitFor(() => state.users.find((u) => u.username === "admin")?.positionName === "董事长", 5000, "human manager position assigned");
    const agentUser = state.users.find((u) => u.isAgent && u.nickname === "销售助理·小陈");
    assert(!!agentUser, "employee Agent is present in the assignment list");
    const agentRow = [...doc.querySelectorAll(".pos-member-row")].find((r) => r.textContent.includes("@" + agentUser.username));
    assert(!!agentRow && agentRow.textContent.includes("员工 Agent"), "employee Agent row is clearly labelled");
    selectOption(agentRow.querySelector(".pos-select"), String(staff.id));
    await waitFor(() => state.users.find((u) => u.id === agentUser.id)?.positionName === "员工", 5000, "employee Agent position assigned");
    await waitFor(() => state.admin.positions.find((p) => p.id === chairman.id)?.memberCount === 1 && state.admin.positions.find((p) => p.id === staff.id)?.memberCount === 1, 3000, "position member counts reflect assignments");
    assert(doc.body.textContent.includes("董事长") && doc.body.textContent.includes("员工 Agent"), "custom ranks and agent tag are rendered");
  });

  await step("25. Manager sees employee Agent thinking/work live and dispatches a new task from the workbench", async () => {
    ss.selectTab("work");
    await waitFor(() => !!doc.querySelector(".work-view") && state.org.loaded && state.org.agents.length === 1, 6000, "agent workbench loaded");
    await waitFor(() => doc.querySelectorAll(".work-agent-card").length === 1, 3000, "manageable employee card rendered");
    const orgAgent = state.org.agents[0];
    assert(orgAgent.canManage === true && orgAgent.position?.name === "员工", "workbench exposes the assigned position and management permission");
    assert(doc.querySelector(".work-agent-card").textContent.includes("员工"), "workbench card shows the employee position");
    await waitFor(() => !!doc.querySelector("#agent-work-dispatch"), 3000, "work dispatch form rendered");
    setValue(doc.querySelector("#agent-work-dispatch"), "请整理今日客户跟进并给出下一步行动");
    submitForm(doc.querySelector(".work-dispatch"));
    const job = await employeeHostClient.next("host:run", 5000, "workbench dispatch host:run");
    assert(String(job.job?.prompt).includes("请整理今日客户跟进并给出下一步行动"), "workbench dispatch reaches the bound employee computer");
    employeeHostClient.send({ type: "host:progress", runId: job.runId, item: { kind: "thinking", content: "先核对今日客户跟进清单，再整理优先级。" } });
    await waitFor(() => [...doc.querySelectorAll(".work-event.thinking")].some((e) => e.textContent.includes("先核对今日客户跟进清单")), 6000, "thinking stream appears in manager workbench");
    employeeHostClient.send({ type: "host:progress", runId: job.runId, item: { kind: "tool_call", content: "读取今日客户跟进记录" } });
    employeeHostClient.send({ type: "host:progress", runId: job.runId, item: { kind: "tool_result", content: "共找到 3 条客户跟进记录" } });
    await waitFor(() => [...doc.querySelectorAll(".work-event.tool_call")].some((e) => e.textContent.includes("读取今日客户跟进记录")) && [...doc.querySelectorAll(".work-event.tool_result")].some((e) => e.textContent.includes("共找到 3 条客户跟进记录")), 6000, "tool call and tool result appear in workbench");
    employeeHostClient.send({ type: "host:result", runId: job.runId, ok: true, result: { finalResponse: "今日已跟进 3 位客户，下一步：明天上午回访高意向客户。", dshSessionId: "ui-smoke-v18-session" } });
    await waitFor(() => doc.querySelector(".work-run-state.done") && [...doc.querySelectorAll(".work-event.text")].some((e) => e.textContent.includes("今日已跟进 3 位客户")), 7000, "final work result appears in workbench");
    assert([...doc.querySelectorAll(".work-event.status")].some((e) => e.textContent.includes("任务完成")), "completion status is recorded in work log");
    assert(doc.querySelector(".work-filters") && doc.querySelectorAll(".work-filter").length >= 5, "work log exposes kind filters");
  });

  await step("26. Admin checks, installs and rolls back a DSH runtime upgrade through the upgrade panel", async () => {
    const upgrade = server.dshUpgradeService;
    const prevFetch = upgrade.fetchImpl;
    const prevSpawn = upgrade.spawnImpl;
    const prevRuntimeDir = process.env.LANLINK_DSH_RUNTIME_DIR;
    process.env.LANLINK_DSH_RUNTIME_DIR = path.join(ROOT, "runtime", "build");
    upgrade.fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ version: "0.4.0-rc.1" }) });
    upgrade.spawnImpl = (_command, args) => {
      const prefix = args[args.indexOf("--prefix") + 1];
      const pkg = path.join(prefix, "node_modules", "@deepseek-ai", "dsh");
      fs.mkdirSync(path.join(pkg, "lib"), { recursive: true });
      fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.4.0-rc.1" }), "utf8");
      fs.writeFileSync(path.join(pkg, "lib", "bin.js"), "// ui smoke stub\n", "utf8");
      const child = new EventEmitter();
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
      setTimeout(() => child.emit("close", 0), 20);
      return child;
    };
    try {
      ss.selectTab("admin");
      await waitFor(() => state.admin.loaded === true && !!doc.querySelector(".admin-view"), 5000, "admin view for DSH upgrade");
      click([...doc.querySelectorAll(".admin-nav-item")].find((b) => b.textContent.includes("DSH 升级")));
      await waitFor(() => state.admin.dshUpgrade.loaded === true && !!doc.querySelector(".dsh-cards"), 6000, "DSH upgrade panel loaded");
      assert(state.admin.dshUpgrade.status.current === "0.3.0-rc.4" && state.admin.dshUpgrade.status.source === "bundled", "bundled DSH runtime is shown as current");
      assert(doc.querySelector(".dsh-cards").textContent.includes("0.3.0-rc.4") && doc.body.textContent.includes("检查更新"), "current runtime version and update controls are rendered");
      click(buttonByText("检查更新"));
      await waitFor(() => state.admin.dshUpgrade.status.latest === "0.4.0-rc.1" && state.admin.dshUpgrade.status.updateAvailable === true, 5000, "DSH update check returns latest version");
      await waitFor(() => !!doc.querySelector(".dsh-banner.update") && doc.querySelector(".dsh-banner.update").textContent.includes("0.4.0-rc.1"), 3000, "update available banner rendered");
      click(buttonByText("安装 0.4.0-rc.1"));
      await waitFor(() => state.admin.dshUpgrade.status?.source === "custom" && state.admin.dshUpgrade.status?.current === "0.4.0-rc.1", 9000, "DSH upgrade completes and activates");
      assert(state.admin.dshUpgrade.status.job?.status === "done" && state.admin.dshUpgrade.status.job?.stage === "done", "upgrade job reports done");
      await waitFor(() => !!doc.querySelector(".dsh-job-summary.done") && doc.querySelector(".dsh-job-summary.done").textContent.includes("升级完成"), 4000, "upgrade completion is rendered");
      assert(state.admin.dshUpgrade.status.canRollback === true && state.admin.dshUpgrade.status.rollbackVersion === "0.3.0-rc.4", "rollback target is the previous bundled version");
      click(buttonByText("回滚到 0.3.0-rc.4"));
      await waitFor(() => state.admin.dshUpgrade.status.source === "bundled" && state.admin.dshUpgrade.status.current === "0.3.0-rc.4", 5000, "DSH rollback restores bundled runtime");
      assert(state.admin.dshUpgrade.status.canRollback === false, "rollback clears previous state");
    } finally {
      upgrade.fetchImpl = prevFetch;
      upgrade.spawnImpl = prevSpawn;
      if (prevRuntimeDir === undefined) delete process.env.LANLINK_DSH_RUNTIME_DIR; else process.env.LANLINK_DSH_RUNTIME_DIR = prevRuntimeDir;
    }
  });

  assert(errors.length === 0, "no Vue/app console.error calls during UI flow (got " + errors.length + ")");
  console.log("\nUI SMOKE PASSED: " + results.length + " steps");
  for (const s of results) console.log("  ✓ " + s);
} catch (err) {
  console.error("\nUI SMOKE FAILED:", err && err.stack || err);
  console.error("State:", JSON.stringify({ me: state && state.me && state.me.username, tab: state && state.tab, activeId: state && state.activeId, detail: state && state.activeDetail && state.activeDetail.type, loading: state && state.loadingConversation, toasts: state && state.toasts.map((t) => t.message), convs: state && state.conversations.map((c) => ({ id: c.id, type: c.type, name: c.name, peer: c.peer && c.peer.username })) }));
  process.exitCode = 1;
} finally {
  try { aiHostSocket?.close(); } catch {}
  try { remoteUiSocket?.close(); } catch {}
  try { await server.stop(); } catch {}
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  await sleep(100);
  process.exit(process.exitCode || 0);
}
