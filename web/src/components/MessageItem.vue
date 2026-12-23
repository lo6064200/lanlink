<script setup>
import { computed } from "vue";
import { state, revokeMessage, toast } from "../store/index.js";
import { fileUrl, triggerDownload } from "../utils/http.js";
import { fmtClock, fmtSize, fileKind } from "../utils/format.js";
import { Reply, Trash2, Download, Eye, FileText, FileSpreadsheet, Presentation, FileArchive, FileImage, FileVideo, FileAudio, File } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import VoiceBubble from "./VoiceBubble.vue";

const props = defineProps({
  message: { type: Object, required: true },
  showAvatar: { type: Boolean, default: true },
  showName: { type: Boolean, default: false },
  highlight: { type: Boolean, default: false },
});
const m = computed(() => props.message);
const isOwn = computed(() => m.value.senderId === (state.me && state.me.id));
const isSystem = computed(() => m.value.type === "system");
const isRevoked = computed(() => !!m.value.revokedAt);
const sender = computed(() => m.value.sender || { id: m.value.senderId, nickname: "未知用户", avatar: "" });
const senderName = computed(() => sender.value.nickname || sender.value.username || "未知用户");
const canRecall = computed(() => !isRevoked.value && !isSystem.value && !!m.value.senderId && (isOwn.value || state.me?.role === "admin" || (state.activeDetail?.type === "group" && ["owner", "admin"].includes(state.activeDetail.myRole))));
const isMentioned = computed(() => Array.isArray(m.value.mentions) && m.value.mentions.includes(state.me?.id));
const readLabel = computed(() => {
  if (!isOwn.value) return "";
  const n = Number(m.value.readCount) || 0;
  if (state.activeDetail?.type === "group") return n > 0 ? n + " 人已读" : "未读";
  return n > 0 ? "已读" : "未读";
});
const kind = computed(() => fileKind(m.value.file?.name, m.value.file?.mime));
const fileIcon = computed(() => ({
  pdf: FileText, doc: FileText, sheet: FileSpreadsheet, slide: Presentation, archive: FileArchive,
  image: FileImage, video: FileVideo, audio: FileAudio, text: FileText,
})[kind.value.key] || File);
function escapeHtml(v) { return String(v).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[ch])); }
const textHtml = computed(() => escapeHtml(m.value.content || "")
  .replace(/@([\p{L}\p{N}_]{1,24})/gu, '<span class="mention">@$1</span>')
  .replace(/\n/g, "<br>"));
function reply() { state.ui.replyTo = m.value; }
async function recall() {
  if (!window.confirm("确定要撤回这条消息吗？")) return;
  try { await revokeMessage(m.value.id); toast("消息已撤回", "success"); }
  catch (err) { toast(err.message || "撤回失败", "error"); }
}
function openImage() { state.ui.lightbox = { url: fileUrl(m.value.fileId), name: m.value.file?.name || "图片", file: m.value.file }; }
function previewFile() { if (m.value.file) state.ui.filePreview = m.value.file; }
function download() { if (m.value.file) triggerDownload(m.value.file); }
</script>

<template>
  <div v-if="isSystem" class="msg-system"><span>{{ m.content }}</span></div>
  <div v-else class="msg-row" :class="{ own: isOwn, compact: !showAvatar, mentioned: isMentioned, revoked: isRevoked, highlight: highlight }" :data-msg-id="m.id">
    <div v-if="!isOwn" class="msg-avatar">
      <UserAvatar v-if="showAvatar" :user="sender" :size="34" />
      <span v-else class="avatar-spacer"></span>
    </div>
    <div class="msg-body">
      <div v-if="showName && !isOwn" class="msg-sender">
        {{ senderName }}<span v-if="m.sender?.role === 'admin'" class="role-tag">管理员</span>
      </div>
      <div v-if="m.replyTo" class="reply-quote" :class="{ revoked: m.replyTo.revokedAt }">
        <span class="reply-sender">{{ m.replyTo.senderName }}</span>
        <span class="reply-text">{{ m.replyTo.revokedAt ? "原消息已撤回" : (m.replyTo.content || "[" + m.replyTo.type + "]") }}</span>
      </div>
      <div class="msg-bubble" :class="['bubble-' + m.type, { 'is-revoked': isRevoked }]">
        <template v-if="isRevoked">
          <span class="revoked-text">{{ m.revokedBy && m.revokedBy !== m.senderId ? "管理员撤回了一条消息" : (isOwn ? "你撤回了一条消息" : senderName + " 撤回了一条消息") }}</span>
        </template>
        <template v-else-if="m.type === 'text'">
          <div class="msg-text" v-html="textHtml"></div>
          <span v-if="isMentioned && !isOwn" class="mention-me">@了你</span>
        </template>
        <template v-else-if="m.type === 'image' && m.file">
          <button class="msg-image" type="button" title="点击查看大图" @click="openImage"><img :src="fileUrl(m.fileId)" :alt="m.file.name || '图片'" loading="lazy" /></button>
          <div v-if="m.content" class="msg-caption">{{ m.content }}</div>
        </template>
        <template v-else-if="m.type === 'video' && m.file">
          <video class="msg-video" :src="fileUrl(m.fileId)" controls preload="metadata" playsinline></video>
          <div class="msg-file-line"><span class="msg-file-name">{{ m.file.name }}</span><span>{{ fmtSize(m.file.size) }}</span></div>
          <div v-if="m.content" class="msg-caption">{{ m.content }}</div>
        </template>
        <template v-else-if="m.type === 'voice' && m.file">
          <VoiceBubble :message="m" />
          <div v-if="m.content" class="msg-caption">{{ m.content }}</div>
        </template>
        <template v-else-if="m.type === 'file' && m.file">
          <div class="file-card">
            <div class="file-icon"><component :is="fileIcon" :size="22" /></div>
            <div class="file-info">
              <div class="file-name" :title="m.file.name">{{ m.file.name }}</div>
              <div class="file-sub">{{ kind.label }} · {{ fmtSize(m.file.size) }}</div>
            </div>
            <div class="file-actions">
              <button class="file-btn" type="button" title="预览" @click="previewFile"><Eye :size="16" /></button>
              <button class="file-btn" type="button" title="下载" @click="download"><Download :size="16" /></button>
            </div>
          </div>
          <div v-if="m.content" class="msg-caption">{{ m.content }}</div>
        </template>
        <template v-else>
          <div class="msg-text">{{ m.content || "（暂不支持的消息类型）" }}</div>
        </template>
      </div>
      <div class="msg-meta">
        <span class="msg-time">{{ fmtClock(m.createdAt) }}</span>
        <span v-if="m.filtered" class="filtered-tag">敏感词已过滤</span>
        <span v-if="isOwn" class="msg-read" :class="{ read: (Number(m.readCount) || 0) > 0 }">{{ readLabel }}</span>
        <span class="msg-actions">
          <button v-if="!isRevoked" type="button" title="回复" @click="reply"><Reply :size="13" /></button>
          <button v-if="canRecall" type="button" title="撤回" @click="recall"><Trash2 :size="13" /></button>
        </span>
      </div>
    </div>
    <div v-if="isOwn" class="msg-avatar">
      <UserAvatar v-if="showAvatar" :user="sender" :size="34" />
      <span v-else class="avatar-spacer"></span>
    </div>
  </div>
</template>
