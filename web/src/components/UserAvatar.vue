<script setup>
import { computed } from "vue";
import { initials, avatarBackground } from "../utils/format.js";

const props = defineProps({
  user: { type: Object, default: () => ({}) },
  size: { type: Number, default: 40 },
  showStatus: { type: Boolean, default: false },
  online: { type: Boolean, default: false },
});
const name = computed(() => props.user?.nickname || props.user?.name || props.user?.username || "?");
const px = computed(() => props.size + "px");
const font = computed(() => Math.max(11, Math.round(props.size * 0.4)) + "px");
const bg = computed(() => (props.user?.avatar ? "#dfeae7" : avatarBackground(name.value)));
</script>

<template>
  <span class="avatar" :style="{ width: px, height: px, fontSize: font, background: bg }" :title="name">
    <img v-if="user && user.avatar" :src="user.avatar" alt="" loading="lazy" />
    <template v-else>{{ initials(name) }}</template>
    <span v-if="showStatus" class="avatar-status" :class="{ on: online }"></span>
  </span>
</template>