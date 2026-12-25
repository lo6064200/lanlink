<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { state, closeRemoteControl, endRemoteSession, registerRemoteFrameListener, toast } from "../store/index.js";
import {
  MonitorSmartphone, Hand, Eye, Square, Loader2, ShieldAlert, Keyboard, Lock, Maximize2, Minimize2,
  MousePointer2, CircleStop, Info,
} from "lucide-vue-next";

const overlayEl = ref(null);
const canvasEl = ref(null);
const imeEl = ref(null);
const hasFrame = ref(false);
const frameInfo = ref({ width: 0, height: 0, seq: 0 });
const fullscreen = ref(false);

const session = computed(() => state.remote.active.find((s) => s.id === state.remote.overlaySessionId) || null);
const outgoing = computed(() => !!session.value && session.value.requesterDeviceId === state.remote.deviceId);
const control = computed(() => session.value?.grantedMode === "control");
const peerName = computed(() => session.value?.targetNickname || "对方");

let mountedSessionId = null;
let lastSeq = -1;
let decoding = false;
let pendingFrame = null;
let disposed = false;
let unregisterFrame = null;
let moveRaf = 0;
let pendingMove = null;
let activePointer = null;
let activeButton = null;
let lastMouse = { x: 0.5, y: 0.5 };
const pressedKeys = new Set();
const pressedButtons = new Set();
const VK = {
  Escape: 27, Enter: 13, Tab: 9, Backspace: 8, Delete: 46, Home: 36, End: 35, PageUp: 33, PageDown: 34,
  Insert: 45, Shift: 16, Control: 17, Alt: 18, Meta: 91, CapsLock: 20, ArrowLeft: 37, ArrowUp: 38,
  ArrowRight: 39, ArrowDown: 40, F1: 112, F2: 113, F3: 114, F4: 115, F5: 116, F6: 117, F7: 118,
  F8: 119, F9: 120, F10: 121, F11: 122, F12: 123,
};

function bridge() { try { return window.lanlinkDesktop && window.lanlinkDesktop.remoteDesktop ? window.lanlinkDesktop.remoteDesktop : null; } catch { return null; } }
function inputSessionId() { return session.value?.id || mountedSessionId; }
function send(event) {
  if (!control.value) return;
  const b = bridge(), id = inputSessionId();
  if (!b || !id) return;
  try { Promise.resolve(b.sendInput(id, event)).catch(() => {}); } catch {}
}
function sendForced(event) {
  const b = bridge(), id = inputSessionId();
  if (!b || !id) return;
  try { Promise.resolve(b.sendInput(id, event)).catch(() => {}); } catch {}
}
function sendText(text) {
  const value = String(text || "");
  for (let i = 0; i < value.length; i += 512) send({ kind: "text", text: value.slice(i, i + 512) });
}

function drawFrame(frame) {
  if (disposed || !session.value || frame.sessionId !== session.value.id) return;
  if (frame.seq === lastSeq) return;
  if (decoding) { pendingFrame = frame; return; }
  decoding = true;
  (async () => {
    try {
      const bytes = new Uint8Array(frame.bytes, 12);
      const blob = new Blob([bytes], { type: "image/jpeg" });
      const bitmap = await createImageBitmap(blob);
      if (disposed || !session.value || frame.sessionId !== session.value.id) { if (bitmap.close) bitmap.close(); return; }
      const canvas = canvasEl.value;
      if (canvas) {
        if (canvas.width !== frame.width) canvas.width = frame.width;
        if (canvas.height !== frame.height) canvas.height = frame.height;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, frame.width, frame.height);
          lastSeq = frame.seq;
          hasFrame.value = true;
          frameInfo.value = { width: frame.width, height: frame.height, seq: frame.seq };
        }
      }
      if (bitmap.close) bitmap.close();
    } catch {
      lastSeq = Math.max(lastSeq, frame.seq);
    } finally {
      decoding = false;
      const next = pendingFrame; pendingFrame = null;
      if (next && next.seq !== lastSeq) drawFrame(next);
    }
  })();
}

function handleFrame(frame) {
  if (!session.value || frame.sessionId !== session.value.id) return;
  drawFrame(frame);
}

