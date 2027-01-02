import { reactive, shallowRef } from "vue";
import { api, setToken, getToken } from "../utils/http.js";
import { playPing, showDesktopNotification, unlockAudio } from "../utils/notify.js";
import { sortConversations, msgPreview, conversationPreview, fmtClock } from "../utils/format.js";

function emptyRemoteState() {
  return {
    connected: false, status: "offline", error: "",
    deviceId: "", deviceName: "", platform: "", capable: false, canShare: false, isMobile: false,
    devices: [], pending: [], active: [], history: [],
    sources: [], selectedSourceId: "", sourcesLoading: false, captureError: "",
    requestBusy: false, respondingId: null, overlaySessionId: null, sharing: false,
  };
}

export const state = reactive({
  token: getToken(),
  me: null,
  config: { siteName: "邻语 LANLink", mode: "enterprise", registrationMode: "closed", allowRegistration: false, allowUserCreateGroup: true, friendOnlyGroupMembers: false, maxUploadMb: 50, version: "" },
  booted: false,
  bootError: "",
  loginBusy: false,
  loginError: "",
  loginNotice: "",
  conversations: [],
  activeId: null,
  activeDetail: null,
  members: [],
  messages: [],
  hasMoreBefore: false,
  hasMoreAfter: false,
  loadingConversation: false,
  loadingOlder: false,
  users: [],
  departments: [],
  update: { loaded:false, checking:false, notice:null, status:null, desktop:null, error:"", busy:false },
  friends: { friends: [], incoming: [], outgoing: [] },
  tab: "chats",
  online: {},
  wsStatus: "offline",
  ai: { loaded: false, loading: false, status: null, error: "", desktopHosts: [], runs: {}, workTick: 0 },
  plugins: { loaded: false, loading: false, items: [], enabledCount: 0 },
  org: { loaded: false, loading: false, agents: [], positions: [] },
  admin: { loaded: false, sub: "overview", settings: null, groups: [], loading: false, positions: [], ai: { loaded: false, loading: false, settings: null, agents: [], hosts: [], companyKey: null, providers: [], upstreamLogs: [], companyModel: null }, plugins: { loaded: false, loading: false, items: [], catalog: [], stats: { total: 0, installed: 0, userInstalls: 0 }, moliUpdate: null }, dshUpgrade: { loaded: false, loading: false, status: null } },
  ui: { profileOpen: false, profileTab: "profile", newChatOpen: false, newChatMode: "direct", userCard: null, groupInfoOpen: false, mobileChat: false, lightbox: null, filePreview: null, highlightId: null, replyTo: null },
  toasts: [],
  isNearBottom: true,
  forceLogout: "",
  call: null,
  remote: emptyRemoteState(),
});

export const localStream = shallowRef(null);
export const remoteStream = shallowRef(null);

let ws = null;
let reconnectTimer = null;
let pingTimer = null;
let reconnectAttempts = 0;
let helloCount = 0;
let activeSeq = 0;
let toastSeq = 0;
let readTimer = null;
let pc = null;
let pendingIce = [];
let rws = null;
let rReconnectTimer = null;
let rReconnectAttempts = 0;
let rSeq = 0;
let remoteLastFrame = null;
const remoteFrameHandlers = new Set();
let hostCapture = null;
let hostCaptureStarting = false;
let hostGateIds = new Set();
let controllerGateId = null;
let remoteBridgeBound = false;

export function toast(message, type = "info", duration = 3600) {
  const id = ++toastSeq;
  state.toasts.push({ id, message, type });
  setTimeout(() => dismissToast(id), duration);
}
export function dismissToast(id) {
  const i = state.toasts.findIndex((t) => t.id === id);
  if (i >= 0) state.toasts.splice(i, 1);
}
export function isOnline(userId) { return !!state.online[userId]; }
export function userById(id) { return state.users.find((u) => u.id === id) || null; }

function applyPresence(userId, online, lastSeenAt) {
  if (online) state.online[userId] = true; else delete state.online[userId];
  const u = state.users.find((x) => x.id === userId);
  if (u) { u.online = !!online; if (lastSeenAt) u.lastSeenAt = lastSeenAt; }
  for (const c of state.conversations) {
    if (c.peer && c.peer.id === userId) { c.peer.online = !!online; if (lastSeenAt) c.peer.lastSeenAt = lastSeenAt; }
  }
  if (state.activeDetail && state.activeDetail.peer && state.activeDetail.peer.id === userId) {
    state.activeDetail.peer.online = !!online; if (lastSeenAt) state.activeDetail.peer.lastSeenAt = lastSeenAt;
  }
}
function setOnlineFromHello(ids) {
  for (const key of Object.keys(state.online)) delete state.online[key];
  for (const id of ids || []) state.online[id] = true;
}

export async function loadConversations() {
  const res = await api("/api/conversations");
  state.conversations = res.conversations;
  sortConversations(state.conversations);
}
export async function loadDirectory() {
  const org = await api("/api/org");
  state.departments = org.departments || [];
  state.users = org.users || [];
  for (const u of state.users) { if (u.online) state.online[u.id] = true; }
}
export async function loadFriends() {
  state.friends = await api("/api/friends");
}
export async function refreshMe() {
  try { const res = await api("/api/me"); state.me = res.user; return res.user; }
  catch (err) { if (err.status === 401 || err.status === 403) handleForceLogout(err.message || "登录状态已失效"); throw err; }
}
export async function loadAdmin() {
  if (!state.me || state.me.role !== "admin") return;
  state.admin.loading = true;
  try {
    const [settings, groups] = await Promise.all([api("/api/admin/settings"), api("/api/admin/groups")]);
    state.admin.settings = settings;
    state.admin.groups = groups.groups || [];
    state.admin.loaded = true;
  } catch (err) { toast(err.message || "加载管理后台失败", "error"); }
  finally { state.admin.loading = false; }
}
function applyAdminPluginList(data) {
  state.admin.plugins.items = data.plugins || [];
  state.admin.plugins.catalog = data.catalog || [];
  state.admin.plugins.stats = data.stats || { total: 0, installed: 0, userInstalls: 0 };
  if (data.moliUpdate) state.admin.plugins.moliUpdate = data.moliUpdate;
  state.admin.plugins.loaded = true;
  return data;
}
export async function loadAdminPlugins() {
  if (!state.me || state.me.role !== "admin") return;
  state.admin.plugins.loading = true;
  try { applyAdminPluginList(await api("/api/admin/plugins")); }
  catch (err) { toast(err.message || "加载服务端插件失败", "error"); }
  finally { state.admin.plugins.loading = false; }
}
export async function loadMarketplace() {
  state.plugins.loading = true;
  try {
    const data = await api("/api/plugins/marketplace");
    state.plugins.items = data.plugins || [];
    state.plugins.enabledCount = data.enabledCount || 0;
    state.plugins.loaded = true;
  } catch (err) { toast(err.message || "加载插件市场失败", "error"); }
  finally { state.plugins.loading = false; }
}
export async function setMyPluginEnabled(pluginId, enabled) {
  const data = await api("/api/plugins/" + encodeURIComponent(pluginId) + "/install", { method: enabled ? "POST" : "DELETE" });
  state.plugins.items = data.plugins || [];
  state.plugins.enabledCount = data.enabledCount || 0;
  state.plugins.loaded = true;
  return data;
}
export async function adminPluginAction(pluginId, action = "uninstall") {
  const base = "/api/admin/plugins/" + encodeURIComponent(pluginId);
  const isDelete = action === "delete";
  return applyAdminPluginList(await api(isDelete ? base : base + "/" + action, { method: isDelete ? "DELETE" : "POST" }));
}
export async function installBuiltinPlugin(key) {
  return applyAdminPluginList(await api("/api/admin/plugins/install", { method: "POST", json: { key } }));
}
export async function adminMoliUpdateAction(action, expectedVersion) {
  const opts = { method: "POST" };
  if (action === "upgrade") opts.json = { expectedVersion: String(expectedVersion || "") };
  try {
    await api("/api/admin/plugins/moli/" + action, opts);
    return applyAdminPluginList(await api("/api/admin/plugins"));
  } catch (err) {
    // A failed check/upgrade returns a structured error; reload the admin list so
    // the Moli card can also show the persisted lastError even after a page reload.
    try { applyAdminPluginList(await api("/api/admin/plugins")); } catch {}
    throw err;
  }
}
export async function uploadAdminPlugin(file) {
  // Send raw bytes instead of the File object: some embedded WebViews and test DOMs
  // cannot hand a File directly to fetch, while ArrayBuffer is universally supported.
  const buffer = await file.arrayBuffer();
  const data = await api("/api/admin/plugins/upload", {
    method: "POST", body: buffer,
    headers: { "X-File-Name": encodeURIComponent(file.name || "plugin.tgz") },
  });
  return applyAdminPluginList(data);
}
export function selectTab(tab) {
  state.tab = tab;
  state.ui.mobileChat = false;
  if (tab === "admin") loadAdmin();
}

export async function openConversation(id) {
  if (!id) return;
  state.tab = "chats";
  state.ui.mobileChat = true;
  if (state.activeId === id && state.activeDetail && !state.loadingConversation) return;
  const seq = ++activeSeq;
  state.activeId = id;
  state.activeDetail = null;
  state.members = [];
  state.messages = [];
  state.hasMoreBefore = false; state.hasMoreAfter = false;
  state.loadingConversation = true;
  state.isNearBottom = true;
  state.ui.groupInfoOpen = false;
  try {
    const [detail, msgs] = await Promise.all([
      api("/api/conversations/" + id),
      api("/api/conversations/" + id + "/messages?limit=50"),
    ]);
    if (seq !== activeSeq) return;
    state.activeDetail = detail.conversation;
    if (detail.aiRun) state.ai.runs[id] = detail.aiRun; else delete state.ai.runs[id];
    state.members = detail.members;
    state.messages = msgs.messages;
    state.hasMoreBefore = !!msgs.hasMoreBefore;
    state.hasMoreAfter = !!msgs.hasMoreAfter;
    const conv = state.conversations.find((c) => c.id === id);
    if (conv) { conv.unread = 0; upsertConversation(detail.conversation); }
    await markRead(id);
  } catch (err) {
    if (seq === activeSeq) {
      state.activeId = null; state.activeDetail = null; state.messages = []; state.members = [];
      toast(err.message || "无法打开会话", "error");
    }
  } finally { if (seq === activeSeq) state.loadingConversation = false; }
}
export function closeMobileChat() { state.ui.mobileChat = false; }

