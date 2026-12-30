<script setup>
import { computed, onMounted, onBeforeUnmount, watch } from "vue";
import { state, selectTab, openProfile, bindDesktopUpdate,updateBridgeAvailable, closeProfile, closeNewChat, closeUserCard } from "./store/index.js";
import { ArrowLeft, Loader2, ShieldAlert, ArrowUpCircle } from "lucide-vue-next";
import LoginView from "./components/LoginView.vue";
import Sidebar from "./components/Sidebar.vue";
import ChatView from "./components/ChatView.vue";
import DirectoryView from "./components/DirectoryView.vue";
import FriendsView from "./components/FriendsView.vue";
import AdminView from "./components/AdminView.vue";
import AiView from "./components/AiView.vue";
import AgentWorkView from "./components/AgentWorkView.vue";
import PluginMarketplaceView from "./components/PluginMarketplaceView.vue";
import RemoteDesktopView from "./components/RemoteDesktopView.vue";
import ProfileDialog from "./components/ProfileDialog.vue";
import NewChatDialog from "./components/NewChatDialog.vue";
import UserCardDialog from "./components/UserCardDialog.vue";
import CallOverlay from "./components/CallOverlay.vue";
import ImageLightbox from "./components/ImageLightbox.vue";
import FilePreviewDialog from "./components/FilePreviewDialog.vue";
import RemoteRequestDialog from "./components/RemoteRequestDialog.vue";
import RemoteHostBanner from "./components/RemoteHostBanner.vue";
import RemoteControlOverlay from "./components/RemoteControlOverlay.vue";
import UpdateCenterView from "./components/UpdateCenterView.vue";
import ToastStack from "./components/ToastStack.vue";

const mobilePane = computed(() => state.tab !== "chats" || state.ui.mobileChat);
const desktopBridge = typeof window !== "undefined" ? window.lanlinkDesktop : null;

function onKey(e) {
  if (e.key !== "Escape") return;
  if (state.ui.lightbox) { state.ui.lightbox = null; return; }
  if (state.ui.filePreview) { state.ui.filePreview = null; return; }
  if (state.ui.userCard) { closeUserCard(); return; }
  if (state.ui.newChatOpen) { closeNewChat(); return; }
  if (state.ui.groupInfoOpen) { state.ui.groupInfoOpen = false; return; }
  if (state.ui.profileOpen) { closeProfile(); return; }
}

watch(() => state.me?.id, (id) => {
  if (id && state.me.mustChangePassword) openProfile("security");
});
watch(() => state.config.siteName, (name) => {
  document.title = (name || "邻语 LANLink") + " · 局域网即时通讯";
}, { immediate: true });
watch(mobilePane, (open) => { document.body.classList.toggle("pane-open", !!open); });

onMounted(() => { window.addEventListener("keydown", onKey); bindDesktopUpdate(); });
onBeforeUnmount(() => { window.removeEventListener("keydown", onKey); document.body.classList.remove("pane-open"); });
</script>

<template>
  <div v-if="!state.booted" class="app-loading">
    <div class="loading-mark"><Loader2 :size="28" class="spin" /></div>
    <p>正在连接邻语 LANLink…</p>
  </div>
  <div v-else-if="state.bootError && !state.me" class="app-loading">
    <div class="loading-mark error"><ShieldAlert :size="30" /></div>
    <h2>无法连接服务器</h2>
    <p>{{ state.bootError }}</p>
    <button class="btn btn-primary" @click="location.reload()">重试</button>
    <button v-if="desktopBridge" class="btn btn-ghost" @click="desktopBridge.openConnect()">切换服务器</button>
  </div>
  <LoginView v-else-if="!state.me" />
  <div v-else class="app-shell" :class="{ 'mobile-pane-open': mobilePane }">
    <Sidebar />
    <main class="main-pane">
      <div class="mobile-back-strip" v-if="state.tab !== 'chats'">
        <button @click="selectTab('chats')"><ArrowLeft :size="16" /> 返回会话</button>
      </div>
      <div v-if="state.me.mustChangePassword" class="must-change-banner">
        <ShieldAlert :size="16" />
        <span>当前仍在使用初始密码，为了账号安全，请立即修改。</span>
        <button @click="openProfile('security')">去修改</button>
      </div>
      <div v-if="(state.update.notice?.available || state.update.status?.available) && state.update.dismissedVersion !== (state.update.notice?.latest || state.update.status?.latest) && state.tab !== 'update' && (state.me.role === 'admin' || updateBridgeAvailable())" class="update-promo">
        <ArrowUpCircle :size="17" /><span>LANLink {{ state.update.notice?.latest || state.update.status?.latest }} 已发布</span><button @click="selectTab('update')">查看更新</button><button class="update-promo-dismiss" aria-label="关闭更新提示" @click="state.update.dismissedVersion = state.update.notice?.latest || state.update.status?.latest">×</button>
      </div>
      <ChatView v-if="state.tab === 'chats'" />
      <DirectoryView v-else-if="state.tab === 'directory'" />
      <FriendsView v-else-if="state.tab === 'friends'" />
      <AiView v-else-if="state.tab === 'ai'" />
      <AgentWorkView v-else-if="state.tab === 'work'" />
      <PluginMarketplaceView v-else-if="state.tab === 'plugins'" />
      <UpdateCenterView v-else-if="state.tab === 'update'" />
      <RemoteDesktopView v-else-if="state.tab === 'remote'" />
      <AdminView v-else-if="state.tab === 'admin'" />
    </main>
    <ProfileDialog v-if="state.ui.profileOpen" />
    <NewChatDialog v-if="state.ui.newChatOpen" />
    <UserCardDialog v-if="state.ui.userCard" />
    <CallOverlay v-if="state.call" />
    <ImageLightbox v-if="state.ui.lightbox" />
    <FilePreviewDialog v-if="state.ui.filePreview" />
    <RemoteRequestDialog />
    <RemoteHostBanner />
    <RemoteControlOverlay v-if="state.remote.overlaySessionId" :key="state.remote.overlaySessionId" />
  </div>
  <ToastStack />
</template>
