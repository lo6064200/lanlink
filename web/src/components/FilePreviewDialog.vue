<script setup>
import { computed, ref, watch } from "vue";
import { state } from "../store/index.js";
import { X, Download, Loader2, AlertCircle, File, Copy, Check, FileText } from "lucide-vue-next";
import { fileUrl, fetchFileText, triggerDownload } from "../utils/http.js";
import { fileKind, fmtSize } from "../utils/format.js";

const file = computed(() => state.ui.filePreview || {});
const kindInfo = computed(() => fileKind(file.value.name || "", file.value.mime || ""));
const extension = computed(() => String(file.value.name || "").split(".").pop().toLowerCase());
const previewKind = computed(() => {
  const k = kindInfo.value.key;
  if (["image", "video", "audio", "pdf"].includes(k)) return k;
  if (k === "text" || k === "sheet" || ["json", "csv", "log", "md", "txt", "xml", "yaml", "yml"].includes(extension.value)) return "text";
  if (String(file.value.mime || "").startsWith("text/")) return "text";
  return "unsupported";
});
const url = computed(() => file.value.id ? fileUrl(file.value.id) : "");
const MAX_CHARS = 200000;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const text = ref("");
const textLoading = ref(false);
const textError = ref("");
const textTruncated = ref(false);
const copied = ref(false);
const mediaError = ref("");
let loadSeq = 0;
let copyTimer = null;

watch(() => file.value.id, () => { mediaError.value = ""; copied.value = false; loadText(); }, { immediate: true });

async function loadText() {
  const seq = ++loadSeq;
  text.value = ""; textError.value = ""; textTruncated.value = false;
  if (previewKind.value !== "text") return;
  if (Number(file.value.size || 0) > MAX_TEXT_BYTES) { textError.value = "该文本文件较大，建议下载后查看。"; return; }
  textLoading.value = true;
  try {
    const raw = await fetchFileText(file.value.id);
    if (seq !== loadSeq) return;
    if (raw.length > MAX_CHARS) { text.value = raw.slice(0, MAX_CHARS); textTruncated.value = true; }
    else text.value = raw;
    if (!raw) text.value = "（文件内容为空）";
  } catch (err) { if (seq === loadSeq) textError.value = err.message || "读取文件内容失败"; }
  finally { if (seq === loadSeq) textLoading.value = false; }
}
function close() { state.ui.filePreview = null; }
function download() { triggerDownload(file.value); }
async function copyText() {
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text.value);
    else {
      const ta = document.createElement("textarea"); ta.value = text.value; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
    copied.value = true; if (copyTimer) clearTimeout(copyTimer); copyTimer = setTimeout(() => { copied.value = false; }, 1800);
  } catch {}
}
</script>

<template>
  <Teleport to="body">
    <div class="file-preview-layer" role="dialog" aria-modal="true" :aria-label="'文件预览：' + (file.name || '')" @click.self="close">
      <section class="file-preview-dialog" :class="'preview-' + previewKind">
        <header class="file-preview-head">
          <div class="file-preview-heading">
            <span class="file-preview-kind-icon"><FileText v-if="previewKind === 'text'" :size="21" /><File v-else :size="21" /></span>
            <div><h2>{{ file.name || "文件预览" }}</h2><p>{{ kindInfo.label }} · {{ fmtSize(file.size) }}</p></div>
          </div>
          <button class="icon-btn" type="button" title="关闭文件预览 (Esc)" aria-label="关闭文件预览" @click="close"><X :size="21" /></button>
        </header>

        <div class="file-preview-body">
          <div v-if="previewKind === 'image'" class="file-preview-media">
            <img v-if="!mediaError" :src="url" :alt="file.name || '图片预览'" @error="mediaError = '图片加载失败，请下载后查看'" />
            <div v-if="mediaError" class="file-preview-error"><AlertCircle :size="28" /><p>{{ mediaError }}</p></div>
          </div>

          <div v-else-if="previewKind === 'video'" class="file-preview-media">
            <video :src="url" controls playsinline preload="metadata" @error="mediaError = '视频加载失败，可能是格式不受支持，请下载后查看'"></video>
            <p v-if="mediaError" class="file-preview-media-note error">{{ mediaError }}</p>
          </div>

          <div v-else-if="previewKind === 'audio'" class="file-preview-audio">
            <div class="file-preview-audio-art"><File :size="40" /></div>
            <h3>{{ file.name }}</h3>
            <audio :src="url" controls preload="metadata" @error="mediaError = '音频加载失败，可能是格式不受支持，请下载后查看'"></audio>
            <p v-if="mediaError" class="file-preview-media-note error">{{ mediaError }}</p>
          </div>

          <iframe v-else-if="previewKind === 'pdf'" class="file-preview-pdf" :src="url" :title="file.name || 'PDF 预览'"></iframe>

          <template v-else-if="previewKind === 'text'">
            <div v-if="textLoading" class="file-preview-state"><Loader2 :size="24" class="spin" /><p>正在读取文件内容…</p></div>
            <div v-else-if="textError" class="file-preview-error"><AlertCircle :size="28" /><p>{{ textError }}</p></div>
            <div v-else class="file-preview-text-wrap">
              <div class="file-preview-text-toolbar"><span>文本预览</span><button class="btn btn-ghost btn-sm" type="button" @click="copyText"><Check v-if="copied" :size="14" /><Copy v-else :size="14" /> {{ copied ? "已复制" : "复制内容" }}</button></div>
              <pre class="file-preview-text">{{ text }}</pre>
              <p v-if="textTruncated" class="file-preview-truncated">文件内容较长，仅显示前 {{ MAX_CHARS.toLocaleString() }} 个字符。请下载查看完整内容。</p>
            </div>
          </template>

          <div v-else class="file-preview-unsupported">
            <span class="file-preview-unsupported-icon"><File :size="40" /></span>
            <h3>该格式暂不支持在线预览</h3>
            <p>这是 {{ kindInfo.label }} 文件，请下载到本地后使用对应的应用打开。</p>
          </div>
        </div>

        <footer class="file-preview-foot">
          <span class="file-preview-foot-hint">LANLink 文件预览</span>
          <button class="btn btn-primary" type="button" @click="download"><Download :size="16" /> 下载文件</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>