export function upsertConversation(conv) {
  if (!conv) return;
  const idx = state.conversations.findIndex((c) => c.id === conv.id);
  if (idx >= 0) state.conversations[idx] = conv; else state.conversations.push(conv);
  sortConversations(state.conversations);
}
export async function refreshConversation(convId) {
  if (!convId) return;
  try {
    const detail = await api("/api/conversations/" + convId);
    upsertConversation(detail.conversation);
    if (state.activeId === convId) {
      state.activeDetail = detail.conversation;
      if (detail.aiRun) state.ai.runs[convId] = detail.aiRun;
      state.members = detail.members;
      recomputeReadCounts();
    }
  } catch (err) {
    if (err.status === 403 || err.status === 404) {
      state.conversations = state.conversations.filter((c) => c.id !== convId);
      if (state.activeId === convId) { state.activeId = null; state.activeDetail = null; state.messages = []; state.members = []; state.ui.mobileChat = false; }
    }
  }
}
function recomputeReadCounts() {
  if (!state.members.length) return;
  for (const msg of state.messages) {
    if (msg.senderId == null) { msg.readCount = 0; continue; }
    let count = 0;
    for (const m of state.members) if (m.id !== msg.senderId && (m.lastReadId || 0) >= msg.id) count++;
    msg.readCount = count;
  }
}
function upsertMessage(message) {
  if (!message || state.activeId !== message.conversationId) return false;
  const idx = state.messages.findIndex((m) => m.id === message.id);
  if (idx >= 0) { state.messages[idx] = message; return false; }
  const last = state.messages[state.messages.length - 1];
  if (last && message.id < last.id) { state.messages.push(message); state.messages.sort((a, b) => a.id - b.id); }
  else state.messages.push(message);
  return true;
}
function applyMessageToConversation(message) {
  const conv = state.conversations.find((c) => c.id === message.conversationId);
  if (!conv) { loadConversations().catch(() => {}); return; }
  if (!conv.lastMessage || message.id >= conv.lastMessage.id) {
    conv.lastMessage = message;
    conv.lastActivityAt = message.createdAt;
    conv.updatedAt = message.createdAt;
  }
  if (message.senderId === state.me?.id) conv.lastReadId = Math.max(conv.lastReadId || 0, message.id);
  sortConversations(state.conversations);
}
function scheduleMarkRead(convId) {
  if (readTimer) clearTimeout(readTimer);
  readTimer = setTimeout(() => { readTimer = null; markRead(convId); }, 80);
}
export async function markRead(convId = state.activeId) {
  if (!convId || !state.token) return;
  try {
    const res = await api("/api/conversations/" + convId + "/read", { method: "POST" });
    const conv = state.conversations.find((c) => c.id === convId);
    if (conv) { conv.unread = 0; conv.lastReadId = Math.max(conv.lastReadId || 0, res.lastReadId); }
    if (state.activeId === convId) {
      const me = state.members.find((m) => m.id === state.me.id);
      if (me) me.lastReadId = Math.max(me.lastReadId || 0, res.lastReadId);
    }
  } catch {}
}
export function setNearBottom(value) {
  state.isNearBottom = value;
  if (value && state.activeId) {
    const conv = state.conversations.find((c) => c.id === state.activeId);
    if (conv && conv.unread > 0) markRead(state.activeId);
  }
}

export async function loadOlderMessages() {
  if (state.loadingOlder || !state.hasMoreBefore || !state.activeId || !state.messages.length) return null;
  state.loadingOlder = true;
  const convId = state.activeId; const first = state.messages[0];
  try {
    const res = await api("/api/conversations/" + convId + "/messages?before=" + first.id + "&limit=50");
    if (state.activeId !== convId) return null;
    state.messages = res.messages.concat(state.messages);
    state.hasMoreBefore = !!res.hasMoreBefore;
    return { count: res.messages.length };
  } catch (err) { toast(err.message || "加载历史消息失败", "error"); return null; }
  finally { state.loadingOlder = false; }
}
export async function loadAround(messageId) {
  const convId = state.activeId; if (!convId) return null;
  try {
    const res = await api("/api/conversations/" + convId + "/messages?around=" + messageId + "&limit=60");
    if (state.activeId !== convId) return null;
    state.messages = res.messages;
    state.hasMoreBefore = !!res.hasMoreBefore; state.hasMoreAfter = !!res.hasMoreAfter;
    return res;
  } catch (err) { toast(err.message || "加载消息失败", "error"); return null; }
}
export async function loadLatestMessages() {
  const convId = state.activeId; if (!convId) return null;
  try {
    const res = await api("/api/conversations/" + convId + "/messages?limit=50");
    if (state.activeId !== convId) return null;
    state.messages = res.messages;
    state.hasMoreBefore = !!res.hasMoreBefore;
    state.hasMoreAfter = !!res.hasMoreAfter;
    state.isNearBottom = true;
    await markRead(convId);
    return res;
  } catch (err) { toast(err.message || "加载最新消息失败", "error"); return null; }
}

export async function searchMessages(query) {
  if (!state.activeId) return [];
  const res = await api("/api/conversations/" + state.activeId + "/messages?search=" + encodeURIComponent(query));
  return res.messages || [];
}
export async function sendMessage(payload) {
  if (!state.activeId) throw new Error("没有活动会话");
  const res = await api("/api/conversations/" + state.activeId + "/messages", { method: "POST", json: payload });
  const message = res.message;
  state.isNearBottom = true;
  upsertMessage(message);
  applyMessageToConversation(message);
  const conv = state.conversations.find((c) => c.id === message.conversationId);
  if (conv) { conv.unread = 0; conv.lastReadId = Math.max(conv.lastReadId || 0, message.id); }
  return message;
}
export async function revokeMessage(messageId) {
  const res = await api("/api/messages/" + messageId + "/revoke", { method: "POST" });
  upsertMessage(res.message);
  const conv = state.conversations.find((c) => c.id === res.message.conversationId);
  if (conv && conv.lastMessage && conv.lastMessage.id === res.message.id) conv.lastMessage = res.message;
  return res.message;
}

export async function updateConversation(convId, patch) {
  const res = await api("/api/conversations/" + convId, { method: "PUT", json: patch });
  upsertConversation(res.conversation);
  if (state.activeId === convId) { state.activeDetail = res.conversation; await refreshConversation(convId); }
  return res.conversation;
}
export async function inviteMembers(convId, userIds) {
  const res = await api("/api/conversations/" + convId + "/members", { method: "POST", json: { userIds } });
  await refreshConversation(convId);
  return res;
}
export async function removeMember(convId, userId) {
  await api("/api/conversations/" + convId + "/members/" + userId, { method: "DELETE" });
  if (userId === state.me.id) {
    state.conversations = state.conversations.filter((c) => c.id !== convId);
    if (state.activeId === convId) { state.activeId = null; state.activeDetail = null; state.messages = []; state.members = []; state.ui.groupInfoOpen = false; state.ui.mobileChat = false; }
  } else await refreshConversation(convId);
}
export async function setMemberRole(convId, userId, role) {
  await api("/api/conversations/" + convId + "/members/" + userId + "/role", { method: "PUT", json: { role } });
  await refreshConversation(convId);
}
export async function muteMember(convId, userId, minutes) {
  await api("/api/conversations/" + convId + "/members/" + userId + "/mute", { method: "PUT", json: { minutes } });
  await refreshConversation(convId);
}
export async function disbandGroup(convId) {
  await api("/api/conversations/" + convId, { method: "DELETE" });
  state.conversations = state.conversations.filter((c) => c.id !== convId);
  if (state.activeId === convId) { state.activeId = null; state.activeDetail = null; state.messages = []; state.members = []; state.ui.groupInfoOpen = false; state.ui.mobileChat = false; }
}
export async function setConversationSettings(convId, patch) {
  const res = await api("/api/conversations/" + convId + "/settings", { method: "PUT", json: patch });
  upsertConversation(res.conversation);
  return res.conversation;
}
export async function startDirect(userId) {
  try {
    const res = await api("/api/conversations/direct", { method: "POST", json: { userId } });
    upsertConversation(res.conversation);
    state.ui.newChatOpen = false; state.ui.userCard = null;
    await openConversation(res.conversation.id);
    return res.conversation;
  } catch (err) { toast(err.message || "无法发起私聊", "error"); return null; }
}
export async function createGroup(name, memberIds) {
  const res = await api("/api/conversations/group", { method: "POST", json: { name, memberIds } });
  upsertConversation(res.conversation);
  state.ui.newChatOpen = false;
  await openConversation(res.conversation.id);
  return res.conversation;
}

export async function updateMe(profile) {
  const res = await api("/api/me", { method: "PUT", json: profile });
  state.me = res.user; return res.user;
}
export async function updatePreferences(pref) {
  const res = await api("/api/me/preferences", { method: "PUT", json: pref });
  state.me = res.user; return res.user;
}
export async function changePassword(oldPassword, newPassword) {
  await api("/api/me/password", { method: "PUT", json: { oldPassword, newPassword } });
  if (state.me) state.me.mustChangePassword = false;
}
export async function sendFriendRequest(userId) {
  try { const res = await api("/api/friends/requests", { method: "POST", json: { userId } }); toast(res.status === "accepted" ? "已添加为好友" : "好友申请已发送", "success"); await loadFriends(); return res; }
  catch (err) { toast(err.message || "发送好友申请失败", "error"); throw err; }
}
export async function acceptFriendRequest(id) { try { await api("/api/friends/requests/" + id + "/accept", { method: "POST" }); toast("已同意好友申请", "success"); await loadFriends(); } catch (err) { toast(err.message, "error"); } }
export async function rejectFriendRequest(id) { try { await api("/api/friends/requests/" + id + "/reject", { method: "POST" }); await loadFriends(); } catch (err) { toast(err.message, "error"); } }
export async function removeFriend(userId) { try { await api("/api/friends/" + userId, { method: "DELETE" }); toast("已删除好友", "success"); await loadFriends(); } catch (err) { toast(err.message, "error"); } }

export async function saveAdminSettings(patch) {
  const res = await api("/api/admin/settings", { method: "PUT", json: patch });
  state.admin.settings = res;
  applyPublicSettings(res);
  return res;
}
function applyPublicSettings(s) {
  if (!s) return;
  for (const key of ["siteName", "mode", "registrationMode", "allowRegistration", "allowUserCreateGroup", "friendOnlyGroupMembers", "maxUploadMb"]) if (s[key] !== undefined) state.config[key] = s[key];
}
export function openProfile(tab = "profile") { state.ui.profileTab = tab; state.ui.profileOpen = true; }
export function closeProfile() { state.ui.profileOpen = false; }
export function openNewChat(mode = "direct") { state.ui.newChatMode = mode; state.ui.newChatOpen = true; }
export function closeNewChat() { state.ui.newChatOpen = false; }
export function openUserCard(user) { state.ui.userCard = user; }
export function closeUserCard() { state.ui.userCard = null; }

