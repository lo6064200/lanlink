<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from "vue";
import { state, sendMessage, toast } from "../store/index.js";
import { uploadFile as uploadFileRequest } from "../utils/http.js";
import { msgPreview, fmtClock, fmtDuration } from "../utils/format.js";
import { Smile, Image, Paperclip, Mic, Send, X, Reply, AtSign, Check, Loader2, LockKeyhole, Upload, Trash2 } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";

const text = ref("");
const textareaEl = ref(null);
const imageInput = ref(null);
const fileInput = ref(null);
const busy = ref(false);
const showEmoji = ref(false);
const showMention = ref(false);
const mentionQuery = ref("");
const uploading = ref(false);
const uploadName = ref("");
const uploadPercent = ref(0);
const recording = ref(false);
const recSeconds = ref(0);
const clock = ref(Date.now());
const dragOver = ref(false);
let clockTimer = null;
let recorder = null, recStream = null, recTimer = null, recStart = 0, recChunks = [], recDiscard = false, recMime = "";

const EMOJIS = ["😀","😄","😁","😂","🤣","😊","😍","🤗","😘","😋","😎","🤔","😅","😂","😭","😢","😡","😤","😱","🥳","👍","👏","🙏","👌","🙌","🫶","💪","🤝","👋","🎉","🎂","💐","🌹","🌞","🌈","🔥","⭐","💯","❤️","💙","💚","💛","🧡","💜","✨","☕","🍱","🎁","📷","📌","✅","❌","⚡","💤","🚀"];
const isGroup = computed(() => state.activeDetail?.type === "group");
const myMember = computed(() => state.members.find((m) => m.id === state.me?.id) || null);
const isManager = computed(() => state.me?.role === "admin" || ["owner", "admin"].includes(state.activeDetail?.myRole));
const myMutedUntil = computed(() => (isGroup.value && myMember.value ? Number(myMember.value.mutedUntil) || 0 : 0));
const blockedReason = computed(() => {
  if (!state.activeDetail) return "";
  if (!state.activeDetail.myRole) return "你正在以管理员身份查看该群，不是群成员，无法在此发言。";
  if (isGroup.value && state.activeDetail.mutedAll && !isManager.value) return "群主已开启全员禁言，暂时无法发言。";
  if (myMutedUntil.value > clock.value) return "你已被管理员禁言，解除时间 " + fmtClock(myMutedUntil.value) + "。";
  return "";
});
const placeholder = computed(() => {
  if (state.ui.replyTo) return "输入回复内容…";
  return isGroup.value ? "输入消息，输入 @ 可提及成员…" : "输入消息…";
});
const canSend = computed(() => !busy.value && !uploading.value && text.value.trim().length > 0 && text.value.length <= 4000);
const maxMb = computed(() => Number(state.config.maxUploadMb) || 50);
const mentionCandidates = computed(() => {
  const q = mentionQuery.value.trim().toLowerCase();
  return state.members.filter((m) => m.id !== state.me?.id && !m.banned && ((m.nickname || "").toLowerCase().includes(q) || (m.username || "").toLowerCase().includes(q))).slice(0, 8);
});

watch(() => state.activeId, () => {
  text.value = ""; state.ui.replyTo = null; showEmoji.value = false; showMention.value = false;
  if (recording.value) stopRecording(true);
  nextTick(resize);
});
watch(() => state.ui.replyTo, (v) => { if (v) nextTick(() => { textareaEl.value?.focus(); }); });
watch(text, () => nextTick(resize));
onMounted(() => { clockTimer = setInterval(() => { clock.value = Date.now(); }, 30000); });
onBeforeUnmount(() => { clearInterval(clockTimer); if (recTimer) clearInterval(recTimer); if (recording.value) { recDiscard = true; try { recorder && recorder.stop(); } catch {} } if (recStream) for (const t of recStream.getTracks()) t.stop(); });

