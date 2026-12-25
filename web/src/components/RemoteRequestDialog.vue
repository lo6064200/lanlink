<script setup>
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
import { state, respondRemoteRequest } from "../store/index.js";
import { MonitorSmartphone, ShieldAlert, Eye, Hand, X, Check, Loader2, Clock, Lock, UserRound } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";

const now = ref(Date.now());
let tick = null;
onMounted(() => { tick = setInterval(() => { now.value = Date.now(); }, 500); });
onBeforeUnmount(() => { if (tick) clearInterval(tick); });

const incoming = computed(() => state.remote.pending
  .filter((p) => p.targetDeviceId === state.remote.deviceId && p.status === "pending")
  .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)));
const req = computed(() => incoming.value[0] || null);
const remaining = computed(() => req.value ? Math.max(0, Math.ceil(((req.value.expiresAt || 0) - now.value) / 1000)) : 0);
const responding = computed(() => !!req.value && state.remote.respondingId === req.value.id);
const requester = computed(() => req.value ? { id: req.value.requesterUserId, nickname: req.value.requesterNickname, username: req.value.requesterUsername, avatar: req.value.requesterAvatar } : {});
const wantsControl = computed(() => req.value && req.value.requestedMode === "control");

function answer(accept, mode) {
  if (!req.value || responding.value) return;
  respondRemoteRequest(req.value.id, accept, accept ? mode : undefined);
}
</script>

<template>
  <Teleport to="body">
    <div v-if="req" class="remote-dialog-layer" role="dialog" aria-modal="true" aria-label="远程协助请求">
      <div class="remote-dialog-card">
        <div class="remote-dialog-glow"></div>
        <header class="remote-dialog-head">
          <span class="remote-dialog-icon" :class="{ control: wantsControl }"><MonitorSmartphone :size="23" /></span>
          <div>
            <p class="eyebrow">来自已登录同事的远程请求</p>
            <h2>{{ wantsControl ? "请求控制你的电脑" : "请求查看你的屏幕" }}</h2>
          </div>
          <span class="remote-dialog-count"><Clock :size="13" /> {{ remaining }} 秒</span>
        </header>

        <div class="remote-dialog-person">
          <UserAvatar :user="requester" :size="46" show-status :online="true" />
          <div>
            <strong>{{ req.requesterNickname || req.requesterUsername || "同事" }}</strong>
            <p>{{ req.requesterDeviceName || "对方的桌面设备" }} · 服务器中转</p>
          </div>
          <span class="remote-dialog-mode" :class="{ control: wantsControl }"><Hand v-if="wantsControl" :size="13" /><Eye v-else :size="13" /> {{ wantsControl ? "申请鼠标键盘控制" : "申请仅查看" }}</span>
        </div>

        <div v-if="req.note" class="remote-dialog-note"><span>对方留言</span><p>{{ req.note }}</p></div>

        <div class="remote-dialog-warning" :class="{ control: wantsControl }">
          <ShieldAlert :size="18" />
          <div v-if="wantsControl">
            <strong>允许控制后，对方可以操作你的鼠标和键盘</strong>
            <p>只有在你认识并信任对方时才选择“允许控制”。如果只想让对方看看，请选择“仅允许查看”。屏幕内容会实时发送给对方，你可以随时停止共享。</p>
          </div>
          <div v-else>
            <strong>允许后，对方将实时看到你选中的屏幕</strong>
            <p>对方只能查看画面，不能操作你的鼠标和键盘。你可以随时在远程桌面页或悬浮提示中停止共享。</p>
          </div>
        </div>

        <p class="remote-dialog-hint"><Lock :size="12" /> 本次授权只对当前请求有效，不会自动同意之后的请求。</p>

        <footer class="remote-dialog-actions">
          <button class="btn btn-ghost danger" type="button" :disabled="responding" @click="answer(false)"><X :size="15" /> 拒绝</button>
          <span class="remote-dialog-spacer"></span>
          <button v-if="wantsControl" class="btn btn-ghost" type="button" :disabled="responding" @click="answer(true, 'assist')"><Eye :size="15" /> 仅允许查看</button>
          <button class="btn btn-primary" type="button" :disabled="responding" @click="answer(true, wantsControl ? 'control' : 'assist')">
            <Loader2 v-if="responding" :size="15" class="spin" /><component v-else :is="wantsControl ? Hand : Eye" :size="15" />
            {{ wantsControl ? "允许控制" : "允许查看" }}
          </button>
        </footer>
        <p v-if="incoming.length > 1" class="remote-dialog-queue">还有 {{ incoming.length - 1 }} 个请求等待处理，将依次显示。</p>
      </div>
    </div>
  </Teleport>
</template>