export async function login(username, password, deviceName) {
  state.loginBusy = true; state.loginError = "";
  try {
    const res = await api("/api/auth/login", { method: "POST", token: "", json: { username, password, deviceName } });
    setToken(res.token); state.token = res.token; state.me = res.user; state.loginNotice = ""; state.forceLogout = "";
    await afterLogin();
    unlockAudio();
  } catch (err) { state.loginError = err.message || "登录失败"; }
  finally { state.loginBusy = false; }
}
export async function register(form) {
  state.loginBusy = true; state.loginError = "";
  try {
    const res = await api("/api/auth/register", { method: "POST", token: "", json: form });
    if (res.pending) {
      state.loginNotice = res.message || "注册申请已提交，请等待管理员审核通过后再登录";
      return res;
    }
    setToken(res.token); state.token = res.token; state.me = res.user; state.loginNotice = "";
    await afterLogin();
    unlockAudio();
    toast("欢迎加入 " + state.config.siteName, "success");
    return res;
  } catch (err) { state.loginError = err.message || "注册失败"; }
  finally { state.loginBusy = false; }
}
async function afterLogin() {
  helloCount = 0; reconnectAttempts = 0;
  state.tab = "chats"; state.ui.mobileChat = false;
  await Promise.all([loadConversations(), loadDirectory(), loadFriends(), loadAiStatus()]);
  connectWS();
  connectRemote();
  if (desktopBridge() && state.ai.status && state.ai.status.enabled) ensureDesktopAiHostEnrollment().catch(() => {});
}
export function clearSessionState() {
  if (state.call) endCallLocal();
  disconnectRemote();
  state.remote = emptyRemoteState();
  state.me = null; state.conversations = []; state.activeId = null; state.activeDetail = null; state.messages = []; state.members = [];
  state.hasMoreBefore = false; state.hasMoreAfter = false; state.loadingConversation = false; state.loadingOlder = false;
  state.users = []; state.departments = []; state.friends = { friends: [], incoming: [], outgoing: [] };
  state.tab = "chats"; state.online = {}; state.plugins = { loaded: false, loading: false, items: [], enabledCount: 0 }; state.admin = { loaded: false, sub: "overview", settings: null, groups: [], loading: false, positions: [], ai: { loaded: false, loading: false, settings: null, agents: [], hosts: [], companyKey: null, providers: [], upstreamLogs: [], companyModel: null }, plugins: { loaded: false, loading: false, items: [], catalog: [], stats: { total: 0, installed: 0, userInstalls: 0 } }, dshUpgrade: { loaded: false, loading: false, status: null } };
  state.org = { loaded: false, loading: false, agents: [], positions: [] };
  state.ai = { loaded: false, loading: false, status: null, error: "", desktopHosts: [], runs: {}, workTick: 0 };
  state.ui.profileOpen = false; state.ui.newChatOpen = false; state.ui.userCard = null; state.ui.groupInfoOpen = false; state.ui.mobileChat = false;
  state.isNearBottom = true; state.wsStatus = "offline";
  helloCount = 0; activeSeq++;
}
export async function logout() {
  try { await api("/api/auth/logout", { method: "POST" }); } catch {}
  disconnectWS(); setToken(""); state.token = ""; clearSessionState(); state.loginNotice = "已安全退出登录"; state.forceLogout = "";
}
export async function logoutAll() {
  try { await api("/api/auth/logout-all", { method: "POST" }); } catch {}
  disconnectWS(); setToken(""); state.token = ""; clearSessionState(); state.loginNotice = "已退出所有设备"; state.forceLogout = "";
}
export async function logoutOthers() {
  await api("/api/auth/logout-others", { method: "POST" });
  toast("已退出其他设备的登录", "success");
}
export async function boot() {
  state.booted = false; state.bootError = "";
  try {
    state.config = { ...state.config, ...(await api("/api/public/config", { token: "" })) };
    if (state.token) {
      try { const me = await api("/api/me"); state.me = me.user; await afterLogin(); }
      catch (err) {
        if (err.status === 401 || err.status === 403) { setToken(""); state.token = ""; state.me = null; state.loginNotice = err.status === 403 ? (err.message || "账号已被封禁") : "登录已失效，请重新登录"; }
        else { state.bootError = err.message || "无法连接服务器"; }
      }
    }
  } catch (err) { state.bootError = err.message || "无法连接服务器"; }
  state.booted = true;
}
export function handleForceLogout(message) {
  disconnectWS(); setToken(""); state.token = ""; clearSessionState(); state.loginNotice = message || "登录状态已失效，请重新登录"; state.forceLogout = message || ""; state.booted = true;
}

