<script setup>
import { computed, onMounted, ref } from "vue";
import { state, loadDirectory, startDirect, openUserCard, toast, isOnline } from "../store/index.js";
import { Search, Building2, MessageSquare, Users, RefreshCw, Loader2, UserRound, Wifi } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";

const loading = ref(false);
const query = ref("");
const deptId = ref("all");

const activeUsers = computed(() => state.users.filter((u) => !u.banned));
const onlineCount = computed(() => activeUsers.value.filter((u) => isOnline(u.id) || u.online).length);
const departments = computed(() => state.departments.filter((d) => activeUsers.value.some((u) => u.departmentId === d.id)));
const visibleUsers = computed(() => {
  const q = query.value.trim().toLowerCase();
  return activeUsers.value.filter((u) => {
    if (deptId.value !== "all") {
      if (deptId.value === "none" && u.departmentId) return false;
      if (deptId.value !== "none" && u.departmentId !== deptId.value) return false;
    }
    if (!q) return true;
    return [u.nickname, u.username, u.title, u.departmentName].some((v) => String(v || "").toLowerCase().includes(q));
  });
});
const grouped = computed(() => {
  const map = new Map();
  for (const u of visibleUsers.value) {
    const name = u.departmentName || "未分配部门";
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(u);
  }
  return [...map.entries()].map(([name, users]) => ({
    name,
    users: users.slice().sort((a, b) => (Number(isOnline(b.id) || b.online) - Number(isOnline(a.id) || a.online)) || String(a.nickname).localeCompare(String(b.nickname), "zh-CN")),
  }));
});
const hasUnassigned = computed(() => activeUsers.value.some((u) => !u.departmentId));

async function refresh() {
  loading.value = true;
  try { await loadDirectory(); }
  catch (err) { toast(err.message || "刷新通讯录失败", "error"); }
  finally { loading.value = false; }
}
async function chat(user) {
  if (user.id === state.me?.id) { toast("不能和自己私聊", "info"); return; }
  await startDirect(user.id);
}
function openCard(user) { openUserCard(user); }
onMounted(() => { if (!state.users.length) refresh(); });
</script>

<template>
  <div class="page-view directory-view">
    <header class="page-head">
      <div>
        <p class="eyebrow">公司通讯录</p>
        <h1 class="page-title">找到每一位同事</h1>
        <p class="page-desc">点击同事查看资料，或直接发起私聊。在线状态实时更新。</p>
      </div>
      <button class="btn btn-ghost" type="button" :disabled="loading" @click="refresh">
        <Loader2 v-if="loading" :size="15" class="spin" /><RefreshCw v-else :size="15" /> 刷新
      </button>
    </header>

    <div class="directory-stats">
      <div class="stat-card"><span class="stat-icon teal"><Users :size="20" /></span><div><strong>{{ activeUsers.length }}</strong><span>位同事</span></div></div>
      <div class="stat-card"><span class="stat-icon green"><Wifi :size="20" /></span><div><strong>{{ onlineCount }}</strong><span>人当前在线</span></div></div>
      <div class="stat-card"><span class="stat-icon blue"><Building2 :size="20" /></span><div><strong>{{ departments.length }}</strong><span>个部门</span></div></div>
    </div>

    <div class="directory-toolbar panel">
      <div class="search-box directory-search">
        <Search :size="17" />
        <input v-model="query" type="search" placeholder="搜索姓名、用户名、职位或部门…" aria-label="搜索通讯录" />
      </div>
      <div class="dept-chips">
        <button type="button" class="dept-chip" :class="{ active: deptId === 'all' }" @click="deptId = 'all'">全部</button>
        <button v-for="d in departments" :key="d.id" type="button" class="dept-chip" :class="{ active: deptId === d.id }" @click="deptId = d.id">{{ d.name }}</button>
        <button v-if="hasUnassigned" type="button" class="dept-chip" :class="{ active: deptId === 'none' }" @click="deptId = 'none'">未分配</button>
      </div>
    </div>

    <div v-if="loading && !state.users.length" class="panel-empty"><Loader2 :size="24" class="spin" /><p>正在加载通讯录…</p></div>
    <div v-else-if="grouped.length === 0" class="panel-empty"><UserRound :size="28" /><p>没有找到匹配的同事</p><button class="btn btn-ghost btn-sm" type="button" @click="query = ''; deptId = 'all'">清除筛选</button></div>
    <div v-else class="directory-groups">
      <section v-for="g in grouped" :key="g.name" class="directory-group">
        <div class="directory-group-head">
          <Building2 :size="16" /><h2>{{ g.name }}</h2><span class="group-count">{{ g.users.length }} 人</span>
        </div>
        <div class="directory-grid">
          <article v-for="u in g.users" :key="u.id" class="dir-card" tabindex="0" @click="openCard(u)" @keydown.enter="openCard(u)">
            <UserAvatar :user="u" :size="48" show-status :online="isOnline(u.id) || !!u.online" />
            <div class="dir-card-main">
              <div class="dir-name">{{ u.nickname }}<span v-if="u.role === 'admin'" class="role-tag">管理员</span><span v-if="u.id === state.me?.id" class="self-tag">我</span></div>
              <div class="dir-sub">@{{ u.username }}<template v-if="u.title"> · {{ u.title }}</template></div>
              <p class="dir-sign">{{ u.signature || "这位同事还没有填写个性签名" }}</p>
            </div>
            <div class="dir-actions">
              <button class="btn btn-primary btn-sm" type="button" :disabled="u.id === state.me?.id" @click.stop="chat(u)"><MessageSquare :size="14" /> 发消息</button>
            </div>
          </article>
        </div>
      </section>
    </div>
  </div>
</template>