<script setup>
import { ref, computed } from "vue";
import { state, selectTab, openConversation, openNewChat, openProfile, logout } from "../store/index.js";
import { MessageSquare, Building2, UserRound, ShieldCheck, Plus, Search, LogOut, Settings, Pin, BellOff, Wifi, WifiOff, Users, Bot, Puzzle, MonitorSmartphone, ClipboardList, ArrowUpCircle } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import { fmtListTime, conversationPreview, avatarBackground } from "../utils/format.js";

const query = ref("");
const incomingCount = computed(() => (state.friends && state.friends.incoming ? state.friends.incoming.length : 0));
const remoteIncomingCount = computed(() => state.remote.pending.filter((p) => p.targetDeviceId === state.remote.deviceId).length);
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return state.conversations;
  return state.conversations.filter((c) => {
    const name = (c.type === "direct" ? (c.peer && c.peer.nickname) || c.name || "" : c.name || "").toLowerCase();
    return name.includes(q) || conversationPreview(c).toLowerCase().includes(q);
  });
});
const navItems = computed(() => {
  const items = [
    { key: "chats", label: "消息", icon: MessageSquare },
    { key: "directory", label: "通讯录", icon: Building2 },
    { key: "friends", label: "好友", icon: UserRound, badge: incomingCount.value },
    { key: "ai", label: "AI 助手", icon: Bot },
    { key: "work", label: "员工工作", icon: ClipboardList },
    { key: "remote", label: "远程", icon: MonitorSmartphone, badge: remoteIncomingCount.value },
    { key: "plugins", label: "插件", icon: Puzzle },
    { key: "update", label: "版本更新", icon: ArrowUpCircle, badgeText: state.update.notice?.release?.available && state.me?.id ? "新版本" : "" },
  ];
  if (state.me && state.me.role === "admin") items.push({ key: "admin", label: "管理", icon: ShieldCheck });
  return items;
});
const wsLabel = computed(() => ({ connected: "已连接", connecting: "连接中", reconnecting: "重连中", offline: "离线" }[state.wsStatus] || "离线"));
const totalUnread = computed(() => state.conversations.reduce((n, c) => n + (c.unread || 0), 0));

function convName(c) { return c.type === "direct" ? ((c.peer && c.peer.nickname) || c.name || "私聊") : (c.name || "群聊"); }
function preview(c) { return conversationPreview(c); }
function when(c) { return fmtListTime(c.lastActivityAt || c.updatedAt); }
function unreadText(n) { return n > 99 ? "99+" : String(n); }
async function doLogout() {
  if (!window.confirm("确定要退出当前账号吗？")) return;
  await logout();
}
</script>

<template>
  <aside class="sidebar">
    <div class="sidebar-head">
      <div class="sidebar-brand">
        <div class="brand-mark"><MessageSquare :size="20" /></div>
        <div class="brand-text">
          <div class="brand-title">{{ state.config.siteName || "邻语 LANLink" }}</div>
          <div class="brand-sub">局域网即时通讯</div>
        </div>
      </div>
      <div class="ws-chip" :class="state.wsStatus" :title="wsLabel">
        <Wifi v-if="state.wsStatus === 'connected'" :size="13" /><WifiOff v-else :size="13" />
        <span>{{ wsLabel }}</span>
      </div>
    </div>

    <nav class="sidebar-nav">
      <button v-for="item in navItems" :key="item.key" class="nav-item" :class="{ active: state.tab === item.key }" @click="selectTab(item.key)">
        <component :is="item.icon" :size="18" />
        <span class="nav-label">{{ item.label }}</span>
        <span v-if="item.badgeText || item.badge || (item.key === 'chats' && totalUnread > 0)" class="nav-meta">
          <span v-if="item.badgeText && !item.badge" class="update-nav-badge">{{ item.badgeText }}</span>
          <span v-if="item.key === 'chats' && totalUnread > 0" class="nav-dot"></span>
          <span v-if="item.badge" class="nav-badge">{{ unreadText(item.badge) }}</span>
        </span>
      </button>
    </nav>

    <template v-if="state.tab === 'chats'">
      <div class="conv-toolbar">
        <div class="search-box">
          <Search :size="15" />
          <input v-model="query" placeholder="搜索会话" aria-label="搜索会话" />
        </div>
        <button class="icon-btn add-conv" title="发起新会话" aria-label="发起新会话" @click="openNewChat('direct')"><Plus :size="19" /></button>
      </div>
      <div class="conv-list">
        <div v-if="filtered.length === 0" class="conv-empty">
          <MessageSquare :size="28" />
          <p>{{ query ? "没有找到相关会话" : "还没有会话" }}</p>
          <button v-if="!query" class="btn btn-soft btn-sm" @click="openNewChat('direct')"><Plus :size="14" /> 发起聊天</button>
        </div>
        <button v-for="c in filtered" :key="c.id" class="conv-item" :class="{ active: state.activeId === c.id }" @click="openConversation(c.id)">
          <div class="conv-avatar">
            <UserAvatar v-if="c.type === 'direct' && c.peer" :user="c.peer" :size="44" show-status :online="!!state.online[c.peer.id] || !!c.peer.online" />
            <div v-else class="group-avatar" :style="{ background: avatarBackground(convName(c)) }"><Users :size="20" /></div>
          </div>
          <div class="conv-main">
            <div class="conv-line">
              <span class="conv-name">{{ convName(c) }}</span>
              <span class="conv-time">{{ when(c) }}</span>
            </div>
            <div class="conv-line second">
              <span class="conv-preview">{{ preview(c) }}</span>
              <span class="conv-flags">
                <Pin v-if="c.pinned" :size="12" />
                <BellOff v-if="c.muted" :size="12" />
                <span v-if="c.unread > 0" class="conv-unread" :class="{ dot: c.muted }">{{ c.muted ? "" : unreadText(c.unread) }}</span>
              </span>
            </div>
          </div>
        </button>
      </div>
    </template>
    <div v-else class="sidebar-fill">
      <div class="sidebar-fill-icon"><component :is="navItems.find((n) => n.key === state.tab)?.icon || MessageSquare" :size="24" /></div>
      <p>{{ state.tab === "directory" ? "按部门浏览公司通讯录" : state.tab === "friends" ? "管理你的好友关系" : state.tab === "ai" ? "配置 AI 助手与你的工作主机" : state.tab === "work" ? "查看员工 Agent 的思考与工作，并随时派活" : state.tab === "remote" ? "请求协助、远程控制或共享本机屏幕" : state.tab === "plugins" ? "查看服务器统一管理的插件技能" : "LANLink 管理后台" }}</p>
    </div>

    <div class="sidebar-user">
      <button class="user-chip" title="个人资料" @click="openProfile('profile')">
        <UserAvatar :user="state.me" :size="38" show-status :online="state.wsStatus === 'connected'" />
        <span class="user-chip-text">
          <span class="user-chip-name">{{ state.me.nickname || state.me.username }} <ShieldCheck v-if="state.me.role === 'admin'" :size="12" /></span>
          <span class="user-chip-sub">{{ state.me.title || (state.me.role === "admin" ? "系统管理员" : "成员") }}</span>
        </span>
      </button>
      <button class="icon-btn" title="个人设置" aria-label="个人设置" @click="openProfile('profile')"><Settings :size="17" /></button>
      <button class="icon-btn" title="退出登录" aria-label="退出登录" @click="doLogout"><LogOut :size="17" /></button>
    </div>
  </aside>
</template>
