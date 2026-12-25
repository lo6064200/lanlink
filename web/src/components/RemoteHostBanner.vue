<script setup>
import { computed } from "vue";
import { state, selectTab, stopHostSharing } from "../store/index.js";
import { ScreenShare, CircleStop, MonitorSmartphone, Settings } from "lucide-vue-next";

const activeHost = computed(() => state.remote.active.filter((s) => s.targetDeviceId === state.remote.deviceId));
const first = computed(() => activeHost.value[0] || null);
const names = computed(() => activeHost.value.map((s) => s.requesterNickname || s.requesterUsername || "同事"));
const modeText = computed(() => {
  if (!first.value) return "";
  if (activeHost.value.some((s) => s.grantedMode === "control")) return "可控制鼠标键盘";
  return "仅查看";
});
function stop() { stopHostSharing(); }
</script>

<template>
  <Teleport to="body">
    <div v-if="first" class="remote-host-banner" role="status" aria-live="polite">
      <span class="remote-host-pulse"><ScreenShare :size="20" /></span>
      <div class="remote-host-text">
        <strong>{{ state.remote.sharing ? "正在共享屏幕" : "正在准备共享屏幕" }} · {{ names[0] }}<template v-if="names.length > 1"> 等 {{ names.length }} 人</template></strong>
        <span>{{ first.requesterDeviceName || "对方设备" }} · {{ modeText }} · 服务器中转</span>
      </div>
      <button class="remote-host-btn" type="button" title="查看远程会话" @click="selectTab('remote')"><Settings :size="15" /> 管理</button>
      <button class="remote-host-btn stop" type="button" @click="stop"><CircleStop :size="15" /> 停止共享</button>
    </div>
  </Teleport>
</template>