// ---------- WebSocket ----------
function remoteBridge() { try { return window.lanlinkDesktop && window.lanlinkDesktop.remoteDesktop ? window.lanlinkDesktop.remoteDesktop : null; } catch { return null; } }
function ensureRemoteDeviceId() {
  const userId = state.me && state.me.id;
  if (!userId) return "";
  const key = "lanlink.remote.device." + userId;
  let id = "";
  try { id = localStorage.getItem(key) || ""; } catch {}
  if (!new RegExp("^u" + userId + "_[A-Za-z0-9_-]{6,80}$").test(id)) {
    const bytes = new Uint8Array(12);
    try { crypto.getRandomValues(bytes); } catch { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); }
    id = "u" + userId + "_" + Array.from(bytes).map((b) => b.toString(36).padStart(2, "0")).join("").slice(0, 24);
    try { localStorage.setItem(key, id); } catch {}
  }
  return id;
}
function remotePlatformLabel() {
  try { if (window.lanlinkDesktop && window.lanlinkDesktop.platform) return window.lanlinkDesktop.platform; } catch {}
  return (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "web";
}
function remoteMobileClient() {
  if (remoteBridge()) return false;
  const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
  if (/LANLinkMobile|Android|iPhone|iPad|iPod|HarmonyOS|Mobile/i.test(ua)) return true;
  try { if (window.matchMedia && window.matchMedia("(max-width: 760px)").matches && window.matchMedia("(pointer: coarse)").matches) return true; } catch {}
  return false;
}
function bindRemoteBridge() {
  if (remoteBridgeBound) return;
  const b = remoteBridge();
  if (!b || typeof b.onSourcesChanged !== "function") return;
  remoteBridgeBound = true;
  try { b.onSourcesChanged(() => { if (state.remote.sources.length || state.remote.sharing) loadRemoteSources().catch(() => {}); }); } catch {}
}
function sendRemote(obj) {
  if (rws && rws.readyState === 1) { try { rws.send(JSON.stringify(obj)); return true; } catch {} }
  return false;
}
export function connectRemote() {
  if (!state.token || !state.me) return;
  if (rws && (rws.readyState === 0 || rws.readyState === 1)) return;
  if (rReconnectTimer) { clearTimeout(rReconnectTimer); rReconnectTimer = null; }
  bindRemoteBridge();
  const b = remoteBridge();
  state.remote.deviceId = ensureRemoteDeviceId();
  try { state.remote.deviceName = localStorage.getItem("lanlink.device") || "LANLink 桌面端"; } catch { state.remote.deviceName = "LANLink 桌面端"; }
  state.remote.platform = remotePlatformLabel();
  state.remote.isMobile = remoteMobileClient();
  state.remote.canShare = !!(b && b.supported);
  // Every client may request/view a shared screen. Only a real desktop shell can host
  // a screen or inject input; phones identify as "mobile" so the server keeps them read-only.
  state.remote.capable = state.remote.canShare;
  if (state.remote.isMobile) state.remote.platform = "mobile";
  state.remote.status = "connecting"; state.remote.error = "";
  let socket;
  try { socket = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws/remote?token=" + encodeURIComponent(state.token)); }
  catch { scheduleRemoteReconnect(); return; }
  socket.binaryType = "arraybuffer";
  rws = socket;
  socket.onopen = () => {
    if (rws !== socket) return;
    rReconnectAttempts = 0; state.remote.status = "registering";
    sendRemote({ type: "remote:hello", deviceId: state.remote.deviceId, name: state.remote.deviceName, platform: state.remote.platform, appVersion: state.config.version || "", capable: state.remote.capable });
  };
  socket.onmessage = (ev) => {
    if (rws !== socket) return;
    if (typeof ev.data === "string") { let msg; try { msg = JSON.parse(ev.data); } catch { return; } handleRemoteMessage(msg); }
    else handleRemoteBinary(ev.data).catch(() => {});
  };
  socket.onerror = () => {};
  socket.onclose = () => {
    if (rws !== socket) return;
    rws = null; state.remote.connected = false; state.remote.status = state.token ? "reconnecting" : "offline";
    releaseAllRemoteGates(); stopHostCapture(); remoteLastFrame = null;
    state.remote.active = []; state.remote.pending = []; state.remote.overlaySessionId = null; state.remote.sharing = false;
    if (state.token && state.me) scheduleRemoteReconnect();
  };
}
function scheduleRemoteReconnect() {
  if (rReconnectTimer || !state.token) return;
  const delay = Math.min(8000, Math.round(800 * Math.pow(1.6, rReconnectAttempts++)));
  rReconnectTimer = setTimeout(() => { rReconnectTimer = null; if (state.token && state.me) connectRemote(); }, delay);
}
export function disconnectRemote() {
  if (rReconnectTimer) { clearTimeout(rReconnectTimer); rReconnectTimer = null; }
  const socket = rws; rws = null; rReconnectAttempts = 0;
  releaseAllRemoteGates(); stopHostCapture(); remoteLastFrame = null; remoteFrameHandlers.clear();
  if (socket) { try { socket.onclose = null; socket.onmessage = null; socket.onerror = null; socket.onopen = null; socket.close(); } catch {} }
  state.remote.connected = false; state.remote.status = "offline";
}
function upsertRemoteItem(key, item) {
  const list = state.remote[key];
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) list.splice(i, 1, item); else list.unshift(item);
}
function addRemoteHistory(item) {
  state.remote.history = [item, ...state.remote.history.filter((x) => x.id !== item.id)].slice(0, 20);
}
function remoteEndText(session) {
  if (!session) return "远程会话已结束";
  if (session.endReason === "capture_failed") return "对方无法开始屏幕共享，远程会话已结束";
  if (session.endReason === "capture_stopped" || session.endReason === "host_stopped") return "对方已停止屏幕共享";
  if (session.endReason === "device_disconnected") return "对方设备已离线，远程会话已结束";
  return "远程会话已结束";
}
function handleRemoteMessage(msg) {
  if (!msg || !msg.type) return;
  const selfId = state.remote.deviceId;
  switch (msg.type) {
    case "remote:welcome": {
      state.remote.connected = true; state.remote.status = "connected"; state.remote.error = "";
      state.remote.devices = msg.devices || []; state.remote.pending = msg.pending || [];
      state.remote.active = msg.active || []; state.remote.history = msg.history || [];
      syncRemoteAfterChange(); break;
    }
    case "remote:devices": state.remote.devices = msg.devices || []; break;
    case "remote:request:created": {
      upsertRemoteItem("pending", msg.request); state.remote.requestBusy = false;
      toast("远程请求已发送，等待对方确认", "info"); break;
    }
    case "remote:request:new": {
      upsertRemoteItem("pending", msg.request); state.remote.respondingId = null;
      toast((msg.request.requesterNickname || "有人") + " 请求" + (msg.request.requestedMode === "control" ? "远程控制" : "远程协助"), "info", 5000);
      try { playPing(); } catch {}
      break;
    }
    case "remote:request:update": {
      const req = msg.request; if (!req) break;
      state.remote.pending = state.remote.pending.filter((x) => x.id !== req.id);
      if (req.status !== "pending") {
        addRemoteHistory(req);
        if (req.requesterDeviceId === selfId && req.status === "rejected") toast("对方拒绝了远程请求", "info");
        else if (req.requesterDeviceId === selfId && req.status === "expired") toast("远程请求已超时", "info");
      }
      state.remote.requestBusy = false; state.remote.respondingId = null; break;
    }
    case "remote:session:started": {
      const s = msg.session; if (!s) break;
      state.remote.pending = state.remote.pending.filter((x) => x.id !== s.id);
      upsertRemoteItem("active", s); state.remote.requestBusy = false; state.remote.respondingId = null;
      toast(s.requesterDeviceId === selfId ? ("已建立与 " + (s.targetDeviceName || s.targetNickname) + " 的" + (s.grantedMode === "control" ? "远程控制" : "远程协助") + "连接") : (s.requesterNickname + " 已连接此设备（" + (s.grantedMode === "control" ? "允许控制" : "仅查看") + "）"), "success");
      syncRemoteAfterChange(); break;
    }
    case "remote:session:ended": {
      const s = msg.session; if (!s) break;
      state.remote.active = state.remote.active.filter((x) => x.id !== s.id);
      state.remote.pending = state.remote.pending.filter((x) => x.id !== s.id);
      addRemoteHistory(s);
      if (state.remote.overlaySessionId === s.id) state.remote.overlaySessionId = null;
      if (remoteLastFrame && remoteLastFrame.sessionId === s.id) remoteLastFrame = null;
      if (s.requesterDeviceId === selfId || s.targetDeviceId === selfId) toast(remoteEndText(s), "info");
      syncRemoteAfterChange(); break;
    }
    case "remote:input": applyRemoteInput(msg.id, msg.event); break;
    case "remote:error": {
      state.remote.error = msg.message || "远程桌面操作失败";
      toast(state.remote.error, "error"); state.remote.requestBusy = false; state.remote.respondingId = null; break;
    }
  }
}
async function handleRemoteBinary(data) {
  let buf = data;
  if (!(buf instanceof ArrayBuffer)) { if (buf && typeof buf.arrayBuffer === "function") buf = await buf.arrayBuffer(); else return; }
  if (buf.byteLength < 14) return;
  const dv = new DataView(buf);
  const sessionId = dv.getUint32(0, false), seq = dv.getUint32(4, false), width = dv.getUint16(8, false), height = dv.getUint16(10, false);
  if (!width || !height || !state.remote.active.some((s) => s.id === sessionId && s.requesterDeviceId === state.remote.deviceId)) return;
  remoteLastFrame = { sessionId, seq, width, height, bytes: buf };
  for (const fn of remoteFrameHandlers) { try { fn(remoteLastFrame); } catch {} }
}
export function registerRemoteFrameListener(fn) {
  remoteFrameHandlers.add(fn);
  if (remoteLastFrame) { try { fn(remoteLastFrame); } catch {} }
  return () => remoteFrameHandlers.delete(fn);
}
function syncRemoteAfterChange() {
  const selfId = state.remote.deviceId;
  if (!state.remote.overlaySessionId) {
    const outgoing = state.remote.active.find((s) => s.requesterDeviceId === selfId);
    if (outgoing && !state.remote.isMobile) state.remote.overlaySessionId = outgoing.id;
  }
  if (state.remote.overlaySessionId && !state.remote.active.some((s) => s.id === state.remote.overlaySessionId)) state.remote.overlaySessionId = null;
  syncRemoteGates(); syncHostCapture();
}
function syncRemoteGates() {
  const b = remoteBridge(); if (!b) return;
  const selfId = state.remote.deviceId;
  const wantHost = new Set(state.remote.active.filter((s) => s.targetDeviceId === selfId && s.grantedMode === "control").map((s) => s.id));
  for (const id of Array.from(hostGateIds)) if (!wantHost.has(id)) { try { b.setInputAllowed(id, false); } catch {} hostGateIds.delete(id); }
  for (const id of wantHost) if (!hostGateIds.has(id)) { Promise.resolve(b.setInputAllowed(id, true)).catch(() => {}); hostGateIds.add(id); }
  const overlay = state.remote.active.find((s) => s.id === state.remote.overlaySessionId);
  const wantController = overlay && overlay.requesterDeviceId === selfId && overlay.grantedMode === "control" ? overlay.id : null;
  if (controllerGateId !== wantController) {
    if (controllerGateId != null) { try { b.setInputAllowed(controllerGateId, false); } catch {} }
    if (wantController != null) Promise.resolve(b.setInputAllowed(wantController, true)).catch(() => {});
    controllerGateId = wantController;
  }
}
function releaseAllRemoteGates() {
  const b = remoteBridge();
  if (b) { for (const id of hostGateIds) { try { b.setInputAllowed(id, false); } catch {} } if (controllerGateId != null) { try { b.setInputAllowed(controllerGateId, false); } catch {} } }
  hostGateIds = new Set(); controllerGateId = null;
}
function applyRemoteInput(sessionId, event) {
  const b = remoteBridge(); if (!b) return;
  const s = state.remote.active.find((x) => x.id === sessionId);
  if (!s || s.targetDeviceId !== state.remote.deviceId || s.grantedMode !== "control") return;
  Promise.resolve(b.sendInput(sessionId, event)).catch(() => {});
}
/** Controller -> server relay. Never inject controller-side input locally. */
export function sendRemoteInput(sessionId, event) {
  const s = state.remote.active.find((x) => x.id === sessionId);
  if (!s || s.requesterDeviceId !== state.remote.deviceId || s.grantedMode !== "control") return false;
  return sendRemote({ type: "remote:input", id: sessionId, event });
}
export function requestRemoteAccess(targetDeviceId, mode = "assist", note = "") {
  if (!state.token) { toast("请先登录后再请求远程协助", "error"); return false; }
  if (state.remote.requestBusy) return false;
  state.remote.requestBusy = true; state.remote.error = "";
  const ok = sendRemote({ type: "remote:request", targetDeviceId, mode, note: String(note || "").slice(0, 200) });
  if (!ok) { state.remote.requestBusy = false; toast("远程桌面连接尚未就绪，请稍后重试", "error"); }
  return ok;
}
export function respondRemoteRequest(id, accept, grantedMode) {
  state.remote.respondingId = id;
  const ok = sendRemote({ type: "remote:respond", id, accept: !!accept, grantedMode: grantedMode || undefined });
  if (!ok) { state.remote.respondingId = null; toast("远程桌面连接尚未就绪，请稍后重试", "error"); }
  return ok;
}
export function cancelRemoteRequest(id) { return sendRemote({ type: "remote:cancel", id }); }
export function endRemoteSession(id, reason = "user_ended") { return sendRemote({ type: "remote:end", id, reason }); }
export function setRemotePreferences(patch) {
  const self = state.remote.devices.find((d) => d.deviceId === state.remote.deviceId);
  const ok = sendRemote({ type: "remote:preferences", allowAssist: patch.allowAssist !== undefined ? !!patch.allowAssist : self ? self.allowAssist : true, allowControl: patch.allowControl !== undefined ? !!patch.allowControl : self ? self.allowControl : true });
  if (!ok) toast("远程桌面连接尚未就绪", "error");
  return ok;
}
export function openRemoteControl(sessionId) {
  const s = state.remote.active.find((x) => x.id === sessionId);
  if (!s || s.requesterDeviceId !== state.remote.deviceId) return false;
  state.remote.overlaySessionId = sessionId; syncRemoteGates(); return true;
}
export function closeRemoteControl() { state.remote.overlaySessionId = null; syncRemoteGates(); }
function activeHostSessions() { return state.remote.active.filter((s) => s.targetDeviceId === state.remote.deviceId); }
function sendHostFrame(buf, width, height) {
  if (!rws || rws.readyState !== 1) return;
  for (const s of activeHostSessions()) {
    if (s.grantedMode !== "assist" && s.grantedMode !== "control") continue;
    rSeq = (rSeq + 1) >>> 0;
    const packet = new Uint8Array(12 + buf.byteLength);
    const dv = new DataView(packet.buffer);
    dv.setUint32(0, s.id, false); dv.setUint32(4, rSeq, false); dv.setUint16(8, width, false); dv.setUint16(10, height, false);
    packet.set(new Uint8Array(buf), 12);
    try { rws.send(packet.buffer); } catch {}
  }
}
function captureHostFrame(hc) {
  if (!hostCapture || hostCapture !== hc || hc.busy) return;
  const v = hc.video; if (!v.videoWidth || !v.videoHeight) return;
  const scale = Math.min(1, 1600 / v.videoWidth, 1000 / v.videoHeight);
  const width = Math.max(1, Math.round(v.videoWidth * scale)), height = Math.max(1, Math.round(v.videoHeight * scale));
  if (hc.canvas.width !== width) hc.canvas.width = width;
  if (hc.canvas.height !== height) hc.canvas.height = height;
  try { hc.ctx.drawImage(v, 0, 0, width, height); } catch { return; }
  hc.busy = true;
  hc.canvas.toBlob((blob) => {
    if (!blob) { hc.busy = false; return; }
    blob.arrayBuffer().then((buf) => { if (hostCapture === hc) sendHostFrame(buf, width, height); }).catch(() => {}).finally(() => { hc.busy = false; });
  }, "image/jpeg", 0.55);
}
async function startHostCapture() {
  if (hostCapture || hostCaptureStarting) return;
  hostCaptureStarting = true;
  try {
    if (!remoteBridge() || !remoteBridge().supported) throw new Error("当前客户端不支持屏幕共享");
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== "function") throw new Error("当前客户端不支持屏幕共享");
    if (!state.remote.sources.length) { try { await loadRemoteSources(); } catch {} }
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
    if (!state.remote.connected || !activeHostSessions().length) { try { stream.getTracks().forEach((t) => t.stop()); } catch {} return; }
    const video = document.createElement("video"); video.muted = true; video.playsInline = true; video.srcObject = stream;
    await video.play();
    const canvas = document.createElement("canvas");
    const hc = { stream, video, canvas, ctx: canvas.getContext("2d"), timer: null, busy: false };
    hostCapture = hc; state.remote.sharing = true; state.remote.captureError = "";
    const track = stream.getVideoTracks()[0];
    if (track) track.addEventListener("ended", () => { if (hostCapture === hc) hostCaptureEnded(); });
    hc.timer = setInterval(() => captureHostFrame(hc), 200);
    setTimeout(() => captureHostFrame(hc), 80);
  } catch (err) {
    state.remote.captureError = (err && err.message) || "无法开始屏幕共享";
    state.remote.sharing = false; toast(state.remote.captureError, "error");
    for (const s of activeHostSessions()) sendRemote({ type: "remote:end", id: s.id, reason: "capture_failed" });
  } finally { hostCaptureStarting = false; }
}
function stopHostCapture() {
  if (hostCapture) {
    clearInterval(hostCapture.timer);
    try { hostCapture.stream.getTracks().forEach((t) => t.stop()); } catch {}
    try { hostCapture.video.srcObject = null; } catch {}
    hostCapture = null;
  }
  state.remote.sharing = false;
}
function hostCaptureEnded() {
  stopHostCapture(); toast("屏幕共享已停止", "info");
  const b = remoteBridge();
  if (b) for (const id of hostGateIds) { try { b.setInputAllowed(id, false); } catch {} }
  hostGateIds = new Set();
  for (const s of activeHostSessions()) sendRemote({ type: "remote:end", id: s.id, reason: "capture_stopped" });
}
export function stopHostSharing() {
  const b = remoteBridge();
  if (b) for (const id of hostGateIds) { try { b.setInputAllowed(id, false); } catch {} }
  hostGateIds = new Set();
  for (const s of activeHostSessions()) sendRemote({ type: "remote:end", id: s.id, reason: "host_stopped" });
  stopHostCapture();
}
function syncHostCapture() {
  const need = activeHostSessions().length > 0;
  if (need && !hostCapture && !hostCaptureStarting) startHostCapture();
  else if (!need && hostCapture) stopHostCapture();
}
export async function loadRemoteSources() {
  const b = remoteBridge();
  if (!b || !b.supported) { state.remote.sources = []; state.remote.captureError = "当前客户端不支持共享本机屏幕"; return; }
  state.remote.sourcesLoading = true;
  try {
    const res = await b.listSources();
    state.remote.sources = res.sources || [];
    state.remote.selectedSourceId = res.selectedSourceId || "";
    state.remote.captureError = "";
  } catch (err) { state.remote.captureError = (err && err.message) || "读取屏幕列表失败"; }
  finally { state.remote.sourcesLoading = false; }
}
export async function selectRemoteScreen(id) {
  const b = remoteBridge(); if (!b) return false;
  if (hostCapture) { toast("屏幕共享进行中，暂时不能切换屏幕", "info"); return false; }
  state.remote.selectedSourceId = id;
  try { await b.selectSource(id); return true; } catch (err) { toast((err && err.message) || "切换屏幕失败", "error"); return false; }
}