function normalizePoint(e) {
  const c = canvasEl.value;
  if (!c) return { x: 0, y: 0 };
  const rect = c.getBoundingClientRect();
  if (!rect.width || !rect.height) return lastMouse;
  const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  lastMouse = { x, y };
  return lastMouse;
}
function queueMove(point) {
  pendingMove = point;
  if (moveRaf) return;
  moveRaf = requestAnimationFrame(() => {
    moveRaf = 0;
    const p = pendingMove; pendingMove = null;
    if (p && control.value) send({ kind: "mouse", action: "move", x: p.x, y: p.y });
  });
}
function focusInput() { try { imeEl.value?.focus({ preventScroll: true }); } catch {} }

function onPointerDown(e) {
  if (!control.value || activePointer !== null) return;
  if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
  e.preventDefault();
  focusInput();
  const point = normalizePoint(e);
  const button = e.button === 2 ? "right" : e.button === 1 ? "middle" : "left";
  activePointer = e.pointerId; activeButton = button;
  try { canvasEl.value?.setPointerCapture(e.pointerId); } catch {}
  pressedButtons.add(button);
  send({ kind: "mouse", action: "down", x: point.x, y: point.y, button });
}
function onPointerMove(e) {
  if (!control.value) return;
  if (activePointer !== null && e.pointerId !== activePointer) return;
  queueMove(normalizePoint(e));
}
function onPointerUp(e) {
  if (!control.value || activePointer === null || e.pointerId !== activePointer) return;
  e.preventDefault();
  const point = normalizePoint(e);
  const button = activeButton || (e.button === 2 ? "right" : e.button === 1 ? "middle" : "left");
  pressedButtons.delete(button);
  send({ kind: "mouse", action: "up", x: point.x, y: point.y, button });
  try { canvasEl.value?.releasePointerCapture(e.pointerId); } catch {}
  activePointer = null; activeButton = null;
}
function onPointerCancel(e) {
  if (activePointer === null || (e.pointerId !== undefined && e.pointerId !== activePointer)) return;
  releaseMouseButtons();
  activePointer = null; activeButton = null;
}
function onWheel(e) {
  if (!control.value) return;
  const point = normalizePoint(e);
  const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 240 : 1;
  send({ kind: "mouse", action: "wheel", x: point.x, y: point.y, deltaY: e.deltaY * unit });
}

function releaseMouseButtons() {
  for (const button of Array.from(pressedButtons)) send({ kind: "mouse", action: "up", x: lastMouse.x, y: lastMouse.y, button });
  pressedButtons.clear();
}
function releaseInput() {
  for (const vk of Array.from(pressedKeys)) sendForced({ kind: "key", action: "up", vk });
  pressedKeys.clear();
  for (const button of Array.from(pressedButtons)) sendForced({ kind: "mouse", action: "up", x: lastMouse.x, y: lastMouse.y, button });
  pressedButtons.clear();
  if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; pendingMove = null; }
}
function onWindowBlur() { releaseInput(); }

function onKeyDown(e) {
  if (!session.value || !outgoing.value) return;
  const t = e.target;
  if (t && t.closest && t.closest("button") && (e.key === "Enter" || e.key === " ")) return;
  if (e.isComposing || e.keyCode === 229 || e.key === "Process") return;
  if (!control.value) return;
  if (t && t.closest && t.closest("button")) focusInput();
  if (e.metaKey) { e.preventDefault(); return; }
  if (e.altKey && (e.key === "Tab" || e.key === "F4")) { e.preventDefault(); return; }
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault(); sendText(e.key); return;
  }
  const vk = e.keyCode || VK[e.key];
  if (!vk || vk < 1 || vk > 254) return;
  e.preventDefault();
  pressedKeys.add(vk);
  send({ kind: "key", action: "down", vk });
}
function onKeyUp(e) {
  if (!session.value || !outgoing.value || !control.value) return;
  if (e.isComposing || e.keyCode === 229 || e.key === "Process") return;
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) return;
  const vk = e.keyCode || VK[e.key];
  if (!vk || !pressedKeys.has(vk)) return;
  e.preventDefault();
  pressedKeys.delete(vk);
  send({ kind: "key", action: "up", vk });
}
function onCompositionEnd(e) {
  if (!control.value) return;
  const text = e.data || "";
  try { if (imeEl.value) imeEl.value.value = ""; } catch {}
  if (text) sendText(text);
}

