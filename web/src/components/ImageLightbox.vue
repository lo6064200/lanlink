<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { state } from "../store/index.js";
import { X, ZoomIn, ZoomOut, RotateCcw, Download, Image as ImageIcon, Maximize } from "lucide-vue-next";
import { triggerDownload } from "../utils/http.js";

const lb = computed(() => state.ui.lightbox || {});
const scale = ref(1);
const tx = ref(0);
const ty = ref(0);
const dragging = ref(false);
let dragStart = null;
let suppressClick = false;

function close() { state.ui.lightbox = null; }
function reset() { scale.value = 1; tx.value = 0; ty.value = 0; }
watch(() => lb.value.url, reset);

function setScale(next) {
  const v = Math.min(6, Math.max(0.5, Math.round(next * 100) / 100));
  scale.value = v;
  if (v <= 1) { tx.value = 0; ty.value = 0; }
}
function zoomIn() { setScale(scale.value + (scale.value < 2 ? 0.25 : 0.5)); }
function zoomOut() { setScale(scale.value - (scale.value <= 2 ? 0.25 : 0.5)); }
function toggleZoom() { if (scale.value > 1) reset(); else { scale.value = 2; tx.value = 0; ty.value = 0; } }
function onWheel(e) { if (e.deltaY < 0) zoomIn(); else zoomOut(); }
function onPointerDown(e) {
  if (scale.value <= 1 || (e.button !== 0 && e.pointerType === "mouse")) return;
  dragging.value = true;
  dragStart = { x: e.clientX, y: e.clientY, tx: tx.value, ty: ty.value };
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
}
function onPointerMove(e) {
  if (!dragging.value || !dragStart) return;
  tx.value = dragStart.tx + e.clientX - dragStart.x;
  ty.value = dragStart.ty + e.clientY - dragStart.y;
  suppressClick = true;
}
function onPointerUp() {
  if (!dragging.value) return;
  dragging.value = false; dragStart = null;
  setTimeout(() => { suppressClick = false; }, 0);
}
function onStageClick(e) { if (e.target === e.currentTarget && !suppressClick) close(); }
function download() {
  if (lb.value.file) triggerDownload(lb.value.file);
  else if (lb.value.url) { const a = document.createElement("a"); a.href = lb.value.url; a.download = lb.value.name || "image"; document.body.appendChild(a); a.click(); a.remove(); }
}
function onKey(e) {
  if (!state.ui.lightbox) return;
  if (e.key === "+" || e.key === "=") zoomIn();
  else if (e.key === "-") zoomOut();
  else if (e.key === "0") reset();
}
window.addEventListener("keydown", onKey);
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));
</script>

<template>
  <Teleport to="body">
    <div class="lightbox-layer" role="dialog" aria-modal="true" aria-label="图片预览">
      <header class="lightbox-top">
        <div class="lightbox-title"><span class="lightbox-icon"><ImageIcon :size="17" /></span><span class="lightbox-name">{{ lb.name || "图片" }}</span></div>
        <button class="lightbox-btn" type="button" title="关闭图片预览 (Esc)" aria-label="关闭图片预览" @click="close"><X :size="22" /></button>
      </header>
      <div class="lightbox-stage" :class="{ dragging }" @click="onStageClick" @dblclick="toggleZoom" @wheel.prevent="onWheel" @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp">
        <img :src="lb.url" :alt="lb.name || '聊天图片'" class="lightbox-image" :style="{ transform: 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')' }" draggable="false" />
      </div>
      <footer class="lightbox-tools">
        <div class="lightbox-tools-group">
          <button class="lightbox-btn" type="button" title="缩小" aria-label="缩小图片" :disabled="scale <= 0.5" @click="zoomOut"><ZoomOut :size="19" /></button>
          <button class="lightbox-zoom-label" type="button" title="双击图片切换缩放" @click="reset">{{ Math.round(scale * 100) }}%</button>
          <button class="lightbox-btn" type="button" title="放大" aria-label="放大图片" :disabled="scale >= 6" @click="zoomIn"><ZoomIn :size="19" /></button>
          <button class="lightbox-btn" type="button" title="恢复原始大小" aria-label="重置缩放" @click="reset"><RotateCcw :size="18" /></button>
        </div>
        <span class="lightbox-hint"><Maximize :size="13" /> 双击切换缩放 · 滚轮缩放 · 放大后可拖动</span>
        <button class="lightbox-download" type="button" title="下载原图" @click="download"><Download :size="17" /> 下载原图</button>
      </footer>
    </div>
  </Teleport>
</template>