// ---------- WebSocket ----------
function wsSend(obj) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(obj)); return true; } return false; }
function startPing() { stopPing(); pingTimer = setInterval(() => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "ping" })); }, 25000); }
function stopPing() { if (pingTimer) { clearInterval(pingTimer); pingTimer = null; } }
function disconnectWS() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  stopPing(); const socket = ws; ws = null; state.wsStatus = "offline"; helloCount = 0; reconnectAttempts = 0;
  if (socket) { try { socket.onclose = null; socket.onmessage = null; socket.onerror = null; socket.onopen = null; socket.close(); } catch {} }
}
export function connectWS() {
  if (!state.token) return;
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  state.wsStatus = "connecting";
  let socket;
  try { socket = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws?token=" + encodeURIComponent(state.token)); }
  catch { scheduleReconnect(); return; }
  ws = socket;
  socket.onopen = () => { if (ws !== socket) return; state.wsStatus = "connected"; reconnectAttempts = 0; startPing(); checkForUpdates().catch(() => {}); };
  socket.onmessage = (ev) => { let msg; try { msg = JSON.parse(ev.data); } catch { return; } if (ws === socket) handleWsMessage(msg); };
  socket.onerror = () => {};
  socket.onclose = () => {
    if (ws !== socket) return; ws = null; stopPing();
    if (state.call) { toast("连接已断开，通话已结束", "error"); endCallLocal(); }
    if (state.token) { state.wsStatus = "reconnecting"; scheduleReconnect(); } else state.wsStatus = "offline";
  };
}
function scheduleReconnect() {
  if (reconnectTimer || !state.token) return;
  const delay = Math.min(8000, Math.round(900 * Math.pow(1.6, reconnectAttempts)));
  reconnectAttempts++;
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null; if (!state.token) return;
    if (state.me) { try { await api("/api/me"); } catch (err) { if (err.status === 401 || err.status === 403) { handleForceLogout(err.message || "登录状态已失效"); return; } } }
    connectWS();
  }, delay);
}
async function resyncAfterReconnect() {
  try {
    const cfg = await api("/api/public/config", { token: "" }); state.config = { ...state.config, ...cfg };
    await loadConversations();
    if (state.activeId) {
      const detail = await api("/api/conversations/" + state.activeId);
      if (state.activeId === detail.conversation.id) { state.activeDetail = detail.conversation; state.members = detail.members; upsertConversation(detail.conversation); recomputeReadCounts(); if (detail.aiRun) state.ai.runs[state.activeId] = detail.aiRun; }
      const msgs = await api("/api/conversations/" + state.activeId + "/messages?limit=50");
      state.messages = msgs.messages; state.hasMoreBefore = !!msgs.hasMoreBefore; state.hasMoreAfter = false;
    }
    await loadDirectory(); await loadFriends();
    if (state.me.role === "admin" && state.admin.loaded) loadAdmin();
    if (state.plugins.loaded) loadMarketplace();
    if (state.me.role === "admin" && state.admin.plugins.loaded) loadAdminPlugins();
  } catch {}
}
function handleWsMessage(msg) {
  switch (msg.type) {
    case "hello": {
      setOnlineFromHello(msg.onlineUserIds);
      state.wsStatus = "connected";
      if (helloCount > 0) { toast("已重新连接服务器", "success"); resyncAfterReconnect(); }
      helloCount++;
      break;
    }
    case "pong": break;
    case "presence:update": applyPresence(msg.userId, msg.online, msg.lastSeenAt); break;
    case "message:new": handleMessageNew(msg.message); break;
    case "message:update": {
      upsertMessage(msg.message);
      const conv = state.conversations.find((c) => c.id === msg.message.conversationId);
      if (conv && conv.lastMessage && conv.lastMessage.id === msg.message.id) conv.lastMessage = msg.message;
      break;
    }
    case "conversation:read": {
      const conv = state.conversations.find((c) => c.id === msg.conversationId);
      if (conv && msg.userId === state.me?.id) { conv.unread = 0; conv.lastReadId = Math.max(conv.lastReadId || 0, msg.lastReadId || 0); }
      if (state.activeId === msg.conversationId) {
        const m = state.members.find((x) => x.id === msg.userId);
        if (m) m.lastReadId = Math.max(m.lastReadId || 0, msg.lastReadId || 0);
        recomputeReadCounts();
      }
      break;
    }
    case "conversation:update": refreshConversation(msg.conversationId); break;
    case "conversation:new": loadConversations().catch(() => {}); break;
    case "conversation:deleted": {
      const conv = state.conversations.find((c) => c.id === msg.conversationId);
      const name = conv ? conv.name : "群聊";
      state.conversations = state.conversations.filter((c) => c.id !== msg.conversationId);
      if (state.activeId === msg.conversationId) { state.activeId = null; state.activeDetail = null; state.messages = []; state.members = []; state.ui.groupInfoOpen = false; state.ui.mobileChat = false; }
      if (msg.reason === "disbanded") toast("群聊「" + name + "」已被解散", "info");
      else if (msg.reason === "removed") toast("你已被移出群聊「" + name + "」", "info");
      else toast("已退出群聊「" + name + "」", "info");
      break;
    }
    case "friend:update": loadFriends().catch(() => {}); break;
    case "directory:update": {
      Promise.all([loadDirectory(), loadFriends()]).then(() => { if (state.activeId) refreshConversation(state.activeId); if (state.me) refreshMe().catch(() => {}); }).catch(() => {});
      break;
    }
    case "user:update": applyUserUpdate(msg.user); break;
    case "settings:update": applyPublicSettings(msg.settings); if (state.admin.settings) Object.assign(state.admin.settings, msg.settings); break;
    case "ai:update": {
      loadAiStatus().catch(() => {});
      loadDirectory().catch(() => {});
      if (state.org.loaded) loadOrgAgents().catch(() => {});
      if (state.me && state.me.role === "admin" && state.admin.ai.loaded) loadAdminAi().catch(() => {});
      break;
    }
    case "plugins:update": {
      if (state.plugins.loaded) loadMarketplace();
      if (state.me && state.me.role === "admin" && state.admin.plugins.loaded) loadAdminPlugins();
      break;
    }
    case "ai:run": if (msg.run) { state.ai.runs[msg.run.conversationId] = msg.run; state.ai.workTick++; } break;
    case "ai:work": state.ai.workTick++; break;
    case "ai:dsh-update": if (msg.status) { state.admin.dshUpgrade.status = msg.status; state.admin.dshUpgrade.loaded = true; } break;
    case "update:notice": applyUpdateNotice(msg); break;
    case "session:revoked": {
      const text = msg.reason === "banned" ? "账号已被封禁，请联系管理员" : "登录状态已失效，请重新登录";
      handleForceLogout(text); break;
    }
    default:
      if (String(msg.type || "").startsWith("call:")) handleCallSignal(msg);
  }
}
function handleMessageNew(message) {
  if (!message) return;
  const myId = state.me?.id;
  const isRealOther = message.senderId != null && message.senderId !== myId;
  const conv = state.conversations.find((c) => c.id === message.conversationId);
  const isActive = state.activeId === message.conversationId;
  const before = conv && conv.lastMessage ? conv.lastMessage.id : 0;
  const activeVisible = isActive && document.visibilityState === "visible";
  upsertMessage(message);
  applyMessageToConversation(message);
  if (!conv) return;
  if (isRealOther && !(activeVisible && state.isNearBottom)) conv.unread = (conv.unread || 0) + 1;
  else if (isRealOther && activeVisible && state.isNearBottom) conv.unread = 0;
  if (isRealOther && message.id > before) {
    if (!conv.muted && state.me?.notifySound) playPing();
    if (state.me?.notifyDesktop && (!activeVisible || !document.hasFocus())) {
      const title = conv.type === "group" ? conv.name : (message.sender ? message.sender.nickname : "新消息");
      const mention = conv.type === "group" && Array.isArray(message.mentions) && message.mentions.includes(myId);
      const body = (mention ? "[有人@你] " : "") + (message.sender ? message.sender.nickname + "：" : "") + msgPreview(message);
      showDesktopNotification(title, body.slice(0, 180), () => { openConversation(conv.id); });
    }
  }
  if (isRealOther && activeVisible && state.isNearBottom) scheduleMarkRead(conv.id);
}
function applyUserUpdate(user) {
  if (!user) return;
  state.users = state.users.map((u) => u.id === user.id ? { ...u, ...user } : u);
  if (state.me && user.id === state.me.id) Object.assign(state.me, user);
  for (const c of state.conversations) {
    if (c.peer && c.peer.id === user.id) Object.assign(c.peer, user);
    if (c.lastMessage && c.lastMessage.sender && c.lastMessage.sender.id === user.id) Object.assign(c.lastMessage.sender, user);
  }
  if (state.activeDetail && state.activeDetail.peer && state.activeDetail.peer.id === user.id) Object.assign(state.activeDetail.peer, user);
  for (const m of state.members) if (m.id === user.id) { for (const k of ["username", "nickname", "avatar", "signature", "title", "departmentId", "departmentName", "banned"]) if (user[k] !== undefined) m[k] = user[k]; }
  for (const m of state.messages) if (m.sender && m.sender.id === user.id) Object.assign(m.sender, user);
  for (const list of [state.friends.friends]) for (const f of list) if (f.id === user.id) Object.assign(f, user);
}

