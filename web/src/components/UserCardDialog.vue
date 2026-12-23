<script setup>
import { computed, ref } from "vue";
import { state, closeUserCard, startDirect, sendFriendRequest, acceptFriendRequest, rejectFriendRequest, removeFriend, openProfile, isOnline, toast } from "../store/index.js";
import { X, MessageSquare, UserPlus, Check, Clock3, Ban, ShieldCheck, Building2, Briefcase, AtSign, UserMinus, Loader2, UserRoundPen } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import { avatarBackground, fmtLastSeen } from "../utils/format.js";

const user = computed(() => state.ui.userCard || {});
const isSelf = computed(() => !!state.me && user.value.id === state.me.id);
const online = computed(() => isOnline(user.value.id) || !!user.value.online);
const globalRole = computed(() => user.value.globalRole || user.value.role || "member");
const friend = computed(() => (state.friends.friends || []).some((f) => f.id === user.value.id));
const incoming = computed(() => (state.friends.incoming || []).find((r) => r.user && r.user.id === user.value.id));
const outgoing = computed(() => (state.friends.outgoing || []).find((r) => r.user && r.user.id === user.value.id));
const busy = ref(false);
const name = computed(() => user.value.nickname || user.value.username || "同事");

async function chat() {
  if (busy.value) return;
  if (isSelf.value) { closeUserCard(); openProfile("profile"); return; }
  busy.value = true;
  await startDirect(user.value.id);
  busy.value = false;
}
async function addFriend() {
  if (busy.value) return;
  busy.value = true;
  try { await sendFriendRequest(user.value.id); } catch {}
  finally { busy.value = false; }
}
async function accept() {
  if (busy.value || !incoming.value) return;
  busy.value = true;
  try { await acceptFriendRequest(incoming.value.requestId); } catch {}
  finally { busy.value = false; }
}
async function reject() {
  if (busy.value || !incoming.value) return;
  busy.value = true;
  try { await rejectFriendRequest(incoming.value.requestId); } catch {}
  finally { busy.value = false; }
}
async function unfriend() {
  if (busy.value || !window.confirm("确定要删除与「" + name.value + "」的好友关系吗？")) return;
  busy.value = true;
  try { await removeFriend(user.value.id); } catch {}
  finally { busy.value = false; }
}
function roleLabel() { return globalRole.value === "admin" ? "系统管理员" : "成员"; }
</script>

<template>
  <Teleport to="body">
    <div class="modal-layer user-card-layer" @click.self="closeUserCard">
      <section class="user-card-dialog" role="dialog" aria-modal="true" :aria-label="name + ' 的个人名片'">
        <div class="user-card-banner" :style="{ background: avatarBackground(name) }">
          <button class="icon-btn user-card-close" type="button" title="关闭" aria-label="关闭名片" @click="closeUserCard"><X :size="19" /></button>
        </div>
        <div class="user-card-avatar"><UserAvatar :user="user" :size="88" show-status :online="online" /></div>
        <div class="user-card-body">
          <h2 class="user-card-name">{{ name }}<ShieldCheck v-if="globalRole === 'admin'" :size="17" class="role-shield" /></h2>
          <p class="user-card-handle"><AtSign :size="14" />{{ user.username || "未设置用户名" }}<span v-if="isSelf" class="self-tag">我</span></p>
          <div class="user-card-status" :class="{ online }"><span class="status-dot"></span>{{ online ? "当前在线" : fmtLastSeen(user.lastSeenAt) }}</div>

          <div v-if="user.banned" class="user-card-banned"><Ban :size="16" /><span>该账号已被管理员封禁{{ user.banReason ? "：" + user.banReason : "" }}</span></div>

          <p class="user-card-sign">{{ user.signature || "这个人很低调，还没有填写个性签名。" }}</p>

          <dl class="user-card-meta">
            <div><dt><Building2 :size="15" />部门</dt><dd>{{ user.departmentName || "未分配部门" }}</dd></div>
            <div><dt><Briefcase :size="15" />职位</dt><dd>{{ user.title || "未填写" }}</dd></div>
            <div><dt><ShieldCheck :size="15" />身份</dt><dd>{{ roleLabel() }}</dd></div>
          </dl>

          <div class="user-card-actions">
            <button v-if="isSelf" class="btn btn-primary user-card-main-btn" type="button" @click="chat"><UserRoundPen :size="16" /> 编辑我的资料</button>
            <template v-else>
              <button class="btn btn-primary user-card-main-btn" type="button" :disabled="busy || !!user.banned" @click="chat"><Loader2 v-if="busy" :size="16" class="spin" /><MessageSquare v-else :size="16" /> 发消息</button>
              <button v-if="incoming" class="btn btn-soft user-card-main-btn" type="button" :disabled="busy" @click="accept"><Check :size="16" /> 同意好友申请</button>
              <button v-else-if="friend" class="btn btn-ghost user-card-main-btn" type="button" disabled><Check :size="16" /> 已是好友</button>
              <button v-else-if="outgoing" class="btn btn-ghost user-card-main-btn" type="button" disabled><Clock3 :size="16" /> 好友申请等待通过</button>
              <button v-else class="btn btn-soft user-card-main-btn" type="button" :disabled="busy || !!user.banned" @click="addFriend"><Loader2 v-if="busy" :size="16" class="spin" /><UserPlus v-else :size="16" /> 添加好友</button>
            </template>
          </div>

          <div v-if="!isSelf && (incoming || friend)" class="user-card-secondary-actions">
            <button v-if="incoming" class="link-btn" type="button" :disabled="busy" @click="reject">暂不接受</button>
            <button v-if="friend" class="link-btn danger" type="button" :disabled="busy" @click="unfriend"><UserMinus :size="14" /> 删除好友</button>
          </div>
          <p v-if="user.banned" class="user-card-banned-note">封禁期间无法发起会话或添加好友。</p>
        </div>
      </section>
    </div>
  </Teleport>
</template>