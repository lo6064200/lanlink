<script setup>
import { computed, onMounted, ref } from "vue";
import { state, loadDirectory, loadFriends, startDirect, openUserCard, sendFriendRequest, acceptFriendRequest, rejectFriendRequest, removeFriend, toast, isOnline } from "../store/index.js";
import { UserPlus, UserCheck, UserX, UserRound, Users, Inbox, Send, Search, MessageSquare, Loader2, RefreshCw, ShieldAlert, Clock } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import { fmtDateLabel } from "../utils/format.js";

const tab = ref("friends");
const addQuery = ref("");
const loading = ref(false);

const tabs = computed(() => [
  { key: "friends", label: "我的好友", count: state.friends.friends.length, icon: Users },
  { key: "incoming", label: "新的申请", count: state.friends.incoming.length, icon: Inbox },
  { key: "outgoing", label: "我发出的", count: state.friends.outgoing.length, icon: Send },
  { key: "add", label: "添加好友", count: 0, icon: UserPlus },
]);
const friendSet = computed(() => new Set(state.friends.friends.map((f) => f.id)));
const incomingSet = computed(() => new Set(state.friends.incoming.map((i) => i.user.id)));
const outgoingSet = computed(() => new Set(state.friends.outgoing.map((i) => i.user.id)));

const candidates = computed(() => {
  const q = addQuery.value.trim().toLowerCase();
  const rows = state.users.filter((u) => !u.banned && u.id !== state.me?.id && !friendSet.value.has(u.id) && !incomingSet.value.has(u.id) && !outgoingSet.value.has(u.id));
  const filtered = !q ? rows : rows.filter((u) => [u.nickname, u.username, u.title, u.departmentName].some((v) => String(v || "").toLowerCase().includes(q)));
  return filtered.slice(0, 60).map((u) => ({
    ...u,
    relation: outgoingSet.value.has(u.id) ? "outgoing" : (incomingSet.value.has(u.id) ? "incoming" : "none"),
  }));
});

async function refresh() {
  loading.value = true;
  try { await Promise.all([loadFriends(), state.users.length ? Promise.resolve() : loadDirectory()]); }
  catch (err) { toast(err.message || "加载好友失败", "error"); }
  finally { loading.value = false; }
}
async function addFriend(u) { try { await sendFriendRequest(u.id); } catch {} }
async function accept(req) { await acceptFriendRequest(req.requestId); }
async function reject(req) { await rejectFriendRequest(req.requestId); }
async function remove(u) {
  if (!window.confirm("确定删除好友「" + u.nickname + "」吗？")) return;
  await removeFriend(u.id);
}
async function chat(u) { await startDirect(u.id); }
function switchTab(key) { tab.value = key; if (key === "add" && !state.users.length) loadDirectory().catch(() => {}); }
onMounted(() => { if (!state.users.length) loadDirectory().catch(() => {}); refresh(); });
</script>

