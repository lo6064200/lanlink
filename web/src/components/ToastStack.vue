<script setup>
import { state, dismissToast } from "../store/index.js";
import { CheckCircle2, AlertCircle, Info } from "lucide-vue-next";
</script>

<template>
  <TransitionGroup name="toast" tag="div" class="toast-stack" aria-live="polite">
    <div v-for="t in state.toasts" :key="t.id" class="toast" :class="t.type" @click="dismissToast(t.id)">
      <CheckCircle2 v-if="t.type === 'success'" :size="17" />
      <AlertCircle v-else-if="t.type === 'error'" :size="17" />
      <Info v-else :size="17" />
      <span>{{ t.message }}</span>
    </div>
  </TransitionGroup>
</template>