// ---------- WebRTC calls ----------
function mediaErrorMessage(err) {
  const name = err && err.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "未获得麦克风/摄像头权限，请在系统或浏览器设置中允许";
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return "未找到可用的麦克风或摄像头";
  if (name === "NotReadableError") return "麦克风或摄像头正被其他程序占用";
  return (err && err.message) || "无法打开麦克风或摄像头";
}
async function getCallMedia(mode) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("当前环境不支持音视频采集，请使用桌面客户端或通过 localhost 访问");
  const constraints = { audio: { echoCancellation: true, noiseSuppression: true }, video: mode === "video" ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false };
  return await navigator.mediaDevices.getUserMedia(constraints);
}
function createPC(callId) {
  const conn = new RTCPeerConnection({ iceServers: [] });
  pc = conn;
  if (localStream.value) for (const track of localStream.value.getTracks()) conn.addTrack(track, localStream.value);
  conn.onicecandidate = (ev) => { if (ev.candidate && state.call && state.call.callId === callId) wsSend({ type: "call:ice", callId, candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate }); };
  conn.ontrack = (ev) => {
    if (ev.streams && ev.streams[0]) remoteStream.value = ev.streams[0];
    else { let stream = remoteStream.value; if (!stream) { stream = new MediaStream(); remoteStream.value = stream; } stream.addTrack(ev.track); }
  };
  conn.onconnectionstatechange = () => {
    if (pc !== conn || !state.call || state.call.callId !== callId) return;
    if (conn.connectionState === "connected") { state.call.status = "connected"; if (!state.call.startedAt) state.call.startedAt = Date.now(); }
    else if (conn.connectionState === "failed") { toast("通话连接失败", "error"); hangupCall(); }
  };
  return conn;
}
export async function beginCall(peerId, mode) {
  if (state.call) { toast("当前已有通话正在进行", "info"); return; }
  if (state.wsStatus !== "connected") { toast("网络连接已断开，无法发起通话", "error"); return; }
  const conv = state.conversations.find((c) => c.type === "direct" && c.peer && c.peer.id === peerId);
  const peer = (conv && conv.peer) || userById(peerId);
  if (!peer) { toast("找不到对方用户", "error"); return; }
  if (!isOnline(peerId)) { toast("对方当前不在线，无法发起通话", "info"); return; }
  let stream;
  try { stream = await getCallMedia(mode); } catch (err) { toast(mediaErrorMessage(err), "error"); return; }
  if (state.call) { for (const t of stream.getTracks()) t.stop(); return; }
  localStream.value = stream; remoteStream.value = null; pendingIce = [];
  const callId = "call-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
  state.call = { callId, direction: "outgoing", mode, peer: { id: peer.id, nickname: peer.nickname, avatar: peer.avatar || "" }, status: "outgoing", muted: false, cameraOn: mode === "video", startedAt: null };
  createPC(callId);
  if (!wsSend({ type: "call:invite", callId, toUserId: peerId, mode })) { toast("连接已断开，无法发起通话", "error"); endCallLocal(); }
}
export async function acceptCall() {
  const call = state.call;
  if (!call || call.direction !== "incoming" || call.status !== "incoming") return;
  let stream;
  try { stream = await getCallMedia(call.mode); } catch (err) { toast(mediaErrorMessage(err), "error"); wsSend({ type: "call:decline", callId: call.callId }); endCallLocal(); return; }
  if (state.call !== call) { for (const t of stream.getTracks()) t.stop(); return; }
  localStream.value = stream; remoteStream.value = null; pendingIce = [];
  call.status = "connecting"; call.cameraOn = call.mode === "video";
  createPC(call.callId);
  wsSend({ type: "call:accept", callId: call.callId });
}
export function declineCall() {
  const call = state.call; if (!call) return;
  wsSend({ type: "call:decline", callId: call.callId });
  endCallLocal();
}
export function hangupCall() {
  const call = state.call; if (!call) return;
  if (call.direction === "incoming" && call.status === "incoming") wsSend({ type: "call:decline", callId: call.callId });
  else wsSend({ type: "call:end", callId: call.callId, reason: "hangup" });
  endCallLocal();
}
export function endCallLocal() {
  if (pc) { const conn = pc; pc = null; conn.onicecandidate = null; conn.ontrack = null; conn.onconnectionstatechange = null; try { conn.close(); } catch {} }
  if (localStream.value) { for (const t of localStream.value.getTracks()) { try { t.stop(); } catch {} } }
  localStream.value = null; remoteStream.value = null; pendingIce = []; state.call = null;
}
export function toggleCallMute() {
  const call = state.call; if (!call) return;
  call.muted = !call.muted;
  if (localStream.value) for (const t of localStream.value.getAudioTracks()) t.enabled = !call.muted;
}
export function toggleCallCamera() {
  const call = state.call; if (!call || call.mode !== "video") return;
  call.cameraOn = !call.cameraOn;
  if (localStream.value) for (const t of localStream.value.getVideoTracks()) t.enabled = call.cameraOn;
}
async function flushIce() {
  const list = pendingIce; pendingIce = [];
  if (!pc) return;
  for (const c of list) { try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch {} }
}
async function startOffer(callId) {
  if (!pc || !state.call || state.call.callId !== callId) return;
  try {
    const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
    wsSend({ type: "call:offer", callId, sdp: pc.localDescription });
  } catch (err) { toast("建立通话失败：" + (err.message || err), "error"); hangupCall(); }
}
async function handleOffer(msg) {
  if (!pc) return;
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    await flushIce();
    const answer = await pc.createAnswer(); await pc.setLocalDescription(answer);
    wsSend({ type: "call:answer", callId: msg.callId, sdp: pc.localDescription });
  } catch (err) { toast("建立通话失败：" + (err.message || err), "error"); hangupCall(); }
}
async function handleAnswer(msg) {
  if (!pc) return;
  try { await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp)); await flushIce(); }
  catch (err) { toast("建立通话失败：" + (err.message || err), "error"); hangupCall(); }
}
function handleCallSignal(msg) {
  const call = state.call;
  if (msg.type === "call:invite") {
    if (state.call) { wsSend({ type: "call:decline", callId: msg.callId, reason: "busy" }); return; }
    if (!msg.fromUser) return;
    state.call = { callId: msg.callId, direction: "incoming", mode: msg.mode === "video" ? "video" : "audio", peer: msg.fromUser, status: "incoming", muted: false, cameraOn: msg.mode === "video", startedAt: null };
    playPing();
    return;
  }
  if (!call || msg.callId !== call.callId) return;
  switch (msg.type) {
    case "call:ringing": if (call.direction === "outgoing") call.status = "ringing"; break;
    case "call:accepted": if (call.direction === "outgoing" && (call.status === "outgoing" || call.status === "ringing")) { call.status = "connecting"; startOffer(call.callId); } break;
    case "call:declined": toast("对方已拒绝通话", "info"); endCallLocal(); break;
    case "call:unavailable": toast(msg.reason === "offline" ? "对方当前离线，无法接通" : "对方暂时无法接听", "info"); endCallLocal(); break;
    case "call:ended": {
      if (msg.reason === "timeout") toast("对方无人接听", "info");
      else if (msg.reason === "answered_elsewhere") toast("对方已在其他设备接听", "info");
      endCallLocal(); break;
    }
    case "call:offer": handleOffer(msg); break;
    case "call:answer": handleAnswer(msg); break;
    case "call:ice": {
      if (!msg.candidate) break;
      if (pc && pc.remoteDescription) { pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {}); }
      else pendingIce.push(msg.candidate);
      break;
    }
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.activeId && state.isNearBottom) {
      const conv = state.conversations.find((c) => c.id === state.activeId);
      if (conv && conv.unread > 0) markRead(state.activeId);
    }
  });
}