function resize() { const el = textareaEl.value; if (!el) return; el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 160) + "px"; }
function onInput() { resize(); const el = textareaEl.value; if (!el) return; if (isGroup.value) { const before = text.value.slice(0, el.selectionStart || 0); const m = /(?:^|\s)@([^\s@]{0,24})$/.exec(before); if (m) { mentionQuery.value = m[1]; showMention.value = true; } else showMention.value = false; } else showMention.value = false; }
function insertAtCursor(str) {
  const el = textareaEl.value; const start = el ? (el.selectionStart ?? text.value.length) : text.value.length; const end = el ? (el.selectionEnd ?? start) : start;
  text.value = text.value.slice(0, start) + str + text.value.slice(end);
  nextTick(() => { const e = textareaEl.value; if (!e) return; e.focus(); const p = start + str.length; e.setSelectionRange(p, p); resize(); });
}
function insertEmoji(emoji) { insertAtCursor(emoji); }
function insertMention(member) {
  const name = member.nickname || member.username;
  const el = textareaEl.value; const pos = el ? (el.selectionStart ?? text.value.length) : text.value.length;
  const before = text.value.slice(0, pos); const after = text.value.slice(pos);
  const match = /(?:^|\s)@[^\s@]*$/.exec(before);
  const start = match ? match.index + (match[0][0] === "@" ? 0 : 1) : pos;
  const inserted = "@" + name + " ";
  text.value = before.slice(0, start) + inserted + after;
  showMention.value = false;
  nextTick(() => { const e = textareaEl.value; if (!e) return; e.focus(); const p = start + inserted.length; e.setSelectionRange(p, p); resize(); });
}
function collectMentionIds(content) { if (!isGroup.value) return []; const ids = []; for (const m of state.members) { if (m.id === state.me?.id) continue; const name = m.nickname || m.username; if (name && content.includes("@" + name)) ids.push(m.id); } return ids; }
function onKeydown(e) {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (showMention.value && mentionCandidates.value.length) { insertMention(mentionCandidates.value[0]); return; }
    sendText();
  } else if (e.key === "Escape") { showMention.value = false; showEmoji.value = false; }
}
async function sendText() {
  if (blockedReason.value) return;
  const content = text.value.trim();
  if (!content) return;
  if (content.length > 4000) { toast("消息内容过长（最多 4000 字）", "error"); return; }
  if (busy.value || uploading.value) return;
  busy.value = true;
  try {
    const payload = { type: "text", content, mentions: collectMentionIds(content) };
    if (state.ui.replyTo) payload.replyToId = state.ui.replyTo.id;
    await sendMessage(payload);
    text.value = ""; state.ui.replyTo = null; showMention.value = false; showEmoji.value = false;
    await nextTick(); resize(); textareaEl.value?.focus();
  } catch (err) { toast(err.message || "消息发送失败", "error"); if (err.code === "BAD_REPLY") state.ui.replyTo = null; }
  finally { busy.value = false; }
}

function inferType(f) { if ((f.type || "").startsWith("image/")) return "image"; if ((f.type || "").startsWith("video/")) return "video"; return "file"; }
async function uploadAndSend(file, type, duration, replyId) {
  uploading.value = true; uploadName.value = file.name; uploadPercent.value = 0;
  try {
    const dto = await uploadFileRequest(file, { duration: duration || 0, onProgress: (p) => { uploadPercent.value = p; } });
    const payload = { type, fileId: dto.id, content: "" };
    if (replyId) payload.replyToId = replyId;
    await sendMessage(payload);
    return true;
  } catch (err) { toast(err.message || "文件发送失败", "error"); return false; }
  finally { uploading.value = false; uploadName.value = ""; uploadPercent.value = 0; }
}
async function handleFiles(fileList) {
  if (blockedReason.value) return;
  const files = Array.from(fileList || []).filter(Boolean);
  if (!files.length) return;
  if (uploading.value) { toast("请等待当前文件发送完成", "info"); return; }
  let replyId = state.ui.replyTo ? state.ui.replyTo.id : null;
  const limit = maxMb.value * 1024 * 1024;
  for (const f of files) {
    if (!f.size) { toast("「" + f.name + "」是空文件，无法发送", "error"); continue; }
    if (f.size > limit) { toast("「" + f.name + "」超过 " + maxMb.value + " MB 限制", "error"); continue; }
    const ok = await uploadAndSend(f, inferType(f), 0, replyId);
    if (ok && replyId) { replyId = null; state.ui.replyTo = null; }
  }
}
function onPickImages(e) { const files = Array.from(e.target.files || []); e.target.value = ""; handleFiles(files); }
function onPickFiles(e) { const files = Array.from(e.target.files || []); e.target.value = ""; handleFiles(files); }
function onPaste(e) {
  const items = e.clipboardData?.items || []; const files = [];
  for (const it of items) { if (it.kind === "file" && it.type.startsWith("image/")) { const f = it.getAsFile(); if (f) files.push(f); } }
  if (!files.length) return;
  e.preventDefault();
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false }).replace(/[\/:\s]/g, "-");
  const renamed = files.map((f, i) => { const ext = f.type.includes("jpeg") ? "jpg" : f.type.includes("png") ? "png" : f.type.includes("webp") ? "webp" : "png"; return new File([f], "截图_" + stamp + (i ? "_" + i : "") + "." + ext, { type: f.type || "image/png" }); });
  handleFiles(renamed);
}
function onDrop(e) { dragOver.value = false; handleFiles(e.dataTransfer?.files); }

