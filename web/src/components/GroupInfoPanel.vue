<script setup>
import { computed, ref, watch } from "vue";
import { state, loadDirectory, updateConversation, inviteMembers, removeMember, setMemberRole, muteMember, disbandGroup, toast, isOnline } from "../store/index.js";
import { X, Users, Megaphone, Settings2, UserPlus, ShieldCheck, Crown, BellOff, Bell, Trash2, UserMinus, Search, Check, Loader2, AlertTriangle } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import { avatarBackground, fmtListTime } from "../utils/format.js";

const tab = ref("info");
const busy = ref(false);
const inviteOpen = ref(false);
const memberQuery = ref("");
const inviteQuery = ref("");
const inviteSelected = ref([]);
const muteTarget = ref(null);
const form = ref({ name: "", announcement: "", mutedAll: false });

const conv = computed(() => state.activeDetail);
const isMember = computed(() => !!conv.value?.myRole);
const canManage = computed(() => state.me?.role === "admin" || ["owner", "admin"].includes(conv.value?.myRole));
const isOwnerOrGlobal = computed(() => state.me?.role === "admin" || conv.value?.myRole === "owner");
const members = computed(() => {
  const q = memberQuery.value.trim().toLowerCase();
  return state.members.filter((m) => !q || [m.nickname, m.username, m.title, m.departmentName].some((v) => String(v || "").toLowerCase().includes(q))).slice().sort((a, b) => {
  const rank = (r) => ({ owner: 0, admin: 1, member: 2 }[r] ?? 3);
  return rank(a.role) - rank(b.role) || Number(isOnline(b.id) || b.online) - Number(isOnline(a.id) || a.online) || String(a.nickname).localeCompare(String(b.nickname), "zh-CN");
});
});
const onlineCount = computed(() => state.members.filter((m) => isOnline(m.id) || m.online).length);
const memberIds = computed(() => new Set(state.members.map((m) => m.id)));
const inviteCandidates = computed(() => {
  const q = inviteQuery.value.trim().toLowerCase();
  return state.users.filter((u) => !u.banned && u.id !== state.me?.id && !memberIds.value.has(u.id))
    .filter((u) => !q || [u.nickname, u.username, u.title, u.departmentName].some((v) => String(v || "").toLowerCase().includes(q)))
    .slice(0, 80);
});

function syncForm() {
  if (!conv.value) return;
  form.value = { name: conv.value.name || "", announcement: conv.value.announcement || "", mutedAll: !!conv.value.mutedAll };
}
watch(() => conv.value?.id, () => { syncForm(); tab.value = "info"; inviteOpen.value = false; muteTarget.value = null; inviteSelected.value = []; memberQuery.value = ""; }, { immediate: true });
watch(() => state.members.map((m) => m.id).join(","), () => {
  inviteSelected.value = inviteSelected.value.filter((id) => !memberIds.value.has(id));
});

function close() { state.ui.groupInfoOpen = false; }
async function saveInfo() {
  if (!form.value.name.trim()) { toast("群名称不能为空", "error"); return; }
  busy.value = true;
  try {
    await updateConversation(conv.value.id, { name: form.value.name.trim(), announcement: form.value.announcement.trim(), mutedAll: !!form.value.mutedAll });
    toast("群信息已保存", "success");
  } catch (err) { toast(err.message || "保存失败", "error"); }
  finally { busy.value = false; }
}
async function toggleInvite() {
  inviteOpen.value = !inviteOpen.value;
  inviteQuery.value = "";
  if (inviteOpen.value && !state.users.length) { try { await loadDirectory(); } catch {} }
}
function toggleInviteUser(id) {
  const i = inviteSelected.value.indexOf(id);
  if (i >= 0) inviteSelected.value.splice(i, 1); else inviteSelected.value.push(id);
}
async function doInvite() {
  if (!inviteSelected.value.length) { toast("请选择要邀请的成员", "info"); return; }
  busy.value = true;
  try {
    const res = await inviteMembers(conv.value.id, inviteSelected.value.slice());
    toast("已邀请 " + (res.added?.length ?? inviteSelected.value.length) + " 位成员", "success");
    inviteSelected.value = []; inviteOpen.value = false;
  } catch (err) { toast(err.message || "邀请失败", "error"); }
  finally { busy.value = false; }
}
function openMute(m) { muteTarget.value = m; }
async function applyMute(minutes) {
  const target = muteTarget.value;
  if (!target) return;
  try {
    await muteMember(conv.value.id, target.id, minutes);
    toast(minutes > 0 ? "已禁言 " + target.nickname : "已解除禁言", "success");
    muteTarget.value = null;
  } catch (err) { toast(err.message || "操作失败", "error"); }
}
async function toggleRole(m) {
  const role = m.role === "admin" ? "member" : "admin";
  const ok = window.confirm(role === "admin" ? "确定将「" + m.nickname + "」设为群管理员吗？" : "确定取消「" + m.nickname + "」的群管理员身份吗？");
  if (!ok) return;
  try { await setMemberRole(conv.value.id, m.id, role); toast(role === "admin" ? "已设为管理员" : "已取消管理员", "success"); }
  catch (err) { toast(err.message || "操作失败", "error"); }
}
async function remove(m) {
  const self = m.id === state.me?.id;
  const ok = window.confirm(self ? "确定退出这个群聊吗？" : "确定将「" + m.nickname + "」移出群聊吗？");
  if (!ok) return;
  try { await removeMember(conv.value.id, m.id); if (!self) toast("已移出群聊", "success"); }
  catch (err) { toast(err.message || "操作失败", "error"); }
}
async function leave() {
  if (!window.confirm(conv.value?.myRole === "owner" ? "你是群主，退出后群主身份会自动转让给其他成员。确定退出吗？" : "确定退出这个群聊吗？")) return;
  try { await removeMember(conv.value.id, state.me.id); }
  catch (err) { toast(err.message || "退出失败", "error"); }
}
async function disband() {
  if (!window.confirm("解散群聊后所有成员都将无法继续访问，且不可恢复。确定解散吗？")) return;
  try { await disbandGroup(conv.value.id); toast("群聊已解散", "success"); }
  catch (err) { toast(err.message || "解散失败", "error"); }
}
function canModerate(m) { return canManage.value && m.id !== state.me?.id && (m.role !== "owner" || state.me?.role === "admin"); }
function isMuted(m) { return Number(m.mutedUntil) > Date.now(); }
function roleLabel(r) { return { owner: "群主", admin: "管理员", member: "成员" }[r] || "成员"; }
</script>