function onFullscreenChange() {
  fullscreen.value = !!(document.fullscreenElement && overlayEl.value && (document.fullscreenElement === overlayEl.value || overlayEl.value.contains(document.fullscreenElement)));
}
function toggleFullscreen() {
  try {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (overlayEl.value && overlayEl.value.requestFullscreen) overlayEl.value.requestFullscreen().catch(() => toast("无法进入全屏模式", "info"));
  } catch {}
  nextTick(focusInput);
}
function minimize() { closeRemoteControl(); }
function endSession() {
  const s = session.value; if (!s) return;
  if (typeof window.confirm === "function" && !window.confirm("确定要结束这次远程会话吗？")) return;
  endRemoteSession(s.id);
}

onMounted(() => {
  mountedSessionId = state.remote.overlaySessionId;
  disposed = false;
  unregisterFrame = registerRemoteFrameListener(handleFrame);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onWindowBlur);
  document.addEventListener("fullscreenchange", onFullscreenChange);
  nextTick(() => { onFullscreenChange(); focusInput(); });
});
onBeforeUnmount(() => {
  releaseInput();
  disposed = true;
  if (unregisterFrame) unregisterFrame();
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("keyup", onKeyUp);
  window.removeEventListener("blur", onWindowBlur);
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  try { if (document.fullscreenElement && overlayEl.value && overlayEl.value.contains(document.fullscreenElement)) document.exitFullscreen().catch(() => {}); } catch {}
});
</script>

<template>
  <Teleport to="body">
    <div v-if="session && outgoing" ref="overlayEl" class="remote-overlay" role="dialog" aria-modal="true" aria-label="远程桌面会话">
      <header class="remote-overlay-toolbar">
        <div class="remote-overlay-title">
          <span class="remote-overlay-mark"><MonitorSmartphone :size="20" /></span>
          <div>
            <strong>{{ control ? "正在控制" : "正在查看" }} · {{ peerName }}</strong>
            <span>{{ session.targetDeviceName || "桌面设备" }}<template v-if="frameInfo.width"> · {{ frameInfo.width }} × {{ frameInfo.height }}</template></span>
          </div>
        </div>
        <span class="remote-overlay-secure"><Lock :size="12" /> 服务器中转</span>
        <span class="remote-overlay-mode" :class="{ control }"><Hand v-if="control" :size="13" /><Eye v-else :size="13" /> {{ control ? "可控制" : "仅查看" }}</span>
        <div class="remote-overlay-tools">
          <button type="button" class="remote-overlay-tool" :title="fullscreen ? '退出全屏' : '全屏显示'" @click="toggleFullscreen"><component :is="fullscreen ? Minimize2 : Maximize2" :size="15" /> {{ fullscreen ? "退出全屏" : "全屏" }}</button>
          <button type="button" class="remote-overlay-tool" title="收起窗口，会话保持连接" @click="minimize"><Minimize2 :size="15" /> 收起</button>
          <button type="button" class="remote-overlay-tool danger" @click="endSession"><Square :size="13" /> 结束会话</button>
        </div>
      </header>

      <div class="remote-stage">
        <div v-if="!hasFrame" class="remote-stage-wait">
          <span class="remote-stage-spinner"><Loader2 :size="27" class="spin" /></span>
          <h2>等待对方屏幕画面…</h2>
          <p>对方同意后，画面会通过已登录的服务器中转到这里。</p>
        </div>
        <canvas
          ref="canvasEl"
          v-show="hasFrame"
          class="remote-canvas"
          :class="{ control }"
          tabindex="-1"
          aria-label="对方屏幕画面"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerCancel"
          @wheel.prevent="onWheel"
          @contextmenu.prevent
        ></canvas>
        <div v-if="hasFrame && !control" class="remote-viewonly-badge"><Eye :size="14" /> 仅查看 · 无法操作对方电脑</div>
        <div v-if="hasFrame" class="remote-input-help"><Keyboard :size="13" /><span v-if="control">点击画面后可发送鼠标和键盘输入，支持中文输入法</span><span v-else>对方只允许你查看画面，鼠标与键盘输入已禁用</span></div>
      </div>

      <textarea ref="imeEl" class="remote-ime-input" aria-label="远程文字输入" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" @compositionend="onCompositionEnd"></textarea>
    </div>
  </Teleport>
</template>