async function startRecord() {
  if (blockedReason.value || uploading.value || recording.value) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { toast("当前页面无法使用麦克风，请使用桌面客户端或 HTTPS 访问", "error"); return; }
  try { recStream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (err) { toast("无法访问麦克风：" + (err.message || "请检查麦克风权限"), "error"); return; }
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  recMime = candidates.find((c) => { try { return MediaRecorder.isTypeSupported(c); } catch { return false; } }) || "";
  try { recorder = recMime ? new MediaRecorder(recStream, { mimeType: recMime }) : new MediaRecorder(recStream); }
  catch (err) { for (const t of recStream.getTracks()) t.stop(); recStream = null; toast("无法开始录音", "error"); return; }
  recChunks = []; recDiscard = false; recStart = Date.now(); recSeconds.value = 0;
  recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size) recChunks.push(ev.data); };
  recorder.onstop = async () => {
    const type = (recorder && recorder.mimeType) || recMime || "audio/webm";
    const chunks = recChunks; recChunks = []; const discard = recDiscard; const seconds = Math.max(1, Math.round((Date.now() - recStart) / 1000));
    if (recStream) { for (const t of recStream.getTracks()) t.stop(); recStream = null; }
    recorder = null;
    if (discard) return;
    if (!chunks.length) { toast("没有录到声音，请重试", "error"); return; }
    const blob = new Blob(chunks, { type });
    if (blob.size < 800) { toast("录音太短，请重试", "error"); return; }
    const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
    const stamp = new Date().toLocaleString("zh-CN", { hour12: false }).replace(/[\/:\s]/g, "-");
    const file = new File([blob], "语音_" + stamp + "." + ext, { type });
    const replyId = state.ui.replyTo ? state.ui.replyTo.id : null;
    const ok = await uploadAndSend(file, "voice", seconds, replyId);
    if (ok && replyId) state.ui.replyTo = null;
  };
  recorder.onerror = () => { toast("录音出错，请重试", "error"); };
  try { recorder.start(250); } catch (err) { for (const t of recStream.getTracks()) t.stop(); recStream = null; recorder = null; toast("无法开始录音", "error"); return; }
  recording.value = true; showEmoji.value = false; showMention.value = false;
  recTimer = setInterval(() => { recSeconds.value = Math.floor((Date.now() - recStart) / 1000); if (recSeconds.value >= 300) stopRecording(false); }, 250);
}
function stopRecording(cancel) {
  if (!recording.value) return;
  recDiscard = !!cancel; recording.value = false; if (recTimer) { clearInterval(recTimer); recTimer = null; }
  try { recorder && recorder.stop(); } catch { if (recStream) for (const t of recStream.getTracks()) t.stop(); recStream = null; recorder = null; if (recTimer) clearInterval(recTimer); recTimer = null; }
}
</script>

