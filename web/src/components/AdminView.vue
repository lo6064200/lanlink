<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { state, loadAdmin, loadDirectory, refreshMe, saveAdminSettings, openConversation, toast, isOnline } from "../store/index.js";
import { api } from "../utils/http.js";
import { LayoutDashboard, Settings, Users, Network, MessagesSquare, ShieldCheck, UserPlus, Search, RefreshCw, Save, Pencil, Trash2, Ban, KeyRound, Loader2, ChevronRight, Building2, RadioTower, Megaphone, VolumeX, ShieldAlert, X, Check, Info, UserCheck, Plus, Bot, Puzzle, LockKeyhole, Layers, ArrowUpCircle } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import AdminAiPanel from "./AdminAiPanel.vue";
import AdminPluginsPanel from "./AdminPluginsPanel.vue";
import AdminFrpPanel from "./AdminFrpPanel.vue";
import AdminPositionsPanel from "./AdminPositionsPanel.vue";
import AdminDshUpgradePanel from "./AdminDshUpgradePanel.vue";
import { avatarBackground, fmtListTime, fmtLastSeen } from "../utils/format.js";

const sections = [
  { key: "overview", label: "概览", icon: LayoutDashboard },
  { key: "settings", label: "系统设置", icon: Settings },
  { key: "frp", label: "公网接入", icon: RadioTower },
  { key: "users", label: "成员管理", icon: Users },
  { key: "departments", label: "部门架构", icon: Network },
  { key: "groups", label: "群聊管理", icon: MessagesSquare },
  { key: "ai", label: "AI 助手", icon: Bot },
  { key: "positions", label: "职位等级", icon: Layers },
  { key: "dsh", label: "DSH 升级", icon: ArrowUpCircle },
  { key: "plugins", label: "服务端插件", icon: Puzzle },
];
const section = ref(sections.some((s) => s.key === state.admin.sub) ? state.admin.sub : "overview");
watch(section, (v) => { state.admin.sub = v; });

const refreshing = ref(false);
const activeUsers = computed(() => state.users.filter((u) => !u.banned));
const onlineUsers = computed(() => state.users.filter((u) => isOnline(u.id) || u.online));
const bannedUsers = computed(() => state.users.filter((u) => u.banned));
const adminCount = computed(() => state.users.filter((u) => u.role === "admin").length);
const modeLabel = computed(() => (state.config.mode === "community" ? "社区模式" : "企业模式"));
const registrationLabel = computed(() => ({ closed: "关闭注册", approval: "申请审核", open: "开放注册" }[state.config.registrationMode || (state.config.allowRegistration ? "open" : "closed")] || "关闭注册"));

async function refreshAll(silent = false) {
  refreshing.value = true;
  try {
    await Promise.all([loadAdmin(), loadDirectory(), loadRegRequests()]);
    if (!silent) toast("管理数据已刷新", "success");
  } catch (err) { toast(err.message || "刷新管理数据失败", "error"); }
  finally { refreshing.value = false; }
}
onMounted(() => { refreshAll(true); });

/* ---------- Settings ---------- */
const settingsForm = ref({ siteName: "", mode: "enterprise", registrationMode: "closed", allowUserCreateGroup: true, friendOnlyGroupMembers: false, maxUploadMb: 50, sensitiveWords: "" });
const savingSettings = ref(false);
watch(() => state.admin.settings, (s) => {
  if (!s) return;
  settingsForm.value = {
    siteName: s.siteName || "",
    mode: s.mode || "enterprise",
    registrationMode: s.registrationMode || (s.allowRegistration ? "open" : "closed"),
    allowUserCreateGroup: !!s.allowUserCreateGroup,
    friendOnlyGroupMembers: !!s.friendOnlyGroupMembers,
    maxUploadMb: Number(s.maxUploadMb) || 50,
    sensitiveWords: s.sensitiveWords || "",
  };
}, { immediate: true });
async function saveSettings() {
  if (!settingsForm.value.siteName.trim()) { toast("站点名称不能为空", "error"); return; }
  const mb = Number(settingsForm.value.maxUploadMb);
  if (!Number.isFinite(mb) || mb < 1 || mb > 200) { toast("上传大小限制需为 1–200 MB", "error"); return; }
  savingSettings.value = true;
  try {
    await saveAdminSettings({ ...settingsForm.value, siteName: settingsForm.value.siteName.trim(), maxUploadMb: Math.round(mb) });
    toast("系统设置已保存并同步到所有在线用户", "success");
  } catch (err) { toast(err.message || "保存设置失败", "error"); }
  finally { savingSettings.value = false; }
}

