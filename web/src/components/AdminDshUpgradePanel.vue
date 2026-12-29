<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { state, loadDshUpgrade, checkDshUpgrade, installDshUpgrade, rollbackDshUpgrade, resetBundledDsh, toast } from "../store/index.js";
import { ArrowUpCircle, RefreshCw, Loader2, Download, RotateCcw, History, CheckCircle2, CircleAlert, Info, Terminal, Cpu, Globe, Server } from "lucide-vue-next";
import { fmtListTime } from "../utils/format.js";

const status = computed(() => state.admin.dshUpgrade.status);
const job = computed(() => status.value?.job || null);
const running = computed(() => job.value?.status === "running");
const checking = ref(false);
const installing = ref(false);
const acting = ref("");
const versionInput = ref("");
const logOpen = ref(true);
let pollTimer = null;
const stageLabels = { resolving: "解析 npm 版本信息", installing: "安装 DSH npm 包", verifying: "校验安装文件并启用", activating: "启用新版本", done: "升级完成", failed: "升级失败" };
const sourceLabels = { bundled: "内置运行时", custom: "管理员安装" };

function startPoll() { if (pollTimer) return; pollTimer = setInterval(() => loadDshUpgrade(), 1500); }
function stopPoll() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
function syncInput() { if (!versionInput.value) versionInput.value = status.value?.latest || ""; }

async function check() {
  checking.value = true;
  try {
    const res = await checkDshUpgrade();
    versionInput.value = res.latest || versionInput.value;
    toast(res.updateAvailable ? "发现新版本 " + res.latest : "已检查：当前已是最新可用版本", "success");
  } catch (err) { toast(err.message || "检查 DSH 更新失败", "error"); }
  finally { checking.value = false; }
}
async function install(version) {
  const v = String(version || "").trim().replace(/^v/, "");
  if (!v) { toast("请先检查更新，或输入要安装的 DSH 版本号", "error"); return; }
  if (!window.confirm("确定从 npm 安装并启用 DSH " + v + " 吗？安装期间需要服务器能访问 npm registry 并已安装 npm；完成前当前版本继续工作。")) return;
  installing.value = true;
  try {
    await installDshUpgrade(v);
    toast("已开始安装 DSH " + v, "success");
    startPoll();
  } catch (err) { toast(err.message || "启动 DSH 升级失败", "error"); }
  finally { installing.value = false; }
}
async function rollback() {
  if (!window.confirm("确定回滚到上一个 DSH 版本吗？回滚后新的 AI 任务将使用回滚后的运行时。")) return;
  acting.value = "rollback";
  try { await rollbackDshUpgrade(); toast("已回滚到上一个 DSH 版本", "success"); }
  catch (err) { toast(err.message || "回滚失败", "error"); }
  finally { acting.value = ""; }
}
async function resetBundled() {
  if (!window.confirm("确定恢复内置 DSH 运行时吗？自定义安装文件会保留在数据目录，但不再使用。")) return;
  acting.value = "reset";
  try { await resetBundledDsh(); toast("已恢复内置 DSH 运行时", "success"); }
  catch (err) { toast(err.message || "恢复内置版本失败", "error"); }
  finally { acting.value = ""; }
}

watch(() => job.value?.status, (s) => { if (s === "running") startPoll(); else stopPoll(); });
watch(status, syncInput, { immediate: true });
onMounted(async () => {
  await loadDshUpgrade();
  syncInput();
  if (running.value) startPoll();
});
onBeforeUnmount(stopPoll);
</script>