<template>
  <div class="composer-wrap" @dragover.prevent="dragOver = true" @dragleave="dragOver = false" @drop.prevent="onDrop">
    <div v-if="blockedReason" class="composer-blocked"><LockKeyhole :size="15" /><span>{{ blockedReason }}</span></div>
    <template v-else>
      <div v-if="state.ui.replyTo" class="composer-reply">
        <Reply :size="15" />
        <div class="composer-reply-text">
          <strong>回复 {{ state.ui.replyTo.sender?.nickname || "消息" }}</strong>
          <span>{{ msgPreview(state.ui.replyTo) }}</span>
        </div>
        <button type="button" class="icon-btn small" title="取消回复" @click="state.ui.replyTo = null"><X :size="15" /></button>
      </div>
      <div v-if="recording" class="recording-bar">
        <span class="rec-dot"></span>
        <span class="rec-label">正在录音</span>
        <span class="rec-time">{{ fmtDuration(recSeconds) }}</span>
        <div class="rec-buttons">
          <button type="button" class="btn btn-ghost btn-sm" @click="stopRecording(true)"><Trash2 :size="14" /> 取消</button>
          <button type="button" class="btn btn-primary btn-sm" @click="stopRecording(false)"><Check :size="15" /> 发送语音</button>
        </div>
      </div>
      <template v-else>
        <div v-if="showMention" class="mention-menu">
          <div class="mention-title"><AtSign :size="13" /> 提及群成员</div>
          <button v-for="m in mentionCandidates" :key="m.id" type="button" class="mention-item" @mousedown.prevent="insertMention(m)">
            <UserAvatar :user="m" :size="26" />
            <span class="mention-name">{{ m.nickname }}</span>
            <span class="mention-sub">{{ m.title || m.departmentName || m.username }}</span>
          </button>
          <div v-if="mentionCandidates.length === 0" class="mention-empty">没有匹配的成员</div>
        </div>
        <div v-if="showEmoji" class="emoji-panel">
          <div class="emoji-title">常用表情 <button type="button" class="icon-btn small" @click="showEmoji = false"><X :size="13" /></button></div>
          <div class="emoji-grid"><button v-for="(e, i) in EMOJIS" :key="i" type="button" class="emoji-btn" @click="insertEmoji(e)">{{ e }}</button></div>
        </div>
        <div class="composer-card">
          <textarea ref="textareaEl" v-model="text" class="composer-textarea" rows="1" :placeholder="placeholder" :maxlength="4000" @input="onInput" @keydown="onKeydown" @paste="onPaste"></textarea>
          <div class="composer-toolbar">
            <div class="composer-tools">
              <button type="button" class="tool-btn" :class="{ active: showEmoji }" title="表情" aria-label="表情" @click="showEmoji = !showEmoji; showMention = false"><Smile :size="19" /></button>
              <button type="button" class="tool-btn" title="发送图片" aria-label="发送图片" @click="imageInput?.click()"><Image :size="19" /></button>
              <button type="button" class="tool-btn" title="发送文件" aria-label="发送文件" @click="fileInput?.click()"><Paperclip :size="19" /></button>
              <button type="button" class="tool-btn" title="录制语音" aria-label="录制语音" @click="startRecord"><Mic :size="19" /></button>
            </div>
            <div class="composer-send-area">
              <span class="composer-hint">Enter 发送 · Shift+Enter 换行</span>
              <span v-if="text.length > 3500" class="char-count" :class="{ over: text.length >= 4000 }">{{ text.length }}/4000</span>
              <button type="button" class="send-btn" :disabled="!canSend" title="发送" aria-label="发送" @click="sendText">
                <Loader2 v-if="busy" :size="17" class="spin" /><Send v-else :size="17" />
              </button>
            </div>
          </div>
        </div>
      </template>
      <div v-if="uploading" class="upload-progress">
        <Upload :size="15" />
        <div class="upload-info">
          <div class="upload-name">{{ uploadName }}</div>
          <div class="upload-bar"><span :style="{ width: uploadPercent + '%' }"></span></div>
        </div>
        <span class="upload-percent">{{ uploadPercent }}%</span>
      </div>
      <div v-if="dragOver" class="drop-hint">松开以上传文件</div>
      <input ref="imageInput" type="file" accept="image/*" multiple hidden @change="onPickImages" />
      <input ref="fileInput" type="file" multiple hidden @change="onPickFiles" />
    </template>
  </div>
</template>