/* ---------- Users ---------- */
const regRequests = ref([]);
const regPendingCount = ref(0);
const regFilter = ref("pending");
const regNote = ref("");
const regBusyId = ref(null);
async function loadRegRequests() {
  const res = await api("/api/admin/registration-requests?status=" + encodeURIComponent(regFilter.value));
  regRequests.value = res.requests || []; regPendingCount.value = res.pendingCount || 0;
}
watch(regFilter, () => { loadRegRequests().catch((err) => toast(err.message || "加载注册申请失败", "error")); });
watch(() => state.users, () => { if (state.me?.role === "admin") loadRegRequests().catch(() => {}); });
async function reviewRegistration(request, action) {
  if (action === "reject" && !window.confirm("确定拒绝 " + request.nickname + "（@" + request.username + "）的注册申请吗？")) return;
  regBusyId.value = request.id;
  try {
    await api("/api/admin/registration-requests/" + request.id + "/" + action, { method: "POST", json: { reviewNote: regNote.value.trim() } });
    toast(action === "approve" ? "已通过注册申请，账号创建成功" : "已拒绝注册申请", "success");
    regNote.value = "";
    if (action === "approve") await loadDirectory();
    await loadRegRequests();
  } catch (err) { toast(err.message || "审核注册申请失败", "error"); }
  finally { regBusyId.value = null; }
}
const userQuery = ref("");
const userFilter = ref("all");
const filteredUsers = computed(() => {
  const q = userQuery.value.trim().toLowerCase();
  return state.users.filter((u) => {
    if (userFilter.value === "admin" && u.role !== "admin") return false;
    if (userFilter.value === "banned" && !u.banned) return false;
    if (userFilter.value === "active" && u.banned) return false;
    if (!q) return true;
    return [u.nickname, u.username, u.title, u.departmentName].some((v) => String(v || "").toLowerCase().includes(q));
  });
});
function deptName(id) { const d = state.departments.find((x) => x.id === id); return d ? d.name : "未分配部门"; }
const editUser = ref(null);
const editUserForm = ref({ nickname: "", title: "", role: "member", departmentId: "" });
function openEditUser(u) {
  editUser.value = u;
  editUserForm.value = { nickname: u.nickname || "", title: u.title || "", role: u.role || "member", departmentId: u.departmentId ?? "" };
}
async function saveEditUser() {
  const u = editUser.value; if (!u) return;
  const f = editUserForm.value;
  if (!f.nickname.trim()) { toast("昵称不能为空", "error"); return; }
  try {
    await api("/api/admin/users/" + u.id, { method: "PUT", json: { nickname: f.nickname.trim(), title: f.title.trim(), role: f.role, departmentId: f.departmentId === "" ? null : f.departmentId } });
    toast("成员资料已更新", "success"); editUser.value = null;
    await loadDirectory();
    if (u.id === state.me?.id) await refreshMe();
    await loadAdmin();
  } catch (err) { toast(err.message || "保存成员失败", "error"); }
}
const createOpen = ref(false);
const createForm = ref({ username: "", password: "", nickname: "", title: "", role: "member", departmentId: "" });
function openCreateUser() { createForm.value = { username: "", password: "", nickname: "", title: "", role: "member", departmentId: "" }; createOpen.value = true; }
async function createUser() {
  const f = createForm.value;
  if (!f.username.trim() || !f.password) { toast("请填写用户名和初始密码", "error"); return; }
  try {
    await api("/api/admin/users", { method: "POST", json: { username: f.username.trim(), password: f.password, nickname: f.nickname.trim() || f.username.trim(), title: f.title.trim(), role: f.role, departmentId: f.departmentId === "" ? null : f.departmentId } });
    toast("成员已创建，首次登录需修改密码", "success"); createOpen.value = false;
    await loadDirectory();
  } catch (err) { toast(err.message || "创建成员失败", "error"); }
}
const banTarget = ref(null);
const banReason = ref("");
function openBan(u) { banTarget.value = u; banReason.value = ""; }
async function confirmBan() {
  const u = banTarget.value; if (!u) return;
  try {
    await api("/api/admin/users/" + u.id + "/ban", { method: "POST", json: { banned: true, reason: banReason.value.trim() } });
    toast("已封禁 " + u.nickname, "success"); banTarget.value = null; await loadDirectory();
  } catch (err) { toast(err.message || "封禁失败", "error"); }
}
async function unbanUser(u) {
  if (!window.confirm("确定解除「" + u.nickname + "」的封禁吗？")) return;
  try {
    await api("/api/admin/users/" + u.id + "/ban", { method: "POST", json: { banned: false } });
    toast("已解除封禁", "success"); await loadDirectory();
  } catch (err) { toast(err.message || "解封失败", "error"); }
}
const resetTarget = ref(null);
const resetPassword = ref("");
function openReset(u) { resetTarget.value = u; resetPassword.value = ""; }
async function confirmReset() {
  const u = resetTarget.value; if (!u) return;
  if (resetPassword.value.length < 6 || resetPassword.value.length > 128) { toast("新密码需为 6–128 位", "error"); return; }
  try {
    await api("/api/admin/users/" + u.id + "/reset-password", { method: "POST", json: { newPassword: resetPassword.value } });
    toast("密码已重置，该成员的所有登录设备已下线", "success"); resetTarget.value = null; await loadDirectory();
  } catch (err) { toast(err.message || "重置密码失败", "error"); }
}
const userFilters = computed(() => [
  { key: "all", label: "全部", count: state.users.length },
  { key: "active", label: "正常", count: activeUsers.value.length },
  { key: "admin", label: "管理员", count: adminCount.value },
  { key: "banned", label: "已封禁", count: bannedUsers.value.length },
]);

