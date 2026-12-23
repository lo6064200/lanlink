<script setup>
import { ref, computed, onBeforeUnmount } from "vue";
import { Play, Pause } from "lucide-vue-next";
import { fileUrl } from "../utils/http.js";
import { fmtDuration } from "../utils/format.js";

const props = defineProps({ message: { type: Object, required: true } });
const audioEl = ref(null);
const playing = ref(false);
const current = ref(0);
const duration = ref(Number(props.message.file && props.message.file.duration) || 0);
const bars = computed(() => {
  let x = (Number(props.message.id) || 1) * 7919 + 13;
  return Array.from({ length: 26 }, () => { x = (x * 9301 + 49297) % 233280; return 6 + Math.round((x / 233280) * 16); });
});
const progress = computed(() => (duration.value > 0 ? Math.min(1, current.value / duration.value) : 0));
function barOpacity(i) { return i < progress.value * bars.value.length ? 1 : 0.34; }
function toggle() {
  const a = audioEl.value; if (!a) return;
  if (playing.value) a.pause(); else a.play().catch(() => {});
}
function onTime() { current.value = audioEl.value ? audioEl.value.currentTime || 0 : 0; }
function onLoaded() {
  const d = audioEl.value ? audioEl.value.duration : 0;
  if (Number.isFinite(d) && d > 0) duration.value = d;
}
function onEnded() { playing.value = false; current.value = 0; if (audioEl.value) audioEl.value.currentTime = 0; }
function seek(e) {
  const a = audioEl.value; if (!a || !duration.value) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  a.currentTime = duration.value * ratio; current.value = a.currentTime;
}
onBeforeUnmount(() => { try { audioEl.value && audioEl.value.pause(); } catch {} });
</script>

<template>
  <div class="voice-bubble">
    <audio ref="audioEl" :src="fileUrl(message.fileId)" preload="metadata" @play="playing = true" @pause="playing = false" @timeupdate="onTime" @loadedmetadata="onLoaded" @ended="onEnded"></audio>
    <button class="voice-play" type="button" :aria-label="playing ? '暂停语音' : '播放语音'" @click="toggle">
      <Pause v-if="playing" :size="16" /><Play v-else :size="16" />
    </button>
    <div class="voice-body">
      <div class="voice-bars" role="slider" aria-label="语音进度" @click="seek">
        <span v-for="(h, i) in bars" :key="i" :style="{ height: h + 'px', opacity: barOpacity(i) }"></span>
      </div>
      <span class="voice-duration">{{ fmtDuration(playing ? current : duration) }}</span>
    </div>
  </div>
</template>