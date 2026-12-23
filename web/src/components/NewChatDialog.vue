<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { state, closeNewChat, startDirect, createGroup, loadDirectory, isOnline } from "../store/index.js";
import { X, Search, MessageSquare, Users, Loader2, Check, LockKeyhole, ArrowRight, UserPlus } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";

const mode = ref(state.ui.newChatMode === "group" ? "group" : "direct");
const query = ref("");
const groupName = ref("");
const selected = ref([]);
const busy = ref(false);
const error = ref("");
const loadingDirectory = ref(false);

const canCreateGroup = computed(() => state.me?.role === "admin" || !!state.config.allowUserCreateGroup);
const candidates = computed(() => state.users.filter((u) => !u.banned && u.id !== state.me?.id));
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  const list = candidates.value.filter((u) => {
    if (!q) return true;
    return [u.nickname, u.username, u.title, u.departmentName, u.signature].some((v) => String(v || "").toLowerCase().includes(q));
  });
  return list.slice().sort((a, b) => Number(isOnline(b.id) || b.online) - Number(isOnline(a.id) || a.online) || String(a.nickname || a.username).localeCompare(String(b.nickname || b.username), "zh-CN"));
});
const selectedCount = computed(() => selected.value.length);

watch(mode, () => { error.value = ""; query.value = ""; });
watch(query, () => { error.value = ""; });

onMounted(async () => {
  loadingDirectory.value = true;
  try { await loadDirectory(); } catch {}
  finally { loadingDirectory.value = false; }
});

async function startChat(user) {
  if (busy.value) return;
  busy.value = true; error.value = "";
  const conv = await startDirect(user.id);
  if (!conv) { busy.value = false; return; }
  busy.value = false;
}
function toggle(userId) {
  const idx = selected.value.indexOf(userId);
  if (idx >= 0) selected.value.splice(idx, 1);
  else selected.value.push(userId);
  error.value = "";
}
async function submitGroup() {
  if (busy.value) return;
  const name = groupName.value.trim();
  if (!name) { error.value = "请填写群聊名称"; return; }
  if (Array.from(name).length > 40) { error.value = "群聊名称不能超过 40 个字符"; return; }
  if (selected.value.length < 2) { error.value = "群聊至少需要包含你和另外两位成员"; return; }
  busy.value = true; error.value = "";
  try {
    await createGroup(name, selected.value.slice());
  } catch (err) { error.value = err.message || "创建群聊失败"; }
  finally { busy.value = false; }
}
function clearQuery() { query.value = ""; }
</script>