<template>
  <div class="page-view friends-view">
    <header class="page-head">
      <div>
        <p class="eyebrow">联系人</p>
        <h1 class="page-title">好友与申请</h1>
        <p class="page-desc">添加志同道合的同事，快速开始私聊。</p>
      </div>
      <button class="btn btn-ghost" type="button" :disabled="loading" @click="refresh">
        <Loader2 v-if="loading" :size="15" class="spin" /><RefreshCw v-else :size="15" /> 刷新
      </button>
    </header>

    <div v-if="state.config.friendOnlyGroupMembers" class="policy-tip">
      <ShieldAlert :size="16" /><span>管理员已开启好友限制：仅可添加同一群聊中的成员为好友。</span>
    </div>

    <div class="friend-tabs panel" role="tablist">
      <button v-for="t in tabs" :key="t.key" type="button" role="tab" class="friend-tab" :class="{ active: tab === t.key }" :aria-selected="tab === t.key" @click="switchTab(t.key)">
        <component :is="t.icon" :size="16" /> {{ t.label }}
        <span v-if="t.count > 0" class="tab-count" :class="{ alert: t.key === 'incoming' }">{{ t.count }}</span>
      </button>
    </div>

    <section v-if="tab === 'friends'" class="panel friend-panel">
      <div v-if="state.friends.friends.length === 0" class="panel-empty">
        <UserRound :size="30" /><h3>还没有好友</h3><p>在通讯录里点击同事头像，查看资料并发送好友申请。</p>
        <button class="btn btn-primary btn-sm" type="button" @click="switchTab('add')"><UserPlus :size="15" /> 添加好友</button>
      </div>
      <div v-else class="friend-list">
        <article v-for="f in state.friends.friends" :key="f.id" class="friend-row">
          <button class="friend-main" type="button" @click="openUserCard(f)">
            <UserAvatar :user="f" :size="46" show-status :online="isOnline(f.id) || !!f.online" />
            <div class="friend-info">
              <div class="friend-name">{{ f.nickname }}<span v-if="f.role === 'admin'" class="role-tag">管理员</span></div>
              <div class="friend-sub">@{{ f.username }}<template v-if="f.title"> · {{ f.title }}</template><template v-if="f.departmentName"> · {{ f.departmentName }}</template></div>
              <div class="friend-sign">{{ f.signature || "暂无个性签名" }}</div>
            </div>
          </button>
          <div class="friend-meta">
            <span class="online-text" :class="{ on: isOnline(f.id) || f.online }">{{ isOnline(f.id) || f.online ? "在线" : "离线" }}</span>
            <span v-if="f.friendSince" class="friend-since"><Clock :size="12" /> {{ fmtDateLabel(f.friendSince) }}成为好友</span>
          </div>
          <div class="friend-actions">
            <button class="btn btn-primary btn-sm" type="button" @click="chat(f)"><MessageSquare :size="14" /> 发消息</button>
            <button class="btn btn-ghost btn-sm danger" type="button" @click="remove(f)"><UserX :size="14" /> 删除</button>
          </div>
        </article>
      </div>
    </section>

    <section v-else-if="tab === 'incoming'" class="panel friend-panel">
      <div v-if="state.friends.incoming.length === 0" class="panel-empty"><Inbox :size="30" /><h3>没有新的好友申请</h3><p>收到申请后会在这里显示。</p></div>
      <div v-else class="friend-list">
        <article v-for="req in state.friends.incoming" :key="req.requestId" class="friend-row">
          <button class="friend-main" type="button" @click="openUserCard(req.user)">
            <UserAvatar :user="req.user" :size="46" show-status :online="isOnline(req.user.id) || !!req.user.online" />
            <div class="friend-info">
              <div class="friend-name">{{ req.user.nickname }}</div>
              <div class="friend-sub">@{{ req.user.username }}<template v-if="req.user.title"> · {{ req.user.title }}</template></div>
              <div class="friend-sign">{{ fmtDateLabel(req.createdAt) }} 发来好友申请</div>
            </div>
          </button>
          <div class="friend-actions">
            <button class="btn btn-primary btn-sm" type="button" @click="accept(req)"><UserCheck :size="14" /> 同意</button>
            <button class="btn btn-ghost btn-sm" type="button" @click="reject(req)"><UserX :size="14" /> 拒绝</button>
          </div>
        </article>
      </div>
    </section>

    <section v-else-if="tab === 'outgoing'" class="panel friend-panel">
      <div v-if="state.friends.outgoing.length === 0" class="panel-empty"><Send :size="30" /><h3>没有待确认的申请</h3><p>你发出的好友申请会显示在这里。</p></div>
      <div v-else class="friend-list">
        <article v-for="req in state.friends.outgoing" :key="req.requestId" class="friend-row">
          <button class="friend-main" type="button" @click="openUserCard(req.user)">
            <UserAvatar :user="req.user" :size="46" />
            <div class="friend-info">
              <div class="friend-name">{{ req.user.nickname }}</div>
              <div class="friend-sub">@{{ req.user.username }}<template v-if="req.user.departmentName"> · {{ req.user.departmentName }}</template></div>
              <div class="friend-sign">{{ fmtDateLabel(req.createdAt) }} 发送 · 等待对方确认</div>
            </div>
          </button>
          <div class="friend-actions"><span class="pending-pill"><Clock :size="13" /> 等待验证</span></div>
        </article>
      </div>
    </section>

    <section v-else class="panel friend-panel add-friend-panel">
      <div class="add-friend-head">
        <div>
          <h2>查找同事</h2>
          <p>输入姓名、用户名、职位或部门，向同事发送好友申请。</p>
        </div>
      </div>
      <div class="search-box add-friend-search"><Search :size="17" /><input v-model="addQuery" type="search" placeholder="搜索同事…" aria-label="搜索要添加的同事" /></div>
      <div v-if="candidates.length === 0" class="panel-empty">
        <UserRound :size="28" /><p>{{ addQuery ? "没有找到可添加的同事" : "没有可添加的新同事" }}</p>
        <p v-if="state.config.friendOnlyGroupMembers" class="muted-hint">也可以前往通讯录，在同一个群聊的成员资料中添加。</p>
      </div>
      <div v-else class="friend-list candidate-list">
        <article v-for="u in candidates" :key="u.id" class="friend-row">
          <button class="friend-main" type="button" @click="openUserCard(u)">
            <UserAvatar :user="u" :size="46" show-status :online="isOnline(u.id) || !!u.online" />
            <div class="friend-info">
              <div class="friend-name">{{ u.nickname }}</div>
              <div class="friend-sub">@{{ u.username }}<template v-if="u.title"> · {{ u.title }}</template><template v-if="u.departmentName"> · {{ u.departmentName }}</template></div>
              <div class="friend-sign">{{ u.signature || "暂无个性签名" }}</div>
            </div>
          </button>
          <div class="friend-actions">
            <button v-if="u.relation === 'none'" class="btn btn-primary btn-sm" type="button" @click="addFriend(u)"><UserPlus :size="14" /> 加好友</button>
            <span v-else-if="u.relation === 'outgoing'" class="pending-pill"><Clock :size="13" /> 已发送</span>
            <button v-else class="btn btn-primary btn-sm" type="button" @click="switchTab('incoming')"><UserCheck :size="14" /> 同意申请</button>
          </div>
        </article>
      </div>
    </section>
  </div>
</template>