<template>
  <section class="admin-section">
    <div class="admin-card-head">
      <div>
        <h2>DSH 运行时升级</h2>
        <p>服务端统一管理内置的 DeepSeek Harness（DSH）版本：检查 npm 上的新版本，一键安装并启用，也可以回滚到上一个版本。</p>
      </div>
      <button class="btn btn-primary btn-sm" type="button" :disabled="checking || running" @click="check"><Loader2 v-if="checking" :size="15" class="spin" /><RefreshCw v-else :size="15" /> {{ checking ? "检查中…" : "检查更新" }}</button>
    </div>

    <div v-if="!status" class="panel panel-empty"><Loader2 :size="24" class="spin" /><p>正在读取 DSH 运行时状态…</p></div>
    <template v-else>
      <div class="dsh-cards">
        <div class="panel dsh-card">
          <span class="dsh-card-icon current"><Cpu :size="19" /></span>
          <div><span class="dsh-card-label">当前启用版本</span><strong>{{ status.current }}</strong><small>{{ sourceLabels[status.source] || status.source }} · {{ status.platform }} / {{ status.arch }} · Node {{ status.nodeVersion }}</small></div>
        </div>
        <div class="panel dsh-card">
          <span class="dsh-card-icon bundled"><Server :size="19" /></span>
          <div><span class="dsh-card-label">随包内置版本</span><strong>{{ status.bundledVersion }}</strong><small>随 LANLink 分发的原始运行时</small></div>
        </div>
        <div class="panel dsh-card">
          <span class="dsh-card-icon latest" :class="{ available: status.updateAvailable }"><Globe :size="19" /></span>
          <div><span class="dsh-card-label">npm 最新版本</span><strong>{{ status.latest || "尚未检查" }}</strong><small v-if="status.checkedAt">{{ status.updateAvailable ? "发现新版本，可安装" : "已是最新" }} · {{ fmtListTime(status.checkedAt) }} 检查</small><small v-else>点击右上角「检查更新」查询 npm registry</small></div>
        </div>
      </div>

      <div v-if="status.updateAvailable" class="dsh-banner update">
        <ArrowUpCircle :size="18" />
        <div><strong>发现新版本 DSH {{ status.latest }}</strong><span>当前 {{ status.current }}。升级只影响之后新启动的 AI 运行；可以随时回滚。</span></div>
        <button class="btn btn-primary btn-sm" type="button" :disabled="running || installing" @click="install(status.latest)"><Loader2 v-if="installing" :size="15" class="spin" /><Download v-else :size="15" /> 安装 {{ status.latest }}</button>
      </div>
      <div v-else-if="status.latest" class="dsh-banner ok"><CheckCircle2 :size="18" /><div><strong>当前已是最新可用版本</strong><span>如需安装其他版本，可在下方输入具体版本号。</span></div></div>

      <section class="panel dsh-install-panel">
        <h3 class="panel-subtitle"><Download :size="16" /> 安装指定版本</h3>
        <div class="dsh-install-row">
          <input v-model="versionInput" class="input" maxlength="80" placeholder="例如 0.4.0-rc.1" aria-label="DSH 版本号" :disabled="running" />
          <button class="btn btn-primary btn-sm" type="button" :disabled="running || installing" @click="install(versionInput)"><Loader2 v-if="installing" :size="15" class="spin" /><Download v-else :size="15" /> 安装并启用</button>
        </div>
        <p class="field-hint">服务端会运行 npm install --ignore-scripts 将 @deepseek-ai/dsh 安装到数据目录 <code>{{ status.installDir }}</code>，校验版本后用随包 Node 运行时启用。需服务器可访问 npm registry，且 PATH 中有 npm（当前：{{ status.npmCommand }}）。只建议使用与当前内置 Node 版本兼容的 DSH 版本；兼容性以 npm 包 engines 与运行结果为准。</p>
      </section>

      <section class="panel dsh-job-panel">
        <div class="dsh-job-head">
          <h3 class="panel-subtitle"><History :size="16" /> 升级任务</h3>
          <button v-if="job?.log?.length" class="btn btn-ghost btn-sm" type="button" @click="logOpen = !logOpen"><Terminal :size="14" /> {{ logOpen ? "收起日志" : "展开日志" }}</button>
        </div>
        <div v-if="!job" class="dsh-job-empty"><p>还没有升级任务。检查更新后点击「安装」开始。</p></div>
        <template v-else>
          <div class="dsh-job-summary" :class="job.status">
            <Loader2 v-if="job.status === 'running'" :size="18" class="spin" />
            <CheckCircle2 v-else-if="job.status === 'done'" :size="18" />
            <CircleAlert v-else :size="18" />
            <div><strong>{{ stageLabels[job.stage] || job.stage }} · DSH {{ job.version }}</strong><span>{{ job.status === "running" ? "正在安装，请稍候…" : job.status === "done" ? "升级已完成并启用" : "升级失败" }}<template v-if="job.startedAt"> · 开始于 {{ fmtListTime(job.startedAt) }}</template></span></div>
          </div>
          <p v-if="job.error" class="dsh-job-error">{{ job.error }}</p>
          <pre v-if="logOpen && job.log?.length" class="dsh-job-log">{{ job.log.join("\n") }}</pre>
        </template>
      </section>

      <section class="panel dsh-rollback-panel">
        <div><h3 class="panel-subtitle"><RotateCcw :size="16" /> 回滚与重置</h3><p class="field-hint">回滚会恢复上一次升级前的 DSH 命令与入口；恢复内置版本会把 DSH 设置清空为随包内置运行时。两者都不会删除已安装文件或聊天记录。</p></div>
        <div class="dsh-rollback-actions">
          <button class="btn btn-ghost btn-sm" type="button" :disabled="!status.canRollback || running || !!acting" @click="rollback"><Loader2 v-if="acting === 'rollback'" :size="15" class="spin" /><RotateCcw v-else :size="15" /> 回滚到 {{ status.rollbackVersion || "上一版本" }}</button>
          <button class="btn btn-ghost btn-sm" type="button" :disabled="status.source !== 'custom' || running || !!acting" @click="resetBundled"><Loader2 v-if="acting === 'reset'" :size="15" class="spin" /><RotateCcw v-else :size="15" /> 恢复内置版本</button>
        </div>
      </section>

      <div class="dsh-note"><Info :size="15" /><p>升级前请备份数据目录。升级后建议先在一个员工私聊或群聊中发送一条测试消息，确认模型、插件技能和员工主机运行正常；如有问题点击「回滚」。正在运行的 AI 任务不会被中断，但新任务会使用新运行时；员工电脑仍使用各客户端内置的 DSH。</p></div>
    </template>
  </section>
</template>
