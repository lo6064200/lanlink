<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from "vue";
import { state, closeMobileChat, loadOlderMessages, loadLatestMessages, loadAround, searchMessages, setNearBottom, setConversationSettings, openUserCard, openNewChat, beginCall, selectTab, toast } from "../store/index.js";
import { ArrowLeft, Phone, Video, Search, X, Pin, Bell, BellOff, Users, Megaphone, Loader2, ArrowDown, MessageSquare, Plus, Bot, Cpu } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import MessageItem from "./MessageItem.vue";
import Composer from "./Composer.vue";
import GroupInfoPanel from "./GroupInfoPanel.vue";
import { fmtDateKey, fmtDateLabel, fmtLastSeen, fmtClock, msgPreview, avatarBackground } from "../utils/format.js";

const scrollEl = ref(null);
const searchInput = ref(null);
const searchOpen = ref(false);
const searchQuery = ref("");
const searching = ref(false);
const searchResults = ref([]);
const searchDone = ref(false);
const searchError = ref("");
let highlightTimer = null;
let searchSeq = 0;
const conv = computed(() => state.activeDetail);
const isGroup = computed(() => conv.value?.type === "group");
const peerOnline = computed(() => { const p = conv.value?.peer; if (!p) return false; if (p.isAgent) return true; return !!state.online[p.id] || !!p.online; });
const peerIsAgent = computed(() => !!conv.value?.peer?.isAgent);
const agentInfo = computed(() => (state.ai?.status?.agents || []).find((a) => a.userId === conv.value?.peer?.id) || null);
const aiRun = computed(() => (state.ai?.runs || {})[state.activeId] || null);
const aiRunActive = computed(() => aiRun.value?.status === "queued" || aiRun.value?.status === "running");
const aiOffline = computed(() => peerIsAgent.value && state.ai?.status?.enabled === false);
const headerStatus = computed(() => {
  if (!conv.value) return "";
  if (isGroup.value) { const online = state.members.filter((m) => m.online || state.online[m.id]).length; return (conv.value.memberCount || state.members.length) + " 位成员 · " + online + " 人在线"; }
  if (!conv.value.peer) return "";
  if (peerIsAgent.value) return "AI 助手 · DeepSeek Harness 驱动";
  return peerOnline.value ? "在线" : fmtLastSeen(conv.value.peer.lastSeenAt);
});
const onlineMembers = computed(() => state.members.filter((m) => m.online || state.online[m.id]).length);

function showDate(i) { if (i === 0) return true; const a = state.messages[i], b = state.messages[i - 1]; if (!a || !b) return false; return fmtDateKey(a.createdAt) !== fmtDateKey(b.createdAt); }
function sameGroup(i) {
  if (i <= 0) return false;
  const a = state.messages[i], b = state.messages[i - 1];
  if (!a || !b || a.type === "system" || b.type === "system") return false;
  if (a.senderId == null || a.senderId !== b.senderId) return false;
  if (fmtDateKey(a.createdAt) !== fmtDateKey(b.createdAt)) return false;
  return a.createdAt - b.createdAt < 5 * 60 * 1000;
}
function showName(i) { const m = state.messages[i]; return isGroup.value && !!m.senderId && m.senderId !== state.me?.id && !sameGroup(i); }