// ---------- AI agents / credentials / device worker hosts ----------
function desktopBridge() { return (typeof window !== "undefined" && window.lanlinkDesktop) ? window.lanlinkDesktop : null; }
function localDeviceLabel() { try { return localStorage.getItem("lanlink.device") || "LANLink 桌面端"; } catch { return "LANLink 桌面端"; } }
export async function loadDesktopAiHosts() {
  const bridge = desktopBridge();
  if (!bridge || typeof bridge.aiHostsList !== "function") { state.ai.desktopHosts = []; return []; }
  try { const list = await bridge.aiHostsList(); state.ai.desktopHosts = Array.isArray(list) ? list : []; }
  catch { state.ai.desktopHosts = []; }
  return state.ai.desktopHosts;
}
export async function loadAiStatus() {
  state.ai.loading = true;
  try {
    state.ai.status = await api("/api/ai/status");
    state.ai.loaded = true; state.ai.error = "";
    await loadDesktopAiHosts();
  } catch (err) { state.ai.error = err.message || "无法加载 AI 助手配置"; }
  finally { state.ai.loading = false; }
  return state.ai.status;
}
export async function saveAiPersonalKey(apiKey) {
  try {
    const res = await api("/api/ai/me/key", { method: apiKey ? "PUT" : "DELETE", json: apiKey ? { apiKey } : undefined });
    toast(apiKey ? "个人 API Key 已加密保存" : "个人 API Key 已清除", "success");
    await loadAiStatus(); return res;
  } catch (err) { toast(err.message || "保存 API Key 失败", "error"); throw err; }
}
export async function saveAiPreferences(patch) {
  try { const res = await api("/api/ai/me/preferences", { method: "PUT", json: patch }); state.ai.status = res; return res; }
  catch (err) { toast(err.message || "保存 AI 偏好失败", "error"); throw err; }
}
export async function registerThisDeviceAsAiHost(options = {}) {
  const bridge = desktopBridge();
  if (!bridge || typeof bridge.aiHostAdd !== "function") throw new Error("只有 LANLink 桌面客户端可以登记为 AI 工作主机");
  const res = await api("/api/ai/hosts", { method: "POST", json: { name: localDeviceLabel(), platform: bridge.platform || "", version: state.config.version || "" } });
  try { await bridge.aiHostAdd({ id: res.host.id, token: res.token, name: res.host.name, serverUrl: location.origin }); }
  catch (err) { try { await api("/api/ai/hosts/" + res.host.id, { method: "DELETE" }); } catch {} throw err; }
  await loadAiStatus(); await loadDesktopAiHosts();
  if (!options.silent) toast("此设备已登记为 AI 工作主机", "success");
  return res.host;
}
let desktopAiEnrollPromise = null;
export function ensureDesktopAiHostEnrollment() {
  if (desktopAiEnrollPromise) return desktopAiEnrollPromise;
  desktopAiEnrollPromise = (async () => {
    const bridge = desktopBridge();
    if (!bridge || typeof bridge.aiHostAdd !== "function" || typeof bridge.aiHostsList !== "function") return null;
    if (!state.me || !state.token) return null;
    await loadDesktopAiHosts();
    let host = state.ai.desktopHosts.find((h) => h.serverUrl === location.origin && h.enabled !== false) || state.ai.desktopHosts.find((h) => h.serverUrl === location.origin);
    if (!host) {
      try { host = await registerThisDeviceAsAiHost({ silent: true }); }
      catch (err) { console.warn("[LANLink] 自动登记 AI 工作主机失败：", err && err.message || err); return null; }
    } else if (typeof bridge.aiHostResume === "function") {
      try { await bridge.aiHostResume(host.id); } catch {}
    }
    await loadDesktopAiHosts();
    return host;
  })().finally(() => { desktopAiEnrollPromise = null; });
  return desktopAiEnrollPromise;
}
export async function revokeAiHost(id) {
  try {
    await api("/api/ai/hosts/" + encodeURIComponent(id), { method: "DELETE" });
    const bridge = desktopBridge(); if (bridge && typeof bridge.aiHostRemove === "function") { try { await bridge.aiHostRemove(id); } catch {} }
    await loadAiStatus(); toast("AI 工作主机已移除", "success");
  } catch (err) { toast(err.message || "移除 AI 工作主机失败", "error"); throw err; }
}
export async function setDesktopAiHostEnabled(id, enabled) {
  const bridge = desktopBridge(); if (!bridge || typeof bridge.aiHostSetEnabled !== "function") throw new Error("仅桌面客户端可控制本机 AI 工作主机");
  try { await bridge.aiHostSetEnabled(id, !!enabled); await loadDesktopAiHosts(); }
  catch (err) { toast(err.message || "切换工作主机失败", "error"); throw err; }
}
export async function setDesktopAiHostRuntime(id, runtime) {
  const bridge = desktopBridge(); if (!bridge || typeof bridge.aiHostSetRuntime !== "function") throw new Error("仅桌面客户端可设置本机运行时");
  try { await bridge.aiHostSetRuntime(id, runtime); await loadDesktopAiHosts(); }
  catch (err) { toast(err.message || "保存本机运行时失败", "error"); throw err; }
}
export async function resumeDesktopAiHosts() {
  const bridge = desktopBridge(); if (!bridge || typeof bridge.aiHostResume !== "function") return;
  try { await bridge.aiHostResume(""); await loadDesktopAiHosts(); } catch {}
}
export async function loadAdminAi() {
  if (!state.me || state.me.role !== "admin") return null;
  state.admin.ai.loading = true;
  try {
    const [res, hostsRes] = await Promise.all([api("/api/admin/ai"), api("/api/admin/ai/hosts")]);
    state.admin.ai.settings = res.settings; state.admin.ai.agents = res.agents || []; state.admin.ai.hosts = hostsRes.hosts || []; state.admin.ai.companyKey = res.companyKey || { set: false, hint: "", updatedAt: null };
    state.admin.ai.providers = res.providers || []; state.admin.ai.upstreamLogs = res.upstreamLogs || []; state.admin.ai.companyModel = res.companyModel || null;
    state.admin.ai.loaded = true; return res;
  } catch (err) { toast(err.message || "加载 AI 管理设置失败", "error"); return null; }
  finally { state.admin.ai.loading = false; }
}
export async function saveAdminAiSettings(patch) {
  try { const res = await api("/api/admin/ai/settings", { method: "PUT", json: patch }); state.admin.ai.settings = res.settings; toast("AI 设置已保存", "success"); loadAiStatus().catch(() => {}); return res.settings; }
  catch (err) { toast(err.message || "保存 AI 设置失败", "error"); throw err; }
}
export async function saveAdminAiCompanyKey(apiKey) {
  try {
    const res = await api("/api/admin/ai/company-key", { method: apiKey ? "PUT" : "DELETE", json: apiKey ? { apiKey } : undefined });
    state.admin.ai.companyKey = res.companyKey; toast(apiKey ? "公司 API Key 已加密保存" : "公司 API Key 已清除", "success");
    loadAiStatus().catch(() => {}); return res.companyKey;
  } catch (err) { toast(err.message || "保存公司 API Key 失败", "error"); throw err; }
}
export async function createAiAgent(payload) {
  try { const res = await api("/api/admin/ai/agents", { method: "POST", json: payload }); state.admin.ai.agents.push(res.agent); toast("AI 助手已创建", "success"); loadAiStatus().catch(() => {}); return res.agent; }
  catch (err) { toast(err.message || "创建 AI 助手失败", "error"); throw err; }
}
export async function updateAiAgent(id, patch) {
  try {
    const res = await api("/api/admin/ai/agents/" + id, { method: "PUT", json: patch });
    const i = state.admin.ai.agents.findIndex((a) => a.id === id); if (i >= 0) state.admin.ai.agents[i] = res.agent;
    toast("AI 助手已更新", "success"); loadAiStatus().catch(() => {}); return res.agent;
  } catch (err) { toast(err.message || "更新 AI 助手失败", "error"); throw err; }
}
export async function disableAiAgent(id) {
  try {
    const res = await api("/api/admin/ai/agents/" + id, { method: "DELETE" });
    const i = state.admin.ai.agents.findIndex((a) => a.id === id); if (i >= 0) state.admin.ai.agents[i] = res.agent;
    toast("AI 助手已停用", "success"); loadAiStatus().catch(() => {}); return res.agent;
  } catch (err) { toast(err.message || "停用 AI 助手失败", "error"); throw err; }
}
export async function saveEmployeeHost(hostId, payload) {
  try {
    const res = await api("/api/admin/ai/hosts/" + encodeURIComponent(hostId) + "/employee", { method: "POST", json: payload });
    toast("员工 Agent 配置已保存", "success");
    await Promise.all([loadAdminAi(), loadDirectory(), loadAiStatus()]);
    return res;
  } catch (err) { toast(err.message || "保存员工 Agent 失败", "error"); throw err; }
}
export async function removeEmployeeBinding(hostId) {
  try {
    await api("/api/admin/ai/hosts/" + encodeURIComponent(hostId) + "/employee", { method: "DELETE" });
    toast("已解除员工 Agent 绑定", "success");
    await Promise.all([loadAdminAi(), loadDirectory(), loadAiStatus()]);
    return true;
  } catch (err) { toast(err.message || "解除员工 Agent 绑定失败", "error"); throw err; }
}

// ---------- AI company providers, unified model routes and failover ----------
const adminAiProviderBase = "/api/admin/ai/providers";
async function refreshAfterAiProviderChange() { await loadAdminAi(); loadAiStatus().catch(() => {}); }
export async function discoverAdminAiProviderModels(payload) {
  try { return await api(adminAiProviderBase + "/discover", { method: "POST", json: payload }); }
  catch (err) { toast(err.message || "获取可用模型失败", "error"); throw err; }
}
export async function createAdminAiProvider(payload) {
  try {
    const res = await api(adminAiProviderBase, { method: "POST", json: payload });
    toast("供应商已验证并保存", "success"); await refreshAfterAiProviderChange(); return res.provider;
  } catch (err) { toast(err.message || "创建供应商失败", "error"); throw err; }
}
export async function updateAdminAiProvider(id, payload) {
  try {
    const res = await api(adminAiProviderBase + "/" + id, { method: "PUT", json: payload });
    toast("供应商设置已保存", "success"); await refreshAfterAiProviderChange(); return res.provider;
  } catch (err) { toast(err.message || "保存供应商失败", "error"); throw err; }
}
export async function deleteAdminAiProvider(id) {
  try {
    await api(adminAiProviderBase + "/" + id, { method: "DELETE" });
    toast("供应商及其模型已删除", "success"); await refreshAfterAiProviderChange();
  } catch (err) { toast(err.message || "删除供应商失败", "error"); throw err; }
}
export async function addAdminAiProviderModels(id, payload) {
  try {
    const res = await api(adminAiProviderBase + "/" + id + "/models", { method: "POST", json: payload });
    toast("模型已添加", "success"); await refreshAfterAiProviderChange(); return res.provider;
  } catch (err) { toast(err.message || "添加模型失败", "error"); throw err; }
}
export async function updateAdminAiModel(id, payload) {
  try {
    const res = await api("/api/admin/ai/models/" + id, { method: "PUT", json: payload });
    await refreshAfterAiProviderChange(); return res.model;
  } catch (err) { toast(err.message || "更新模型失败", "error"); throw err; }
}
export async function deleteAdminAiModel(id) {
  try {
    await api("/api/admin/ai/models/" + id, { method: "DELETE" });
    toast("模型已删除", "success"); await refreshAfterAiProviderChange();
  } catch (err) { toast(err.message || "删除模型失败", "error"); throw err; }
}
export async function reorderAdminAiModels(ids) {
  try {
    const res = await api("/api/admin/ai/models/reorder", { method: "POST", json: { ids } });
    state.admin.ai.providers = res.providers || state.admin.ai.providers;
    toast("模型调用顺序已更新", "success"); await refreshAfterAiProviderChange(); return res.providers;
  } catch (err) { toast(err.message || "调整模型顺序失败", "error"); throw err; }
}