<template>
  <Teleport to="body">
    <div v-if="conv" class="group-info-layer" @click.self="close">
      <aside class="group-panel" aria-label="群信息">
        <header class="group-panel-head">
          <div class="group-panel-title">
            <div class="group-avatar group-panel-avatar" :style="{ background: avatarBackground(conv.name || '群聊') }"><Users :size="22" /></div>
            <div>
              <h2>{{ conv.name }}</h2>
              <p>{{ state.members.length }} 位成员 · {{ onlineCount }} 人在线</p>
            </div>
          </div>
          <button class="icon-btn" type="button" title="关闭" aria-label="关闭群信息" @click="close"><X :size="19" /></button>
        </header>

        <div class="group-tabs">
          <button type="button" :class="{ active: tab === 'info' }" @click="tab = 'info'"><Settings2 :size="15" /> 群信息</button>
          <button type="button" :class="{ active: tab === 'members' }" @click="tab = 'members'"><Users :size="15" /> 成员 <span>{{ state.members.length }}</span></button>
        </div>

        <div v-if="tab === 'info'" class="group-panel-body">
          <div class="group-info-banner">
            <Megaphone :size="17" />
            <div>
              <strong>{{ conv.announcement ? "群公告" : "暂无群公告" }}</strong>
              <p>{{ conv.announcement || "群主或管理员还没有发布公告。" }}</p>
            </div>
          </div>

          <form class="group-form" @submit.prevent="saveInfo">
            <label class="field-label">群名称</label>
            <input v-model="form.name" class="input" maxlength="40" :disabled="!canManage" placeholder="输入群聊名称" />
            <label class="field-label">群公告</label>
            <textarea v-model="form.announcement" class="input textarea" rows="4" maxlength="1000" :disabled="!canManage" placeholder="发布群公告，让所有成员都能看到…"></textarea>
            <div v-if="canManage" class="switch-row">
              <div>
                <strong>全体禁言</strong>
                <p>开启后仅群主和管理员可以发言，用于发布重要通知。</p>
              </div>
              <button type="button" class="switch" :class="{ on: form.mutedAll }" role="switch" :aria-checked="form.mutedAll" @click="form.mutedAll = !form.mutedAll"><span></span></button>
            </div>
            <div v-else class="muted-note">只有群主和管理员可以编辑群名称、公告和禁言设置。</div>
            <button v-if="canManage" class="btn btn-primary group-save-btn" type="submit" :disabled="busy"><Loader2 v-if="busy" :size="15" class="spin" /> 保存群信息</button>
          </form>

          <div class="group-panel-section">
            <h3><Users :size="15" /> 群成员</h3>
            <button class="member-preview" type="button" @click="tab = 'members'">
              <span class="member-avatar-stack">
                <UserAvatar v-for="m in state.members.slice(0, 6)" :key="m.id" :user="m" :size="30" />
              </span>
              <span class="member-preview-text">查看全部 {{ state.members.length }} 位成员 →</span>
            </button>
          </div>

          <div class="group-danger-zone">
            <h3><AlertTriangle :size="15" /> 危险操作</h3>
            <button v-if="isMember" class="btn btn-ghost danger" type="button" @click="leave"><UserMinus :size="15" /> 退出群聊</button>
            <button v-if="isOwnerOrGlobal" class="btn btn-ghost danger" type="button" @click="disband"><Trash2 :size="15" /> 解散群聊</button>
            <p>退出或解散后将无法查看该群的历史消息。</p>
          </div>
        </div>

        <div v-else class="group-panel-body members-body">
          <div class="member-tools">
            <div class="search-box member-search"><Search :size="15" /><input v-model="memberQuery" type="search" placeholder="搜索群成员…" aria-label="搜索群成员" /></div>
            <button v-if="canManage" class="btn btn-primary btn-sm" type="button" @click="toggleInvite"><UserPlus :size="15" /> 邀请成员</button>
          </div>

          <div v-if="inviteOpen" class="invite-box">
            <div class="invite-box-head">
              <strong>邀请同事加入群聊</strong>
              <button class="icon-btn small" type="button" title="收起邀请" aria-label="收起邀请" @click="inviteOpen = false"><X :size="15" /></button>
            </div>
            <div class="search-box invite-search"><Search :size="14" /><input v-model="inviteQuery" type="search" placeholder="搜索可邀请的同事…" aria-label="搜索可邀请的同事" /></div>
            <div class="invite-list">
              <button v-for="u in inviteCandidates" :key="u.id" type="button" class="invite-row" :class="{ selected: inviteSelected.includes(u.id) }" @click="toggleInviteUser(u.id)">
                <UserAvatar :user="u" :size="30" show-status :online="isOnline(u.id) || !!u.online" />
                <span class="invite-name">{{ u.nickname }}</span>
                <span class="invite-dept">{{ u.departmentName || u.title || '@' + u.username }}</span>
                <span class="invite-check"><Check v-if="inviteSelected.includes(u.id)" :size="14" /></span>
              </button>
              <div v-if="inviteCandidates.length === 0" class="invite-empty">{{ inviteQuery ? "没有匹配的同事" : "没有可邀请的同事了" }}</div>
            </div>
            <div class="invite-box-foot">
              <span>已选 {{ inviteSelected.length }} 人</span>
              <button class="btn btn-primary btn-sm" type="button" :disabled="busy || inviteSelected.length === 0" @click="doInvite"><Loader2 v-if="busy" :size="14" class="spin" /> 确认邀请</button>
            </div>
          </div>

          <div v-if="muteTarget" class="member-mute-bar">
            <div class="member-mute-title"><BellOff :size="15" /> 将「{{ muteTarget.nickname }}」禁言</div>
            <div class="member-mute-actions">
              <button type="button" class="chip-btn" @click="applyMute(10)">10 分钟</button>
              <button type="button" class="chip-btn" @click="applyMute(60)">1 小时</button>
              <button type="button" class="chip-btn" @click="applyMute(1440)">1 天</button>
              <button type="button" class="chip-btn" @click="applyMute(10080)">7 天</button>
              <button type="button" class="chip-btn" @click="applyMute(0)">解除禁言</button>
              <button type="button" class="icon-btn small" title="取消" aria-label="取消禁言" @click="muteTarget = null"><X :size="15" /></button>
            </div>
          </div>

          <div class="member-list">
            <article v-for="m in members" :key="m.id" class="member-row">
              <UserAvatar :user="m" :size="40" show-status :online="isOnline(m.id) || !!m.online" />
              <div class="member-info">
                <div class="member-name">{{ m.nickname }}<span v-if="m.id === state.me?.id" class="self-tag">我</span><span v-if="m.role === 'owner'" class="member-role owner"><Crown :size="11" /> 群主</span><span v-else-if="m.role === 'admin'" class="member-role admin"><ShieldCheck :size="11" /> 管理员</span><span v-if="isMuted(m)" class="muted-tag"><BellOff :size="11" /> 已禁言</span></div>
                <div class="member-sub">@{{ m.username }}<template v-if="m.title"> · {{ m.title }}</template><template v-if="m.departmentName"> · {{ m.departmentName }}</template></div>
                <div v-if="isMuted(m)" class="member-muted-until">禁言至 {{ fmtListTime(m.mutedUntil) }}</div>
              </div>
              <div class="member-actions">
                <template v-if="canModerate(m)">
                  <button class="icon-btn small" type="button" title="禁言管理" aria-label="禁言管理" @click="openMute(m)"><BellOff :size="15" /></button>
                  <button v-if="isOwnerOrGlobal" class="icon-btn small" type="button" :title="m.role === 'admin' ? '取消管理员' : '设为管理员'" :aria-label="m.role === 'admin' ? '取消管理员' : '设为管理员'" @click="toggleRole(m)"><ShieldCheck :size="15" /></button>
                  <button class="icon-btn small danger" type="button" title="移出群聊" aria-label="移出群聊" @click="remove(m)"><UserMinus :size="15" /></button>
                </template>
                <button v-if="m.id === state.me?.id && isMember" class="btn btn-ghost btn-sm danger" type="button" @click="leave">退出</button>
              </div>
            </article>
            <div v-if="members.length === 0" class="invite-empty">暂无成员信息</div>
          </div>
          <p class="member-tip">群主可设置管理员并管理所有成员；管理员可禁言、移出普通成员及邀请新成员。</p>
        </div>
      </aside>
    </div>
  </Teleport>
</template>