function scrollToBottom(smooth = false) { const el = scrollEl.value; if (!el) return; el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" }); }
function onScroll() {
  const el = scrollEl.value; if (!el) return;
  const near = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  if (near !== state.isNearBottom) setNearBottom(near);
  if (el.scrollTop < 60 && state.hasMoreBefore && !state.loadingOlder) loadOlder();
}
async function loadOlder() {
  if (state.loadingOlder || !state.hasMoreBefore || !scrollEl.value) return;
  const convId = state.activeId; const el = scrollEl.value; const oldHeight = el.scrollHeight; const oldTop = el.scrollTop;
  await loadOlderMessages();
  if (state.activeId !== convId) return;
  await nextTick();
  if (scrollEl.value) scrollEl.value.scrollTop = oldTop + (scrollEl.value.scrollHeight - oldHeight);
}
async function goBottom() {
  if (state.hasMoreAfter) { state.isNearBottom = true; await loadLatestMessages(); await nextTick(); scrollToBottom(); }
  else { scrollToBottom(true); setNearBottom(true); }
}
watch(() => state.loadingConversation, async (loading) => { if (!loading && state.activeDetail) { await nextTick(); scrollToBottom(); } }, { immediate: true });
watch(() => state.messages.length, async () => { if (state.isNearBottom && !state.loadingOlder && state.activeDetail) { await nextTick(); scrollToBottom(); } });
watch(() => state.activeId, () => { searchOpen.value = false; searchResults.value = []; searchDone.value = false; searchError.value = ""; state.ui.highlightId = null; if (highlightTimer) { clearTimeout(highlightTimer); highlightTimer = null; } });

function openPeer() {
  if (!conv.value) return;
  if (isGroup.value) { state.ui.groupInfoOpen = !state.ui.groupInfoOpen; return; }
  if (conv.value.peer) openUserCard(state.users.find((u) => u.id === conv.value.peer.id) || conv.value.peer);
}
async function callPeer(mode) { if (!conv.value?.peer || conv.value.peer.isAgent) return; await beginCall(conv.value.peer.id, mode); }
function openAiSettings() { selectTab("ai"); }
async function togglePin() { if (!conv.value) return; try { const res = await setConversationSettings(conv.value.id, { pinned: !conv.value.pinned }); if (state.activeDetail) state.activeDetail.pinned = res.pinned; toast(res.pinned ? "已置顶会话" : "已取消置顶", "success"); } catch (err) { toast(err.message || "操作失败", "error"); } }
async function toggleMute() { if (!conv.value) return; try { const res = await setConversationSettings(conv.value.id, { muted: !conv.value.muted }); if (state.activeDetail) state.activeDetail.muted = res.muted; toast(res.muted ? "已开启消息免打扰" : "已关闭消息免打扰", "success"); } catch (err) { toast(err.message || "操作失败", "error"); } }
function toggleSearch() { searchOpen.value = !searchOpen.value; if (searchOpen.value) nextTick(() => searchInput.value?.focus()); else clearSearch(); }
function clearSearch() { searchOpen.value = false; searchQuery.value = ""; searchResults.value = []; searchDone.value = false; searchError.value = ""; }
async function runSearch() {
  const q = searchQuery.value.trim(); if (!q) { searchResults.value = []; searchDone.value = false; return; }
  const seq = ++searchSeq; searching.value = true; searchError.value = "";
  try { const res = await searchMessages(q); if (seq !== searchSeq) return; searchResults.value = res; searchDone.value = true; }
  catch (err) { if (seq === searchSeq) { searchError.value = err.message || "搜索失败"; searchResults.value = []; } }
  finally { if (seq === searchSeq) searching.value = false; }
}
async function jumpTo(message) {
  if (!message) return;
  clearSearch(); state.isNearBottom = false;
  const res = await loadAround(message.id); if (!res) return;
  state.ui.highlightId = message.id;
  await nextTick();
  const el = scrollEl.value ? scrollEl.value.querySelector("[data-msg-id=\"" + message.id + "\"]") : null;
  if (el) el.scrollIntoView({ block: "center" });
  if (highlightTimer) clearTimeout(highlightTimer);
  highlightTimer = setTimeout(() => { state.ui.highlightId = null; highlightTimer = null; }, 4000);
}
function openNew() { openNewChat("direct"); }

onMounted(() => { if (state.activeDetail) nextTick(() => scrollToBottom()); });
onBeforeUnmount(() => { if (highlightTimer) clearTimeout(highlightTimer); });
</script>

<template>
  <section class="chat-view">
    <div v-if="!state.activeDetail" class="chat-empty">
      <template v-if="state.loadingConversation"><Loader2 :size="26" class="spin" /><p>正在加载会话…</p></template>
      <template v-else>
        <div class="chat-empty-icon"><MessageSquare :size="34" /></div>
        <h2>选择会话，开始聊天</h2>
        <p>从左侧选择一个会话，或发起新的私聊、群聊。</p>
        <button class="btn btn-primary" @click="openNew"><Plus :size="16" /> 发起新会话</button>
      </template>
    </div>
    <template v-else>
      <header class="chat-header">
        <button class="icon-btn chat-back" title="返回" aria-label="返回" @click="closeMobileChat"><ArrowLeft :size="20" /></button>
        <button class="chat-peer" type="button" title="查看会话信息" @click="openPeer">
          <UserAvatar v-if="!isGroup && conv.peer" :user="conv.peer" :size="40" show-status :online="peerOnline" />
          <div v-else class="group-avatar chat-group-avatar" :style="{ background: avatarBackground(conv.name || '群聊') }"><Users :size="19" /></div>
          <div class="chat-peer-text">
            <div class="chat-peer-name">{{ conv.name }}<span v-if="peerIsAgent" class="ai-header-chip"><Bot :size="12" /> AI</span></div>
            <div class="chat-peer-status" :class="{ online: !isGroup && peerOnline }">{{ headerStatus }}</div>
          </div>
        </button>
        <div class="chat-actions">
          <template v-if="!isGroup && conv.peer && !peerIsAgent">
            <button class="icon-btn" title="语音通话" aria-label="语音通话" @click="callPeer('audio')"><Phone :size="18" /></button>
            <button class="icon-btn" title="视频通话" aria-label="视频通话" @click="callPeer('video')"><Video :size="18" /></button>
          </template>
          <button class="icon-btn" :class="{ active: searchOpen }" title="搜索聊天记录" aria-label="搜索聊天记录" @click="toggleSearch"><Search :size="18" /></button>
          <button class="icon-btn" :class="{ active: conv.pinned }" :title="conv.pinned ? '取消置顶' : '置顶会话'" :aria-label="conv.pinned ? '取消置顶' : '置顶会话'" @click="togglePin"><Pin :size="18" /></button>
          <button class="icon-btn" :class="{ active: conv.muted }" :title="conv.muted ? '关闭免打扰' : '消息免打扰'" :aria-label="conv.muted ? '关闭免打扰' : '消息免打扰'" @click="toggleMute"><BellOff v-if="conv.muted" :size="18" /><Bell v-else :size="18" /></button>
          <button v-if="isGroup" class="icon-btn" :class="{ active: state.ui.groupInfoOpen }" title="群信息" aria-label="群信息" @click="state.ui.groupInfoOpen = !state.ui.groupInfoOpen"><Users :size="18" /></button>
        </div>
      </header>

      <div class="chat-main">
        <div v-if="isGroup && conv.announcement" class="announcement-bar"><Megaphone :size="16" /><div><strong>群公告</strong><p>{{ conv.announcement }}</p></div></div>
        <div v-if="!conv.myRole" class="admin-readonly-bar"><ShieldAlert v-if="false" :size="14" /><span>你正在以管理员身份查看该群，不是群成员，仅可浏览。</span></div>

        <div v-if="peerIsAgent" class="ai-chat-banner" :class="{ thinking: aiRunActive, warning: aiOffline }">
          <span class="ai-chat-banner-icon"><Bot :size="18" /></span>
          <div class="ai-chat-banner-copy">
            <strong>{{ aiOffline ? "AI 助手当前未启用" : (agentInfo?.description || "AI 助手已就绪") }}<span v-if="!aiOffline" class="ai-chat-model">{{ state.ai?.status?.model || "DSH" }}</span></strong>
            <p>{{ aiOffline ? "请联系管理员在后台启用 AI 助手。" : (agentInfo?.greeting || "由 DeepSeek Harness 驱动，对话保存在服务器端，登录任意设备均可继续。") }}</p>
            <div v-if="!aiOffline" class="ai-capability-row"><span>图片理解</span><span>联网搜索</span><span>网页读取</span><span>深度思考 · {{ state.ai?.status?.reasoningEffort || "high" }}</span><span>内置 DSH</span></div>
          </div>
          <div class="ai-chat-banner-side">
            <span v-if="aiRunActive" class="ai-run-chip" :class="aiRun.status"><Loader2 :size="13" class="spin" />{{ aiRun.status === "queued" ? "等待 AI 工作主机…" : "AI 正在思考…" }}</span>
            <span v-else-if="aiRun?.status === 'failed'" class="ai-run-chip failed" :title="aiRun.error">上次运行失败</span>
            <button v-if="aiRunActive || aiRun?.status === 'failed'" class="btn btn-ghost btn-sm" type="button" @click="openAiSettings"><Cpu :size="14" /> AI 主机</button>
          </div>
        </div>

        <div v-if="searchOpen" class="chat-search-panel">
          <form class="chat-search-form" @submit.prevent="runSearch">
            <Search :size="16" />
            <input ref="searchInput" v-model="searchQuery" placeholder="搜索当前会话的消息…" @keydown.esc="clearSearch" />
            <button class="btn btn-primary btn-sm" type="submit" :disabled="searching || !searchQuery.trim()">{{ searching ? "搜索中" : "搜索" }}</button>
            <button class="icon-btn small" type="button" title="关闭搜索" aria-label="关闭搜索" @click="clearSearch"><X :size="16" /></button>
          </form>
          <div v-if="searchError" class="search-error">{{ searchError }}</div>
          <div v-if="searchDone && searchResults.length === 0" class="search-empty">未找到相关消息</div>
          <div v-else-if="searchResults.length" class="search-results">
            <button v-for="r in searchResults" :key="r.id" type="button" class="search-result" @click="jumpTo(r)">
              <div class="search-result-top"><strong>{{ r.sender?.nickname || "系统消息" }}</strong><span>{{ fmtClock(r.createdAt) }}</span></div>
              <div class="search-result-body">{{ msgPreview(r) }}</div>
            </button>
          </div>
          <div v-else-if="!searching && !searchDone" class="search-hint">输入关键词搜索文本消息与文件名，点击结果可定位到原消息。</div>
        </div>

        <div ref="scrollEl" class="messages-scroll" @scroll.passive="onScroll">
          <div v-if="state.hasMoreBefore" class="load-more">
            <button class="btn btn-ghost btn-sm" type="button" :disabled="state.loadingOlder" @click="loadOlder"><Loader2 v-if="state.loadingOlder" :size="14" class="spin" /><span>{{ state.loadingOlder ? "加载中…" : "加载更早的消息" }}</span></button>
          </div>
          <div v-if="state.messages.length === 0" class="messages-empty">还没有消息，发送第一条消息开始聊天吧。</div>
          <template v-for="(m, i) in state.messages" :key="m.id">
            <div v-if="showDate(i)" class="date-sep"><span>{{ fmtDateLabel(m.createdAt) }}</span></div>
            <MessageItem :message="m" :show-avatar="!sameGroup(i)" :show-name="showName(i)" :highlight="state.ui.highlightId === m.id" />
          </template>
          <div v-if="state.hasMoreAfter" class="history-hint">以上是历史消息 <button type="button" @click="goBottom">回到最新</button></div>
        </div>

        <button v-if="!state.isNearBottom" class="jump-bottom" type="button" @click="goBottom"><ArrowDown :size="16" /><span>{{ state.hasMoreAfter ? "回到最新消息" : "回到最底部" }}</span></button>
        <Composer />
      </div>
      <GroupInfoPanel v-if="isGroup && state.ui.groupInfoOpen" />
    </template>
  </section>
</template>