/* ---------- Departments ---------- */
const deptRows = computed(() => {
  const children = new Map(); const roots = [];
  const byId = new Map(state.departments.map((d) => [d.id, d]));
  for (const d of state.departments) {
    if (d.parentId && byId.has(d.parentId) && d.parentId !== d.id) {
      if (!children.has(d.parentId)) children.set(d.parentId, []);
      children.get(d.parentId).push(d);
    } else roots.push(d);
  }
  const sorter = (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || String(a.name).localeCompare(String(b.name), "zh-CN");
  roots.sort(sorter);
  for (const arr of children.values()) arr.sort(sorter);
  const out = []; const seen = new Set();
  function walk(list, depth) { for (const d of list) { if (seen.has(d.id)) continue; seen.add(d.id); out.push({ ...d, depth, childrenCount: (children.get(d.id) || []).length }); walk(children.get(d.id) || [], depth + 1); } }
  walk(roots, 0);
  for (const d of state.departments) if (!seen.has(d.id)) out.push({ ...d, depth: 0, childrenCount: 0 });
  return out;
});
const newDeptName = ref("");
const newDeptParent = ref("");
const creatingDept = ref(false);
async function createDept() {
  if (!newDeptName.value.trim()) { toast("请输入部门名称", "error"); return; }
  creatingDept.value = true;
  try {
    await api("/api/admin/departments", { method: "POST", json: { name: newDeptName.value.trim(), parentId: newDeptParent.value === "" ? null : newDeptParent.value } });
    toast("部门已创建", "success"); newDeptName.value = ""; newDeptParent.value = ""; await loadDirectory();
  } catch (err) { toast(err.message || "创建部门失败", "error"); }
  finally { creatingDept.value = false; }
}
const editingDept = ref(null);
const editingDeptForm = ref({ name: "", parentId: "" });
function openEditDept(d) { editingDept.value = d; editingDeptForm.value = { name: d.name, parentId: d.parentId ?? "" }; }
async function saveDept() {
  const d = editingDept.value; if (!d) return;
  if (!editingDeptForm.value.name.trim()) { toast("部门名称不能为空", "error"); return; }
  try {
    await api("/api/admin/departments/" + d.id, { method: "PUT", json: { name: editingDeptForm.value.name.trim(), parentId: editingDeptForm.value.parentId === "" ? null : editingDeptForm.value.parentId } });
    toast("部门已更新", "success"); editingDept.value = null; await loadDirectory();
  } catch (err) { toast(err.message || "更新部门失败", "error"); }
}
async function deleteDept(d) {
  if (!window.confirm("确定删除部门「" + d.name + "」吗？该部门成员将变为未分配，子部门将升级为顶级部门。")) return;
  try { await api("/api/admin/departments/" + d.id, { method: "DELETE" }); toast("部门已删除", "success"); await loadDirectory(); }
  catch (err) { toast(err.message || "删除部门失败", "error"); }
}
function deptMemberCount(id) { return state.users.filter((u) => u.departmentId === id).length; }

/* ---------- Groups ---------- */
async function viewGroup(g) {
  await openConversation(g.id);
  state.ui.groupInfoOpen = true;
}
</script>

<template>
  <div class="page-view admin-view">
    <header class="page-head">
      <div>
        <p class="eyebrow">管理后台</p>
        <h1 class="page-title">掌控你的局域网工作空间</h1>
        <p class="page-desc">管理成员、部门、群聊和平台规则。所有变更即时生效。</p>
      </div>
      <button class="btn btn-ghost" type="button" :disabled="refreshing" @click="refreshAll()"><Loader2 v-if="refreshing" :size="15" class="spin" /><RefreshCw v-else :size="15" /> 刷新数据</button>
    </header>

    <div class="admin-layout">
      <nav class="admin-nav panel" aria-label="管理后台导航">
        <button v-for="s in sections" :key="s.key" type="button" class="admin-nav-item" :class="{ active: section === s.key }" @click="section = s.key">
          <component :is="s.icon" :size="17" /><span>{{ s.label }}</span><ChevronRight :size="14" class="admin-nav-chevron" />
        </button>
        <div class="admin-nav-foot"><ShieldCheck :size="15" /><span>当前身份：系统管理员</span></div>
      </nav>

      <div class="admin-content">
        <template v-if="section === 'overview'">
          <div class="admin-hero panel">
            <div class="admin-hero-text">
              <span class="admin-mode-pill"><RadioTower :size="14" /> {{ modeLabel }}</span>
              <h2>{{ state.config.siteName || "邻语 LANLink" }}</h2>
              <p>无需公网，无需云服务。团队成员只要连接同一个局域网，就能在电脑和手机浏览器中即时沟通。</p>
              <div class="admin-hero-actions">
                <button class="btn btn-primary btn-sm" type="button" @click="section = 'settings'"><Settings :size="15" /> 调整系统设置</button>
                <button class="btn btn-ghost btn-sm" type="button" @click="section = 'users'"><Users :size="15" /> 管理成员</button>
              </div>
            </div>
            <div class="admin-hero-art" aria-hidden="true">
              <div class="hero-orb orb-a"></div><div class="hero-orb orb-b"></div>
              <div class="hero-card"><ShieldCheck :size="28" /><strong>LANLink Admin</strong><span>局域网 · 安全 · 即时</span></div>
            </div>
          </div>

          <div class="admin-stats">
            <button class="admin-stat-card panel" type="button" @click="section = 'users'"><span class="stat-icon teal"><Users :size="20" /></span><div><strong>{{ state.users.length }}</strong><span>成员总数</span></div><em>{{ activeUsers.length }} 人正常</em></button>
            <button class="admin-stat-card panel" type="button" @click="section = 'users'"><span class="stat-icon green"><RadioTower :size="20" /></span><div><strong>{{ onlineUsers.length }}</strong><span>当前在线</span></div><em>实时在线状态</em></button>
            <button class="admin-stat-card panel" type="button" @click="section = 'groups'"><span class="stat-icon blue"><MessagesSquare :size="20" /></span><div><strong>{{ state.admin.groups.length }}</strong><span>群聊总数</span></div><em>查看群聊详情</em></button>
            <button class="admin-stat-card panel" type="button" @click="section = 'departments'"><span class="stat-icon violet"><Network :size="20" /></span><div><strong>{{ state.departments.length }}</strong><span>部门数量</span></div><em>{{ adminCount }} 位管理员</em></button>
          </div>

          <div class="admin-overview-grid">
            <section class="panel admin-overview-card">
              <div class="admin-card-head"><div><h2>运营策略</h2><p>当前平台模式与成员权限</p></div><button class="btn btn-ghost btn-sm" type="button" @click="section = 'settings'">修改 <ChevronRight :size="14" /></button></div>
              <div class="overview-policy-list">
                <div><span>运行模式</span><strong>{{ modeLabel }}</strong></div>
                <div><span>注册方式</span><strong :class="{ on: (state.config.registrationMode || (state.config.allowRegistration ? 'open' : 'closed')) !== 'closed' }">{{ registrationLabel }}</strong></div>
                <div><span>成员创建群聊</span><strong :class="{ on: state.config.allowUserCreateGroup }">{{ state.config.allowUserCreateGroup ? "允许" : "仅管理员" }}</strong></div>
                <div><span>仅同群成员加好友</span><strong :class="{ on: state.config.friendOnlyGroupMembers }">{{ state.config.friendOnlyGroupMembers ? "开启" : "关闭" }}</strong></div>
                <div><span>单文件上传上限</span><strong>{{ state.config.maxUploadMb }} MB</strong></div>
              </div>
            </section>
            <section class="panel admin-overview-card">
              <div class="admin-card-head"><div><h2>最近群聊</h2><p>平台内已创建的群聊</p></div><button class="btn btn-ghost btn-sm" type="button" @click="section = 'groups'">全部 <ChevronRight :size="14" /></button></div>
              <div v-if="state.admin.groups.length === 0" class="overview-empty">暂无群聊</div>
              <div v-else class="overview-group-list">
                <button v-for="g in state.admin.groups.slice(0, 5)" :key="g.id" type="button" class="overview-group-row" @click="viewGroup(g)">
                  <span class="group-avatar mini" :style="{ background: avatarBackground(g.name || '群聊') }"><MessagesSquare :size="16" /></span>
                  <span class="overview-group-name">{{ g.name }}<em>群主：{{ g.ownerName }} · {{ g.memberCount }} 人</em></span>
                  <ChevronRight :size="15" />
                </button>
              </div>
            </section>
          </div>
        </template>

        <section v-else-if="section === 'settings'" class="admin-section">
          <div class="admin-card-head"><div><h2>系统设置</h2><p>调整站点信息、运行模式与安全策略，保存后实时同步到所有在线用户。</p></div></div>
          <form class="panel admin-settings-card" @submit.prevent="saveSettings">
            <div class="settings-group">
              <h3>基础信息</h3>
              <label class="field-label">站点名称</label>
              <input v-model="settingsForm.siteName" class="input" maxlength="40" placeholder="邻语 LANLink" />
              <p class="field-hint">显示在登录页、侧边栏和浏览器标题中，最多 40 个字符。</p>
            </div>
            <div class="settings-group">
              <h3>运行模式</h3>
              <div class="mode-cards">
                <label class="mode-card" :class="{ active: settingsForm.mode === 'enterprise' }"><input type="radio" v-model="settingsForm.mode" value="enterprise" /><Building2 :size="22" /><strong>企业模式</strong><span>适合公司内部使用。成员通常由管理员创建，强调部门与组织架构。</span></label>
                <label class="mode-card" :class="{ active: settingsForm.mode === 'community' }"><input type="radio" v-model="settingsForm.mode" value="community" /><Users :size="22" /><strong>社区模式</strong><span>适合社群与开放组织。可允许成员自助注册，更强调自由交流。</span></label>
              </div>
            </div>
            <div class="settings-group">
              <h3>成员与群聊权限</h3>
              <label class="field-label">注册方式</label>
              <div class="mode-cards registration-mode-cards">
                <label class="mode-card" :class="{ active: settingsForm.registrationMode === 'closed' }"><input type="radio" v-model="settingsForm.registrationMode" value="closed" /><LockKeyhole :size="22" /><strong>关闭注册</strong><span>仅管理员可以创建账号，登录页不显示注册入口。</span></label>
                <label class="mode-card" :class="{ active: settingsForm.registrationMode === 'approval' }"><input type="radio" v-model="settingsForm.registrationMode" value="approval" /><ShieldCheck :size="22" /><strong>申请审核</strong><span>访客提交注册申请，管理员在「成员管理」中通过后才创建账号。</span></label>
                <label class="mode-card" :class="{ active: settingsForm.registrationMode === 'open' }"><input type="radio" v-model="settingsForm.registrationMode" value="open" /><UserPlus :size="22" /><strong>开放注册</strong><span>访客提交后立即创建账号并登录，适合可信内网或社区。</span></label>
              </div>
              <label class="setting-toggle"><div><strong>允许成员创建群聊</strong><p>关闭后只有系统管理员可以创建群聊，已有群聊不受影响。</p></div><span class="switch-wrap"><input v-model="settingsForm.allowUserCreateGroup" type="checkbox" /><span class="switch-track"></span></span></label>
              <label class="setting-toggle"><div><strong>仅允许同群成员加好友</strong><p>开启后普通成员只能添加共同群聊中的成员为好友，管理员不受限制。</p></div><span class="switch-wrap"><input v-model="settingsForm.friendOnlyGroupMembers" type="checkbox" /><span class="switch-track"></span></span></label>
            </div>
            <div class="settings-group">
              <h3>文件与内容安全</h3>
              <label class="field-label">单文件上传上限（MB）</label>
              <input v-model.number="settingsForm.maxUploadMb" class="input narrow-input" type="number" min="1" max="200" step="1" />
              <p class="field-hint">可设置 1–200 MB。聊天中的图片、文件、语音和视频都受此限制。</p>
              <label class="field-label">敏感词列表</label>
              <textarea v-model="settingsForm.sensitiveWords" class="input textarea" rows="5" maxlength="5000" placeholder="每行一个敏感词，也可以使用逗号分隔"></textarea>
              <p class="field-hint">发送消息时命中的敏感词会被自动替换为星号，并在消息上显示“敏感词已过滤”。</p>
            </div>
            <div class="settings-save-bar">
              <span><Info :size="15" /> 保存后设置会立即生效，无需重启服务器。</span>
              <button class="btn btn-primary" type="submit" :disabled="savingSettings"><Loader2 v-if="savingSettings" :size="16" class="spin" /><Save v-else :size="16" /> 保存设置</button>
            </div>
          </form>
        </section>

        <section v-else-if="section === 'users'" class="admin-section">
          <div class="admin-card-head">
            <div><h2>成员管理</h2><p>创建、编辑、封禁成员，或重置成员的登录密码。</p></div>
            <button class="btn btn-primary btn-sm" type="button" @click="openCreateUser"><UserPlus :size="15" /> 新增成员</button>
          </div>
          <div class="panel admin-registration-panel">
            <div class="admin-registration-head">
              <div><h3><ShieldCheck :size="17" /> 注册申请审核 <span v-if="regPendingCount > 0" class="admin-reg-count">{{ regPendingCount }}</span></h3><p>审核模式下，访客提交的用户名、昵称和密码会保存在待审队列中，通过后才会创建账号。</p></div>
              <button class="btn btn-ghost btn-sm" type="button" @click="loadRegRequests()"><RefreshCw :size="14" /> 刷新</button>
            </div>
            <div class="admin-filter-chips">
              <button v-for="f in [{ key: 'pending', label: '待审核' }, { key: 'approved', label: '已通过' }, { key: 'rejected', label: '已拒绝' }, { key: 'all', label: '全部' }]" :key="f.key" type="button" class="filter-chip" :class="{ active: regFilter === f.key }" @click="regFilter = f.key">{{ f.label }}</button>
            </div>
            <div v-if="regFilter === 'pending' && regPendingCount > 0" class="admin-reg-note"><input v-model="regNote" class="input" maxlength="300" placeholder="审核备注（选填，会随本次通过或拒绝一起记录）" /></div>
            <div v-if="regRequests.length === 0" class="admin-reg-empty">{{ regFilter === 'pending' ? '当前没有待审核的注册申请' : '没有符合条件的注册申请' }}</div>
            <div v-else class="admin-reg-list">
              <article v-for="r in regRequests" :key="r.id" class="admin-reg-row">
                <div class="admin-reg-main"><strong>{{ r.nickname || r.username }}</strong><span class="admin-reg-username">@{{ r.username }}</span><span class="admin-reg-time">{{ fmtListTime(r.createdAt) }}</span></div>
                <p v-if="r.note" class="admin-reg-request-note">申请说明：{{ r.note }}</p>
                <div class="admin-reg-status" :class="r.status">{{ r.status === 'pending' ? '待审核' : r.status === 'approved' ? '已通过' : '已拒绝' }}<span v-if="r.reviewNote"> · {{ r.reviewNote }}</span></div>
                <div v-if="r.status === 'pending'" class="admin-reg-actions"><button class="btn btn-primary btn-sm" type="button" :disabled="regBusyId === r.id" @click="reviewRegistration(r, 'approve')"><Loader2 v-if="regBusyId === r.id" :size="14" class="spin" /><Check v-else :size="14" /> 通过并创建账号</button><button class="btn btn-ghost btn-sm danger" type="button" :disabled="regBusyId === r.id" @click="reviewRegistration(r, 'reject')"><X :size="14" /> 拒绝</button></div>
              </article>
            </div>
          </div>
          <div class="panel admin-users-panel">
            <div class="admin-toolbar">
              <div class="search-box admin-search"><Search :size="16" /><input v-model="userQuery" type="search" placeholder="搜索姓名、用户名、职位或部门…" aria-label="搜索成员" /></div>
              <div class="admin-filter-chips">
                <button v-for="f in userFilters" :key="f.key" type="button" class="filter-chip" :class="{ active: userFilter === f.key }" @click="userFilter = f.key">{{ f.label }} <span>{{ f.count }}</span></button>
              </div>
            </div>
            <div v-if="filteredUsers.length === 0" class="panel-empty"><Users :size="28" /><p>没有找到符合条件的成员</p></div>
            <div v-else class="admin-user-list">
              <article v-for="u in filteredUsers" :key="u.id" class="admin-user-row" :class="{ banned: u.banned }">
                <UserAvatar :user="u" :size="44" show-status :online="isOnline(u.id) || !!u.online" />
                <div class="admin-user-main">
                  <div class="admin-user-name">{{ u.nickname }}<span v-if="u.id === state.me?.id" class="self-tag">我</span><span v-if="u.role === 'admin'" class="role-tag">管理员</span><span v-if="u.banned" class="banned-tag"><Ban :size="11" /> 已封禁</span></div>
                  <div class="admin-user-sub">@{{ u.username }}<template v-if="u.title"> · {{ u.title }}</template><template v-if="u.departmentId"> · {{ u.departmentName || deptName(u.departmentId) }}</template></div>
                  <p v-if="u.banned && u.banReason" class="ban-reason">封禁原因：{{ u.banReason }}</p>
                </div>
                <div class="admin-user-status"><span class="online-text" :class="{ on: isOnline(u.id) || u.online }">{{ isOnline(u.id) || u.online ? "在线" : "离线" }}</span><span class="admin-user-seen">{{ u.lastSeenAt ? fmtLastSeen(u.lastSeenAt) : "从未登录" }}</span></div>
                <div class="admin-user-actions">
                  <button class="btn btn-ghost btn-sm" type="button" @click="openEditUser(u)"><Pencil :size="13" /> 编辑</button>
                  <button v-if="u.id !== state.me?.id" class="btn btn-ghost btn-sm" :class="{ danger: !u.banned }" type="button" @click="u.banned ? unbanUser(u) : openBan(u)"><component :is="u.banned ? UserCheck : Ban" :size="13" /> {{ u.banned ? "解封" : "封禁" }}</button>
                  <button v-if="u.id !== state.me?.id" class="btn btn-ghost btn-sm" type="button" @click="openReset(u)"><KeyRound :size="13" /> 重置密码</button>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section v-else-if="section === 'departments'" class="admin-section">
          <div class="admin-card-head"><div><h2>部门架构</h2><p>创建部门层级，让通讯录结构更清晰。删除部门不会删除成员。</p></div></div>
          <div class="dept-layout">
            <section class="panel dept-list-panel">
              <h3 class="panel-subtitle"><Network :size="16" /> 部门列表 <span>{{ state.departments.length }}</span></h3>
              <div v-if="deptRows.length === 0" class="panel-empty"><Network :size="28" /><p>还没有部门，先在右侧创建第一个部门吧。</p></div>
              <div v-else class="dept-list">
                <article v-for="d in deptRows" :key="d.id" class="dept-row" :style="{ paddingLeft: (12 + d.depth * 24) + 'px' }">
                  <span class="dept-node-icon"><Building2 :size="15" /></span>
                  <div class="dept-info"><strong>{{ d.name }}</strong><span>{{ deptMemberCount(d.id) }} 位成员<template v-if="d.childrenCount"> · {{ d.childrenCount }} 个子部门</template></span></div>
                  <div class="dept-actions"><button class="icon-btn small" type="button" title="编辑部门" aria-label="编辑部门" @click="openEditDept(d)"><Pencil :size="14" /></button><button class="icon-btn small danger" type="button" title="删除部门" aria-label="删除部门" @click="deleteDept(d)"><Trash2 :size="14" /></button></div>
                </article>
              </div>
            </section>
            <section class="panel dept-create-panel">
              <h3 class="panel-subtitle"><Plus :size="16" /> 新建部门</h3>
              <form @submit.prevent="createDept">
                <label class="field-label">部门名称</label>
                <input v-model="newDeptName" class="input" maxlength="30" placeholder="例如：技术部、市场部" />
                <label class="field-label">上级部门</label>
                <select v-model="newDeptParent" class="input select"><option value="">无（顶级部门）</option><option v-for="d in state.departments" :key="d.id" :value="d.id">{{ d.name }}</option></select>
                <p class="field-hint">不选择上级部门时，新部门会成为顶级部门。</p>
                <button class="btn btn-primary" type="submit" :disabled="creatingDept"><Loader2 v-if="creatingDept" :size="15" class="spin" /><Plus v-else :size="15" /> 创建部门</button>
              </form>
            </section>
          </div>
        </section>

        <section v-else-if="section === 'groups'" class="admin-section">
          <div class="admin-card-head"><div><h2>群聊管理</h2><p>查看平台内所有群聊及成员构成。点击“进入群聊”后，系统管理员可查看群信息并管理成员。</p></div></div>
          <div v-if="state.admin.groups.length === 0" class="panel panel-empty"><MessagesSquare :size="28" /><p>平台内还没有群聊</p></div>
          <div v-else class="admin-groups-grid">
            <article v-for="g in state.admin.groups" :key="g.id" class="panel admin-group-card">
              <header class="admin-group-head">
                <div class="group-avatar" :style="{ background: avatarBackground(g.name || '群聊') }"><MessagesSquare :size="20" /></div>
                <div class="admin-group-title"><h3>{{ g.name }}</h3><span>群主：{{ g.ownerName }} · {{ g.memberCount }} 位成员</span></div>
                <span v-if="g.mutedAll" class="muted-tag"><VolumeX :size="12" /> 全体禁言</span>
              </header>
              <div class="admin-group-meta"><span><RadioTower :size="13" /> {{ g.onlineCount }} 人在线</span><span>{{ fmtListTime(g.createdAt) }} 创建</span></div>
              <p class="admin-group-announcement" :class="{ empty: !g.announcement }"><Megaphone :size="14" /><span>{{ g.announcement || "暂无群公告" }}</span></p>
              <div class="admin-group-members"><UserAvatar v-for="m in (g.members || []).slice(0, 12)" :key="m.id" :user="m" :size="28" /><span v-if="(g.members || []).length > 12" class="more-members">+{{ g.members.length - 12 }}</span></div>
              <footer class="admin-group-foot"><span class="admin-group-role">群聊 ID：{{ g.id }}</span><button class="btn btn-ghost btn-sm" type="button" @click="viewGroup(g)">进入群聊 <ChevronRight :size="14" /></button></footer>
            </article>
          </div>
        </section>

        <AdminAiPanel v-else-if="section === 'ai'" />
        <AdminPositionsPanel v-else-if="section === 'positions'" />
        <AdminDshUpgradePanel v-else-if="section === 'dsh'" />
        <AdminPluginsPanel v-else-if="section === 'plugins'" />
        <AdminFrpPanel v-else-if="section === 'frp'" />
      </div>
    </div>

    <div v-if="editUser" class="modal-layer" @click.self="editUser = null">
      <div class="modal-card">
        <header class="modal-head"><div><h2>编辑成员</h2><p>@{{ editUser.username }}</p></div><button class="icon-btn" type="button" title="关闭" aria-label="关闭" @click="editUser = null"><X :size="18" /></button></header>
        <form class="modal-body" @submit.prevent="saveEditUser">
          <label class="field-label">昵称</label><input v-model="editUserForm.nickname" class="input" maxlength="30" />
          <label class="field-label">职位</label><input v-model="editUserForm.title" class="input" maxlength="40" placeholder="例如：产品经理" />
          <label class="field-label">系统角色</label><select v-model="editUserForm.role" class="input select"><option value="member">普通成员</option><option value="admin">系统管理员</option></select>
          <label class="field-label">所属部门</label><select v-model="editUserForm.departmentId" class="input select"><option value="">未分配部门</option><option v-for="d in state.departments" :key="d.id" :value="d.id">{{ d.name }}</option></select>
          <div class="modal-actions"><button class="btn btn-ghost" type="button" @click="editUser = null">取消</button><button class="btn btn-primary" type="submit"><Save :size="15" /> 保存修改</button></div>
        </form>
      </div>
    </div>

    <div v-if="createOpen" class="modal-layer" @click.self="createOpen = false">
      <div class="modal-card">
        <header class="modal-head"><div><h2>新增成员</h2><p>创建后成员首次登录需要修改初始密码。</p></div><button class="icon-btn" type="button" title="关闭" aria-label="关闭" @click="createOpen = false"><X :size="18" /></button></header>
        <form class="modal-body" @submit.prevent="createUser">
          <div class="form-row"><div><label class="field-label">用户名</label><input v-model="createForm.username" class="input" autocomplete="off" placeholder="2–24 位字母、数字或下划线" /></div><div><label class="field-label">初始密码</label><input v-model="createForm.password" class="input" type="password" autocomplete="new-password" placeholder="至少 6 位" /></div></div>
          <div class="form-row"><div><label class="field-label">昵称</label><input v-model="createForm.nickname" class="input" maxlength="30" placeholder="默认与用户名相同" /></div><div><label class="field-label">职位</label><input v-model="createForm.title" class="input" maxlength="40" placeholder="选填" /></div></div>
          <div class="form-row"><div><label class="field-label">系统角色</label><select v-model="createForm.role" class="input select"><option value="member">普通成员</option><option value="admin">系统管理员</option></select></div><div><label class="field-label">所属部门</label><select v-model="createForm.departmentId" class="input select"><option value="">未分配部门</option><option v-for="d in state.departments" :key="d.id" :value="d.id">{{ d.name }}</option></select></div></div>
          <div class="modal-actions"><button class="btn btn-ghost" type="button" @click="createOpen = false">取消</button><button class="btn btn-primary" type="submit"><UserPlus :size="15" /> 创建成员</button></div>
        </form>
      </div>
    </div>

    <div v-if="banTarget" class="modal-layer" @click.self="banTarget = null">
      <div class="modal-card modal-small">
        <header class="modal-head"><div><h2>封禁成员</h2><p>确定要封禁「{{ banTarget.nickname }}」吗？</p></div><button class="icon-btn" type="button" title="关闭" aria-label="关闭" @click="banTarget = null"><X :size="18" /></button></header>
        <form class="modal-body" @submit.prevent="confirmBan">
          <div class="danger-note"><ShieldAlert :size="17" /><span>封禁后该成员会被立即下线，并且无法再次登录，直到解除封禁。</span></div>
          <label class="field-label">封禁原因（可选）</label><textarea v-model="banReason" class="input textarea" rows="3" maxlength="200" placeholder="填写封禁原因，便于后续查看…"></textarea>
          <div class="modal-actions"><button class="btn btn-ghost" type="button" @click="banTarget = null">取消</button><button class="btn btn-danger" type="submit"><Ban :size="15" /> 确认封禁</button></div>
        </form>
      </div>
    </div>

    <div v-if="resetTarget" class="modal-layer" @click.self="resetTarget = null">
      <div class="modal-card modal-small">
        <header class="modal-head"><div><h2>重置登录密码</h2><p>为「{{ resetTarget.nickname }}」设置一个新密码</p></div><button class="icon-btn" type="button" title="关闭" aria-label="关闭" @click="resetTarget = null"><X :size="18" /></button></header>
        <form class="modal-body" @submit.prevent="confirmReset">
          <div class="danger-note"><KeyRound :size="17" /><span>重置后该成员所有登录设备会立即下线，下次登录需要使用新密码。</span></div>
          <label class="field-label">新密码</label><input v-model="resetPassword" class="input" type="password" autocomplete="new-password" placeholder="6–128 位" />
          <div class="modal-actions"><button class="btn btn-ghost" type="button" @click="resetTarget = null">取消</button><button class="btn btn-primary" type="submit"><KeyRound :size="15" /> 重置密码</button></div>
        </form>
      </div>
    </div>

    <div v-if="editingDept" class="modal-layer" @click.self="editingDept = null">
      <div class="modal-card modal-small">
        <header class="modal-head"><div><h2>编辑部门</h2><p>{{ editingDept.name }}</p></div><button class="icon-btn" type="button" title="关闭" aria-label="关闭" @click="editingDept = null"><X :size="18" /></button></header>
        <form class="modal-body" @submit.prevent="saveDept">
          <label class="field-label">部门名称</label><input v-model="editingDeptForm.name" class="input" maxlength="30" />
          <label class="field-label">上级部门</label><select v-model="editingDeptForm.parentId" class="input select"><option value="">无（顶级部门）</option><option v-for="d in state.departments.filter((x) => x.id !== editingDept.id)" :key="d.id" :value="d.id">{{ d.name }}</option></select>
          <div class="modal-actions"><button class="btn btn-ghost" type="button" @click="editingDept = null">取消</button><button class="btn btn-primary" type="submit"><Save :size="15" /> 保存部门</button></div>
        </form>
      </div>
    </div>
  </div>
</template>