<template>
  <Teleport to="body">
    <div class="modal-layer new-chat-layer" @click.self="closeNewChat">
      <section class="new-chat-dialog" role="dialog" aria-modal="true" aria-label="发起新会话">
        <header class="new-chat-head">
          <div class="new-chat-title">
            <span class="new-chat-title-icon"><MessageSquare v-if="mode === 'direct'" :size="20" /><Users v-else :size="20" /></span>
            <div><h2>发起新会话</h2><p>{{ mode === "direct" ? "从通讯录选择一位同事，开始一对一聊天" : "创建一个群聊，并邀请同事加入" }}</p></div>
          </div>
          <button class="icon-btn" type="button" title="关闭" aria-label="关闭新建会话窗口" @click="closeNewChat"><X :size="20" /></button>
        </header>

        <div class="new-chat-tabs" role="tablist" aria-label="会话类型">
          <button class="new-chat-tab" :class="{ active: mode === 'direct' }" type="button" role="tab" :aria-selected="mode === 'direct'" @click="mode = 'direct'"><MessageSquare :size="16" /> 私聊</button>
          <button class="new-chat-tab" :class="{ active: mode === 'group' }" type="button" role="tab" :aria-selected="mode === 'group'" @click="mode = 'group'"><Users :size="16" /> 群聊</button>
        </div>

        <div class="new-chat-body">
          <div v-if="mode === 'group'" class="new-chat-group-name">
            <label class="field-label" for="new-group-name">群聊名称</label>
            <input id="new-group-name" v-model="groupName" class="input" maxlength="40" placeholder="例如：产品设计协作组" autocomplete="off" @keydown.enter.prevent="submitGroup" />
          </div>

          <div class="new-chat-search search-box">
            <Search :size="16" />
            <input v-model="query" placeholder="搜索姓名、用户名、部门或职位" aria-label="搜索同事" autocomplete="off" />
            <button v-if="query" class="search-clear" type="button" aria-label="清空搜索" @click="clearQuery"><X :size="14" /></button>
          </div>

          <div v-if="mode === 'group' && !canCreateGroup" class="new-chat-blocked">
            <span><LockKeyhole :size="18" /></span>
            <div><strong>当前不允许普通成员创建群聊</strong><p>请联系管理员在管理后台开启「允许成员创建群聊」，或让管理员为你创建。</p></div>
          </div>

          <div v-if="mode === 'group' && canCreateGroup" class="new-chat-selected">
            <span>已选择 <strong>{{ selectedCount }}</strong> 位成员</span>
            <div v-if="selectedCount" class="new-chat-selected-chips">
              <button v-for="uid in selected.slice(0, 8)" :key="uid" type="button" class="selected-chip" :title="'移除 ' + (state.users.find((u) => u.id === uid)?.nickname || '')" @click="toggle(uid)">
                {{ state.users.find((u) => u.id === uid)?.nickname || "成员" }} <X :size="12" />
              </button>
              <span v-if="selectedCount > 8" class="selected-more">+{{ selectedCount - 8 }}</span>
            </div>
            <span class="new-chat-minimum">至少再选 2 位成员</span>
          </div>

          <div class="new-chat-list" role="listbox" :aria-multiselectable="mode === 'group'">
            <div v-if="loadingDirectory && !candidates.length" class="new-chat-state"><Loader2 :size="22" class="spin" /><span>正在加载通讯录…</span></div>
            <div v-else-if="!filtered.length" class="new-chat-state"><UserPlus :size="24" /><span>{{ query ? "没有找到匹配的同事" : "通讯录里暂时没有可选择的同事" }}</span></div>
            <template v-else>
              <button v-for="u in filtered" :key="u.id" type="button" class="new-chat-row" :class="{ selected: mode === 'group' && selected.includes(u.id) }" :role="mode === 'group' ? 'option' : undefined" :aria-selected="mode === 'group' ? selected.includes(u.id) : undefined" :disabled="busy" @click="mode === 'group' ? toggle(u.id) : startChat(u)">
                <UserAvatar :user="u" :size="42" show-status :online="isOnline(u.id) || !!u.online" />
                <span class="new-chat-row-main">
                  <span class="new-chat-row-name">{{ u.nickname || u.username }} <em v-if="u.id === state.me?.id">我</em></span>
                  <span class="new-chat-row-sub">{{ u.title || (u.role === "admin" ? "系统管理员" : "成员") }} · {{ u.departmentName || "未分配部门" }}</span>
                </span>
                <span v-if="mode === 'group'" class="new-chat-check" :class="{ on: selected.includes(u.id) }"><Check v-if="selected.includes(u.id)" :size="14" /></span>
                <span v-else class="new-chat-row-action">发消息 <ArrowRight :size="14" /></span>
              </button>
            </template>
          </div>
        </div>

        <p v-if="error" class="new-chat-error" role="alert">{{ error }}</p>

        <footer v-if="mode === 'group'" class="new-chat-foot">
          <button class="btn btn-ghost" type="button" @click="closeNewChat">取消</button>
          <button class="btn btn-primary" type="button" :disabled="busy || !canCreateGroup" @click="submitGroup">
            <Loader2 v-if="busy" :size="15" class="spin" /><Users v-else :size="15" />
            {{ busy ? "正在创建…" : "创建群聊" }}
          </button>
        </footer>
        <footer v-else class="new-chat-foot new-chat-foot-hint">
          <span><span class="online-dot"></span> 绿色状态表示对方当前在线</span>
          <button class="btn btn-ghost btn-sm" type="button" @click="closeNewChat">取消</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>