<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { state, localStream, remoteStream, acceptCall, declineCall, hangupCall, toggleCallMute, toggleCallCamera } from "../store/index.js";
import { Phone, PhoneOff, Mic, MicOff, Video, VideoOff, PhoneIncoming, PhoneOutgoing, ShieldCheck, Loader2 } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import { fmtDuration } from "../utils/format.js";

const call = computed(() => state.call || { peer: {}, mode: "audio", status: "", direction: "outgoing", muted: false, cameraOn: false, startedAt: null });
const now = ref(Date.now());
let timer = null;
const remoteVideo = ref(null);
const localVideo = ref(null);

const isIncoming = computed(() => call.value.direction === "incoming" && call.value.status === "incoming");
const isVideoStage = computed(() => call.value.mode === "video" && !isIncoming.value);
const isConnected = computed(() => call.value.status === "connected");
const elapsed = computed(() => fmtDuration(isConnected.value && call.value.startedAt ? (now.value - call.value.startedAt) / 1000 : 0));
const statusText = computed(() => {
  if (isIncoming.value) return call.value.mode === "video" ? "邀请你进行视频通话" : "邀请你进行语音通话";
  if (call.value.status === "outgoing" || call.value.status === "ringing") return "正在等待对方接听…";
  if (call.value.status === "connecting") return "正在建立连接…";
  if (call.value.status === "connected") return elapsed.value;
  return "通话中";
});
const modeLabel = computed(() => call.value.mode === "video" ? "视频通话" : "语音通话");
const hasRemoteVideo = computed(() => call.value.mode === "video" && !!remoteStream.value && remoteStream.value.getVideoTracks().length > 0);

function attach(el, stream) { if (el && el.srcObject !== (stream || null)) { try { el.srcObject = stream || null; } catch {} } }
watch([remoteVideo, remoteStream, isVideoStage], () => { attach(remoteVideo.value, remoteStream.value); }, { flush: "post" });
watch([localVideo, localStream, isVideoStage, () => call.value.cameraOn], () => { attach(localVideo.value, localStream.value); }, { flush: "post" });

onMounted(() => { timer = setInterval(() => { now.value = Date.now(); }, 500); });
onBeforeUnmount(() => { if (timer) clearInterval(timer); if (remoteVideo.value) remoteVideo.value.srcObject = null; if (localVideo.value) localVideo.value.srcObject = null; });
</script>

<template>
  <Teleport to="body">
    <div class="call-layer" :class="[call.mode, call.status]" role="dialog" aria-modal="true" :aria-label="modeLabel">
      <header class="call-topbar">
        <div class="call-brand"><span class="call-brand-mark"><ShieldCheck :size="17" /></span><span>LANLink <em>{{ modeLabel }}</em></span></div>
        <span class="call-encrypted">点对点直连</span>
      </header>

      <section v-if="isVideoStage" class="call-video-stage">
        <video ref="remoteVideo" class="call-remote-video" autoplay playsinline :class="{ hidden: !hasRemoteVideo }"></video>
        <div v-if="!hasRemoteVideo" class="call-remote-placeholder">
          <div class="call-avatar-glow"><UserAvatar :user="call.peer" :size="112" /></div>
          <h2>{{ call.peer.nickname || "对方" }}</h2>
          <p class="call-status-text"><Loader2 v-if="!isConnected" :size="15" class="spin" /> {{ isConnected ? "已接通" : statusText }}</p>
        </div>
        <div v-if="isConnected" class="call-video-name-tag"><span class="call-live-dot"></span>{{ call.peer.nickname || "对方" }} · {{ elapsed }}</div>
        <video ref="localVideo" class="call-local-video" :class="{ hidden: !localStream || !call.cameraOn }" autoplay playsinline muted></video>
        <div v-if="localStream && !call.cameraOn" class="call-camera-off"><VideoOff :size="20" /><span>摄像头已关闭</span></div>
        <div v-if="isConnected" class="call-video-status"><Loader2 :size="14" class="spin" /> {{ statusText }}</div>
      </section>

      <section v-else class="call-audio-stage">
        <div class="call-audio-rings" :class="{ pulsing: isIncoming || call.status === 'ringing' || call.status === 'outgoing' }">
          <span class="ring ring-1"></span><span class="ring ring-2"></span><span class="ring ring-3"></span>
          <div class="call-avatar-glow"><UserAvatar :user="call.peer" :size="128" /></div>
        </div>
        <div class="call-peer-text">
          <p class="call-peer-label">{{ isIncoming ? "来自" : "正在呼叫" }}</p>
          <h2>{{ call.peer.nickname || "同事" }}</h2>
          <p class="call-status-text"><Loader2 v-if="!isConnected && !isIncoming" :size="15" class="spin" /><span v-else-if="isConnected" class="call-live-dot"></span>{{ isConnected ? "通话中 · " + elapsed : statusText }}</p>
        </div>
      </section>

      <footer class="call-controls">
        <template v-if="isIncoming">
          <div class="call-action-wrap"><button class="call-round-btn decline" type="button" aria-label="拒绝来电" @click="declineCall"><PhoneOff :size="25" /></button><span>拒绝</span></div>
          <div class="call-action-wrap"><button class="call-round-btn accept" type="button" aria-label="接听来电" @click="acceptCall"><Phone :size="25" /></button><span>接听</span></div>
        </template>
        <template v-else>
          <div class="call-action-wrap"><button class="call-round-btn control" :class="{ active: call.muted }" type="button" :aria-label="call.muted ? '取消静音' : '静音'" :title="call.muted ? '取消静音' : '静音'" @click="toggleCallMute"><MicOff v-if="call.muted" :size="22" /><Mic v-else :size="22" /></button><span>{{ call.muted ? "取消静音" : "静音" }}</span></div>
          <div v-if="call.mode === 'video'" class="call-action-wrap"><button class="call-round-btn control" :class="{ active: !call.cameraOn }" type="button" :aria-label="call.cameraOn ? '关闭摄像头' : '开启摄像头'" :title="call.cameraOn ? '关闭摄像头' : '开启摄像头'" @click="toggleCallCamera"><VideoOff v-if="!call.cameraOn" :size="22" /><Video v-else :size="22" /></button><span>{{ call.cameraOn ? "关闭摄像头" : "开启摄像头" }}</span></div>
          <div class="call-action-wrap"><button class="call-round-btn decline" type="button" aria-label="挂断通话" @click="hangupCall"><PhoneOff :size="25" /></button><span>挂断</span></div>
        </template>
      </footer>
    </div>
  </Teleport>
</template>