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
import { createLanLinkServer } from "../server/src/app.mjs";

const ROOT = path.resolve(import.meta.dir, "..");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lanlink-ui-smoke-"));
const server = await createLanLinkServer({
  dataDir, port: 0, hostname: "127.0.0.1", quiet: true,
  adminPassword: "Admin#123", webDir: path.join(ROOT, "web", "dist"),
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
    const regToggle = [...card.querySelectorAll(".setting-toggle")].find((l) => l.textContent.includes("开放注册"));
    const regCheck = regToggle.querySelector('input[type="checkbox"]');
    regCheck.checked = true;
    regCheck.dispatchEvent(new win.Event("change", { bubbles: true }));
    submitForm(card);
    await waitFor(() => state.config.siteName === "邻语 LANLink 测试" && state.config.mode === "community" && state.config.allowRegistration === true, 5000, "settings saved");
    assert(doc.title.includes("邻语 LANLink 测试"), "site name title updates after save");
    assert(!!state.admin.settings && state.admin.settings.allowRegistration === true, "admin settings state updated");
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
    assert(state.users.some((u) => u.username === "alice"), "directory state includes newly created alice");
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

  assert(errors.length === 0, "no Vue/app console.error calls during UI flow (got " + errors.length + ")");
  console.log("\nUI SMOKE PASSED: " + results.length + " steps");
  for (const s of results) console.log("  ✓ " + s);
} catch (err) {
  console.error("\nUI SMOKE FAILED:", err && err.stack || err);
  console.error("State:", JSON.stringify({ me: state && state.me && state.me.username, tab: state && state.tab, activeId: state && state.activeId, detail: state && state.activeDetail && state.activeDetail.type, loading: state && state.loadingConversation, toasts: state && state.toasts.map((t) => t.message), convs: state && state.conversations.map((c) => ({ id: c.id, type: c.type, name: c.name, peer: c.peer && c.peer.username })) }));
  process.exitCode = 1;
} finally {
  try { await server.stop(); } catch {}
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  await sleep(100);
  process.exit(process.exitCode || 0);
}