// ---------- v1.8 org positions, agent supervision and DSH upgrades ----------
export async function loadOrgAgents() {
  state.org.loading = true;
  try {
    const res = await api("/api/org/agents");
    state.org.agents = res.agents || [];
    state.org.loaded = true;
    return state.org.agents;
  } catch (err) { toast(err.message || "加载员工 Agent 失败", "error"); return []; }
  finally { state.org.loading = false; }
}
export async function loadAdminPositions() {
  if (!state.me || state.me.role !== "admin") return [];
  const res = await api("/api/admin/positions");
  state.admin.positions = res.positions || [];
  state.org.positions = state.admin.positions;
  return state.admin.positions;
}
export async function createPosition(payload) {
  const res = await api("/api/admin/positions", { method: "POST", json: payload });
  await loadAdminPositions(); return res.position;
}
export async function updatePosition(id, payload) {
  const res = await api("/api/admin/positions/" + id, { method: "PUT", json: payload });
  await loadAdminPositions(); return res.position;
}
export async function deletePosition(id) {
  const res = await api("/api/admin/positions/" + id, { method: "DELETE" });
  await Promise.all([loadAdminPositions(), loadDirectory(), state.org.loaded ? loadOrgAgents() : Promise.resolve()]);
  return res;
}
export async function assignUserPosition(userId, positionId) {
  const res = await api("/api/admin/users/" + userId + "/position", { method: "PUT", json: { positionId: positionId || null } });
  await Promise.all([loadDirectory(), loadAdminPositions(), state.org.loaded ? loadOrgAgents() : Promise.resolve()]);
  return res.user;
}
export async function loadAgentWork(agentId, limit = 200) {
  return await api("/api/org/agents/" + agentId + "/work?limit=" + encodeURIComponent(limit));
}
export async function dispatchAgentWork(agentId, message) {
  const res = await api("/api/org/agents/" + agentId + "/dispatch", { method: "POST", json: { message } });
  loadConversations().catch(() => {});
  return res;
}
export async function loadDshUpgrade() {
  if (!state.me || state.me.role !== "admin") return null;
  state.admin.dshUpgrade.loading = true;
  try {
    const status = await api("/api/admin/dsh-upgrade");
    state.admin.dshUpgrade.status = status; state.admin.dshUpgrade.loaded = true;
    return status;
  } catch (err) { toast(err.message || "加载 DSH 升级状态失败", "error"); return null; }
  finally { state.admin.dshUpgrade.loading = false; }
}
export async function checkDshUpgrade() {
  const status = await api("/api/admin/dsh-upgrade/check", { method: "POST" });
  state.admin.dshUpgrade.status = status; state.admin.dshUpgrade.loaded = true; return status;
}
export async function installDshUpgrade(version) {
  const status = await api("/api/admin/dsh-upgrade/install", { method: "POST", json: { version } });
  state.admin.dshUpgrade.status = status; state.admin.dshUpgrade.loaded = true; return status;
}
export async function rollbackDshUpgrade() {
  const status = await api("/api/admin/dsh-upgrade/rollback", { method: "POST" });
  state.admin.dshUpgrade.status = status; state.admin.dshUpgrade.loaded = true; return status;
}
export async function resetBundledDsh() {
  const status = await api("/api/admin/dsh-upgrade/reset-bundled", { method: "POST" });
  state.admin.dshUpgrade.status = status; state.admin.dshUpgrade.loaded = true; return status;
}

if (typeof window !== "undefined" && window.lanlinkDesktop && typeof window.lanlinkDesktop.onAiHostStatus === "function" && !window.__lanlinkAiHostBound) {
  window.__lanlinkAiHostBound = true;
  try { window.lanlinkDesktop.onAiHostStatus((list) => { state.ai.desktopHosts = Array.isArray(list) ? list : []; }); } catch {}
}

// ---------- Signed release updates ----------
function desktopUpdate() { try { return window.lanlinkDesktop?.update || null; } catch { return null; } }
export function updateBridgeAvailable() { return !!desktopUpdate()?.status; }
function applyUpdateNotice(msg) {
  if (msg?.type !== "update:notice") return; state.update.notice = { ...msg }; state.update.loaded = true; state.update.error = "";
  if (updateBridgeAvailable()) { bindDesktopUpdate(); return; }
  if (state.update.client === "server") state.update.status = { ...(state.update.status || {}), ...msg };
  const ver = msg.latest || msg.release?.latest;
  if (msg.release?.available && ver && localStorage.getItem("lanlink.update.seen." + ver) !== state.config.siteName) {
    localStorage.setItem("lanlink.update.seen." + ver,state.config.siteName); toast("发现新版本 LANLink " + ver + "，可在更新中心获取", "info", 6500);
    try { if ("Notification" in window && Notification.permission === "granted") new Notification("LANLink 有可用更新", { body: "v" + ver + " · 前往更新中心查看发布说明" }); } catch {}
  }
}
function syncUpdateBridge(status) {
  state.update.status = { ...(status || {}) }; state.update.loaded=true;
}
export async function bindDesktopUpdate() {
  const b=desktopUpdate(); if(!b||state.update.desktopBound)return; state.update.desktopBound=true;
  if(typeof b.onStatus!=="function" || typeof b.status!=="function")return;
  b.onStatus(s=>syncUpdateBridge(s));
  try{syncUpdateBridge(await b.status());}catch(err){state.update.error=err.message||"读取客户端版本失败";}
}
export async function checkForUpdates(manual=false) {
  if (!state.me || state.update.checking) return;
  const bridge=desktopUpdate(); const shell=(()=>{try{return window.lanlinkDesktop||null}catch{return null}})();
  state.update.client=bridge?"desktop":shell?"native":state.me.role==="admin"?"server":"web"; state.update.checking=true;
  try{
    if(updateBridgeAvailable() && typeof bridge.check==="function"){bindDesktopUpdate();syncUpdateBridge(await bridge.check(manual));}
    else if(state.update.client==="desktop"){
      const q=new URLSearchParams({version:state.config.version||"0.0.0",kind:"current",platform:window.lanlinkDesktop.platform||"win32",arch:window.lanlinkDesktop.arch||"x64",server:location.origin});
      const r=await api("/api/updates/client?"+q); state.update.status={...r,canInstall:false};state.update.notice={...r,type:"update:notice"};state.update.loaded=true;
    } else if(state.update.client==="native"){
      let version=shell.appVersion||state.config.version||"0.0.0";
      if(typeof shell.getConnectState==="function"){try{const cs=await shell.getConnectState();if(cs&&cs.appVersion)version=cs.appVersion;}catch{}}
      const q=new URLSearchParams({version,kind:"current",platform:shell.platform||"unknown",arch:shell.arch||"unknown",server:location.origin});
      const r=await api("/api/updates/client?"+q); state.update.status={...r,canInstall:false};state.update.notice={...r,type:"update:notice"};state.update.loaded=true;
    } else {
      const r=await api(state.update.client==="server"?"/api/admin/updates/check":"/api/updates/status",state.update.client==="server"?{method:"POST",json:{}}:{});
      if(state.update.client==="server")state.update.status=r; else state.update.notice=r;state.update.loaded=true;
    }
    if(manual)toast("版本检查完成","success");
  }catch(err){state.update.error=err.message||"版本检查失败";if(manual)toast(state.update.error,"error");}
  finally{state.update.checking=false;}
}
export async function installUpdateLatest() {
  if(state.update.busy)return;const b=desktopUpdate();const st=state.update.status||{};
  state.update.busy=true; state.update.error="";
  try{
    const desktopBridge=updateBridgeAvailable()&&typeof desktopUpdate().status==="function";
    if(state.update.client==="native" || state.update.client==="web" || /iPhone|iPad|Android|HarmonyOS/i.test(navigator.userAgent)){throw Error("此原生客户端或网页端请前往官方发布页下载当前设备的完整安装包手动更新");}
    if(b && updateBridgeAvailable()){if(typeof b.check!=="function")throw Error(state.update.client==="server"?"请在运行 LANLink 服务端的电脑本机管理后台执行更新":"此客户端版本不支持一键更新，请下载官方安装包覆盖使用");
    if(state.update.client==="server"){syncUpdateBridge(await api("/api/admin/updates/install",{method:"POST",json:{}}));toast("服务端更新已开始，下载和校验期间仍可继续使用","success");return;}if(!st.available && !st.canInstall)throw Error(st.reason==="not-packaged"?"此平台/客户端类型暂无签名安装包，请使用对应发布包":"暂无已校验的签名更新包，请先检查更新");syncUpdateBridge(await b.install());toast("正在验证安装包并准备重启，请保存正在编辑的内容","success");}
    else {if(!st.canInstall||!state.me||state.me.role!=="admin")throw Error("请在运行服务端的本机管理后台点击更新");syncUpdateBridge(await api("/api/admin/updates/install",{method:"POST",json:{}}));toast("服务端更新已开始，下载和校验期间仍可继续使用","success");}
  }catch(err){state.update.error=err.message||"无法启动更新";toast(state.update.error,"error");}
  finally{state.update.busy=false;}
}
export async function cancelUpdate() {
  const b=desktopUpdate();try{const out=b?await b.cancel():await api("/api/admin/updates/cancel",{method:"POST"});toast(out?.ok===false?"当前无法取消下载":"已取消下载","info");if(b&&out)syncUpdateBridge(out);}catch(err){toast(err.message||"取消失败","error");}
}
export function openUpdateDownload(url) {
  let href=null;try{const u=new URL(url);href=u.href;}catch{} if(!href)return;
  const b=desktopUpdate();if(b?.openExternal)b.openExternal(href);else window.open(href,"_blank","noopener");
}
