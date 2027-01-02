<script setup>
import { computed, reactive, ref, watch, onMounted } from "vue";
import {
  state, loadAiStatus, loadDesktopAiHosts, saveAiPersonalKey, saveAiPreferences,
  registerThisDeviceAsAiHost, revokeAiHost, setDesktopAiHostEnabled,
  setDesktopAiHostRuntime, resumeDesktopAiHosts, startDirect, selectTab, toast,
} from "../store/index.js";
import { Bot, KeyRound, ShieldCheck, Cpu, Loader2, RefreshCw, ArrowRight, Trash2, Power, Save, CircleAlert, Info, Check, Sparkles, Server, Laptop, Plus } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import { fmtListTime } from "../utils/format.js";

const status = computed(() => state.ai.status);
const unifiedModel = computed(() => (status.value?.companyModel?.active ? status.value.companyModel : null));
const agents = computed(() => status.value?.agents || []);
const desktopHosts = computed(() => state.ai.desktopHosts || []);
const bridge = typeof window !== "undefined" ? window.lanlinkDesktop : null;
const hasDesktop = !!(bridge && typeof bridge.aiHostAdd === "function");

const refreshing = ref(false);
const personalInput = ref("");
const savingKey = ref(false);
const clearingKey = ref(false);
const savingPrefer = ref(false);
const savingHostPref = ref(false);
const registering = ref(false);
const openingAgent = ref(null);
const hostBusy = reactive({});
const drafts = reactive({});

const allHosts = computed(() => {
  if (!status.value) return [];
  const out = [];
  if (status.value.serverHost) out.push({ ...status.value.serverHost, builtIn: true });
  for (const h of status.value.hosts || []) out.push({ ...h, builtIn: false });
  return out;
});

const localHostHere = computed(() => desktopHosts.value.find((h) => sameOrigin(h.serverUrl, location.origin)) || null);

function sameOrigin(a, b) { try { return new URL(a).origin === new URL(b).origin; } catch { return false; } }
function localFor(id) { return desktopHosts.value.find((h) => h.id === id) || null; }
function hostOnline(h) { const local = localFor(h.id); return local ? !!local.online : !!h.online; }
function hostStateLabel(h) {
  if (h.builtIn) return h.online ? "服务器内置" : "未配置";
  const local = localFor(h.id);
  if (local) {
    if (!local.enabled) return "已停用";
    if (local.paused) return "已暂停";
    if (local.connecting) return "连接中";
    return local.online ? "在线" : "离线";
  }
  return h.online ? "在线" : "离线";
}
function hostChipClass(h) {
  if (h.builtIn) return h.online ? "online" : "muted";
  const local = localFor(h.id);
  if (local && (!local.enabled || local.paused)) return "muted";
  return hostOnline(h) ? "online" : "idle";
}
function hostMeta(h) {
  const parts = [];
  if (h.builtIn) {
    parts.push(h.online ? "由服务器内置 DSH 运行，无需客户端在线，也无需单独安装 DSH" : "服务器主机暂不可用");
    return parts.join(" · ");
  }
  parts.push(h.platform || "桌面端");
  const local = localFor(h.id);
  if (local) {
    if (!local.enabled) parts.push("本机已停用");
    else if (local.paused) parts.push("连接已暂停，请点击恢复");
    else if (local.connecting) parts.push("正在连接服务器");
    else if (local.online) parts.push("已与服务器建立连接");
    else parts.push("当前未连接");
    parts.push("运行时：" + (local.dshCommand || "客户端内置 DSH"));
  } else parts.push(h.online ? "在线" : "离线");
  if (h.lastSeenAt) parts.push("最近在线 " + fmtListTime(h.lastSeenAt));
  return parts.join(" · ");
}

watch(desktopHosts, (list) => {
  for (const h of list || []) {
    if (!drafts[h.id]) drafts[h.id] = { dshCommand: h.dshCommand || "", dshEntry: h.dshEntry || "" };
  }
}, { deep: true, immediate: true });

onMounted(async () => { await refresh(false); });

async function refresh(showToast = true) {
  refreshing.value = true;
  try {
    await loadAiStatus();
    await resumeDesktopAiHosts();
    if (showToast) toast("AI 助手配置已刷新", "success");
  } finally { refreshing.value = false; }
}
async function openAgentChat(agent) {
  if (openingAgent.value) return;
  openingAgent.value = agent.id;
  try { await startDirect(agent.userId); } finally { openingAgent.value = null; }
}
async function submitPersonalKey() {
  const value = personalInput.value.trim();
  if (value.length < 8) { toast("请输入有效的 API Key（至少 8 位）", "error"); return; }
  savingKey.value = true;
  try { await saveAiPersonalKey(value); personalInput.value = ""; }
  catch {} finally { savingKey.value = false; }
}
async function clearPersonalKey() {
  if (!window.confirm("确定清除保存在服务器上的个人 API Key 吗？清除后将回退使用公司 API Key。")) return;
  clearingKey.value = true;
  try { await saveAiPersonalKey(""); } catch {} finally { clearingKey.value = false; }
}
async function changePrefer(event) {
  const el = event.target; const value = el.value;
  if (value === status.value.prefer) return;
  savingPrefer.value = true;
  try { await saveAiPreferences({ prefer: value }); toast("已更新 API Key 使用偏好", "success"); }
  catch { el.value = status.value?.prefer || "company"; }
  finally { savingPrefer.value = false; }
}
async function changeHost(event) {
  const el = event.target; const value = el.value;
  if (value === (status.value.selectedHostId || "")) return;
  savingHostPref.value = true;
  try { await saveAiPreferences({ hostId: value }); toast(value ? "已指定 AI 工作主机" : "已设为自动选择工作主机", "success"); }
  catch { el.value = status.value?.selectedHostId || ""; }
  finally { savingHostPref.value = false; }
}
async function registerHost() {
  if (registering.value) return;
  registering.value = true;
  try { await registerThisDeviceAsAiHost(); }
  catch (err) { toast(err.message || "登记 AI 工作主机失败", "error"); }
  finally { registering.value = false; }
}
async function toggleLocal(local) {
  if (!local || hostBusy[local.id]) return;
  hostBusy[local.id] = true;
  try {
    const next = !local.enabled;
    await setDesktopAiHostEnabled(local.id, next);
    toast(next ? "本机 AI 工作主机已启用" : "本机 AI 工作主机已停用", "success");
  } catch {} finally { hostBusy[local.id] = false; }
}
async function saveLocalRuntime(local) {
  const draft = drafts[local.id];
  if (!draft || hostBusy[local.id]) return;
  hostBusy[local.id] = true;
  try {
    await setDesktopAiHostRuntime(local.id, { dshCommand: draft.dshCommand.trim(), dshEntry: draft.dshEntry.trim() });
    toast("本机 DSH 运行时设置已保存", "success");
  } catch {} finally { hostBusy[local.id] = false; }
}
async function resumeLocal() {
  await resumeDesktopAiHosts();
  toast("已恢复本机 AI 工作主机的连接", "success");
}
async function removeHost(h) {
  if (hostBusy[h.id]) return;
  if (!window.confirm("确定移除 AI 工作主机「" + h.name + "」吗？移除后服务器将不再向它派发 AI 任务。")) return;
  hostBusy[h.id] = true;
  try { await revokeAiHost(h.id); } catch {} finally { hostBusy[h.id] = false; }
}
function goAdmin() {
  if (state.me?.role !== "admin") return;
  state.admin.sub = "ai";
  selectTab("admin");
}
</script>

<template>
  <div class="page-view ai-view">
    <header class="page-head">
      <div>
        <p class="eyebrow">AI 工作台</p>
        <h1 class="page-title">让 AI 助手成为你的同事</h1>
        <p class="page-desc">管理员可以为每个 AI 助手设定不同人格与职责。你可以使用公司统一配置的 API Key，也可以带上自己的密钥；对话记录始终保存在服务器，登录任意设备都能继续。</p>
        <p class="page-desc"><strong>内置 DSH，无需另装：</strong>支持发送图片让助手识别、联网搜索与读取网页，以及可调强度的深度思考。</p>
      </div>
      <div class="ai-page-actions">
        <button v-if="state.me?.role === 'admin'" class="btn btn-ghost" type="button" @click="goAdmin"><ShieldCheck :size="15" /> AI 管理后台</button>
        <button class="btn btn-ghost" type="button" :disabled="refreshing" @click="refresh(true)"><Loader2 v-if="refreshing" :size="15" class="spin" /><RefreshCw v-else :size="15" /> 刷新</button>
      </div>
    </header>

    <div v-if="!status && state.ai.loading" class="panel-empty ai-loading"><Loader2 :size="24" class="spin" /><p>正在读取 AI 助手配置…</p></div>
    <div v-else-if="!status" class="panel-empty ai-loading">
      <CircleAlert :size="28" />
      <p>{{ state.ai.error || "暂时无法加载 AI 助手配置" }}</p>
      <button class="btn btn-primary btn-sm" type="button" @click="refresh(false)">重试</button>
    </div>

    <template v-else>
      <div v-if="!status.enabled" class="ai-banner ai-banner-warn">
        <CircleAlert :size="18" />
        <div><strong>AI 助手目前未启用</strong><p>{{ unifiedModel ? "管理员还没有开启 AI 功能，暂时无法使用公司统一模型。" : "管理员还没有开启 AI 功能。你仍可提前保存自己的 API Key，开启后即可直接使用。" }}</p></div>
      </div>
      <div v-else-if="unifiedModel && !unifiedModel.ready" class="ai-banner ai-banner-warn">
        <CircleAlert :size="18" />
        <div v-if="unifiedModel.blocked"><strong>当前账号无法使用公司统一模型</strong><p>管理员已限制你的账号访问公司 API 模型。如需使用，请联系管理员解除限制。</p></div>
        <div v-else><strong>公司统一模型暂不可用</strong><p>管理员正在配置或调整公司统一模型，请稍后刷新页面重试。</p></div>
      </div>
      <div v-else-if="!unifiedModel && !status.hasCompanyKey && !status.personalKey?.set" class="ai-banner ai-banner-warn">
        <CircleAlert :size="18" />
        <div><strong>还缺少可用的 API Key</strong><p>公司暂未配置共享密钥，你也尚未保存个人密钥。请在下方「我的 API Key」中配置，或联系管理员。</p></div>
      </div>

      <section class="panel ai-agents-panel">
        <div class="ai-section-head">
          <div>
            <h2><Sparkles :size="19" /> 选择一位 AI 助手</h2>
            <p>每位助手拥有独立的人格设定，会记住你在该会话里的历史上下文。</p>
          </div>
          <span class="ai-count-chip">{{ agents.length }} 位助手</span>
        </div>
        <div v-if="agents.length === 0" class="panel-empty ai-agents-empty">
          <Bot :size="34" />
          <h3>还没有可用的 AI 助手</h3>
          <p v-if="state.me?.role === 'admin'">打开「AI 管理后台」，创建第一位带有人格设定的 AI 助手吧。</p>
          <p v-else>请联系系统管理员在管理后台创建并启用 AI 助手。</p>
          <button v-if="state.me?.role === 'admin'" class="btn btn-primary btn-sm" type="button" @click="goAdmin">去创建 AI 助手 <ArrowRight :size="15" /></button>
        </div>
        <div v-else class="ai-agent-grid">
          <article v-for="a in agents" :key="a.id" class="ai-agent-card">
            <div class="ai-agent-card-top">
              <UserAvatar :user="a" :size="52" />
              <div class="ai-agent-card-title"><h3>{{ a.name }}</h3><span class="ai-agent-role"><Bot :size="12" /> AI 助手</span></div>
            </div>
            <p class="ai-agent-desc">{{ a.description || "随时可以聊天的 AI 助手" }}</p>
            <p v-if="a.greeting" class="ai-agent-greeting"><span>开场白</span>{{ a.greeting }}</p>
            <button class="btn btn-primary ai-agent-start" type="button" :disabled="openingAgent === a.id" @click="openAgentChat(a)">
              <Loader2 v-if="openingAgent === a.id" :size="15" class="spin" /><Bot v-else :size="15" />
              {{ openingAgent === a.id ? "正在打开会话…" : "开始对话" }} <ArrowRight :size="15" />
            </button>
          </article>
        </div>
      </section>

      <div class="ai-layout">
        <section v-if="unifiedModel" class="panel ai-keys-panel ai-unified-client">
          <div class="ai-section-head">
            <div>
              <h2><ShieldCheck :size="19" /> 公司统一模型</h2>
              <p>由管理员统一配置、验证和调度，所有成员使用同一个公司模型服务，无需填写 API Key，也无法选择具体的上游模型。</p>
            </div>
          </div>
          <div class="ai-key-status-list">
            <div class="ai-key-status-row">
              <span class="ai-key-status-icon" :class="{ ready: unifiedModel.ready }"><ShieldCheck :size="18" /></span>
              <div class="ai-key-status-text">
                <strong>服务状态</strong>
                <p v-if="unifiedModel.ready">公司统一模型可用，可直接选择下方助手开始对话。</p>
                <p v-else-if="unifiedModel.blocked">你的账号已被管理员限制访问公司 API 模型。</p>
                <p v-else>管理员正在配置公司模型，请稍后刷新。</p>
              </div>
              <span class="ai-state-chip" :class="unifiedModel.ready ? 'online' : 'muted'">{{ unifiedModel.ready ? "可用" : (unifiedModel.blocked ? "已屏蔽" : "准备中") }}</span>
            </div>
            <div class="ai-key-status-row">
              <span class="ai-key-status-icon ready"><RefreshCw :size="18" /></span>
              <div class="ai-key-status-text">
                <strong>自动容错</strong>
                <p>某个模型暂时不可用时会自动切换到下一个并继续回答，无需手动切换。</p>
              </div>
            </div>
          </div>
          <p class="field-hint ai-unified-note"><Info :size="13" /> 对话记录仍会保存在服务器上，换一台设备登录后可以继续之前的会话。</p>
        </section>
        <section v-else class="panel ai-keys-panel">
          <div class="ai-section-head">
            <div>
              <h2><KeyRound :size="19" /> 我的 API Key</h2>
              <p>密钥加密保存在服务器上，只用于代表你发起 AI 请求，任何页面都不会回显完整密钥。</p>
            </div>
          </div>

          <div class="ai-key-status-list">
            <div class="ai-key-status-row">
              <span class="ai-key-status-icon" :class="{ ready: status.hasCompanyKey }"><ShieldCheck :size="18" /></span>
              <div class="ai-key-status-text">
                <strong>公司 API Key</strong>
                <p>{{ status.hasCompanyKey ? "管理员已配置，全公司成员可使用" : "管理员尚未配置" }}<template v-if="status.companyKey?.set && status.companyKey.hint"> · 尾号 {{ status.companyKey.hint }}</template></p>
              </div>
              <span class="ai-state-chip" :class="status.hasCompanyKey ? 'online' : 'muted'">{{ status.hasCompanyKey ? "已配置" : "未配置" }}</span>
            </div>
            <div class="ai-key-status-row">
              <span class="ai-key-status-icon" :class="{ ready: status.personalKey?.set }"><KeyRound :size="18" /></span>
              <div class="ai-key-status-text">
                <strong>我的个人 API Key</strong>
                <p>{{ status.personalKey?.set ? "已加密保存，仅你的账号可用来发起 AI 请求" : "尚未设置" }}<template v-if="status.personalKey?.set && status.personalKey.hint"> · 尾号 {{ status.personalKey.hint }}</template></p>
              </div>
              <span class="ai-state-chip" :class="status.personalKey?.set ? 'online' : 'muted'">{{ status.personalKey?.set ? "已配置" : "未配置" }}</span>
            </div>
          </div>

          <div class="ai-prefer-row">
            <div>
              <label class="field-label" for="ai-key-prefer">密钥使用偏好</label>
              <p class="field-hint">同时配置了两种密钥时，优先使用哪一个。</p>
            </div>
            <select id="ai-key-prefer" class="select ai-mini-select" :value="status.prefer" :disabled="savingPrefer" @change="changePrefer">
              <option value="company">优先使用公司 Key</option>
              <option value="personal">优先使用我的 Key</option>
            </select>
          </div>

          <div v-if="status.allowPersonalKeys" class="ai-personal-key-box">
            <form class="ai-key-form" @submit.prevent="submitPersonalKey">
              <label class="field-label" for="ai-personal-key">保存个人 API Key（DeepSeek）</label>
              <div class="ai-key-input-row">
                <input id="ai-personal-key" v-model="personalInput" class="input" type="password" autocomplete="new-password" maxlength="512" placeholder="sk-…（不会回显已保存的密钥）" aria-label="个人 API Key" />
                <button class="btn btn-primary" type="submit" :disabled="savingKey || !personalInput.trim()"><Loader2 v-if="savingKey" :size="15" class="spin" /><Save v-else :size="15" /> 保存密钥</button>
              </div>
            </form>
            <button v-if="status.personalKey?.set" class="btn btn-ghost btn-sm ai-key-clear" type="button" :disabled="clearingKey" @click="clearPersonalKey"><Loader2 v-if="clearingKey" :size="14" class="spin" /><Trash2 v-else :size="14" /> 清除已保存的个人 Key</button>
            <p class="field-hint"><Info :size="13" /> 个人 Key 只保存在你的账号下。要让任意设备都能看到 Agent 聊天记录，聊天记录会保存在服务器；API Key 不会下发给其他成员。</p>
          </div>
          <div v-else class="ai-key-disabled-note"><Info :size="15" /> 管理员已关闭成员使用个人 API Key 的权限，当前只能使用公司 Key。</div>
        </section>

        <section class="panel ai-hosts-panel">
          <div class="ai-section-head">
            <div>
              <h2><Cpu :size="19" /> AI 工作主机</h2>
              <p>指定由哪台设备实际运行 DSH Agent。服务器与 Electron 客户端都已内置 DSH 运行时，无需另外安装 Node.js 或命令行工具。主机离线时任务会排队等待；换一台设备登录后也可以指定其他主机继续。</p>
            </div>
          </div>

          <div class="ai-host-pref-row">
            <div>
              <label class="field-label" for="ai-host-pref">任务调度主机</label>
              <p class="field-hint">「自动选择」会优先使用在线的已登记设备，其次使用服务器内置主机。</p>
            </div>
            <select id="ai-host-pref" class="select ai-mini-select" :value="status.selectedHostId || ''" :disabled="savingHostPref" @change="changeHost">
              <option value="">自动选择</option>
              <option value="server">服务器内置主机</option>
              <option v-for="h in status.hosts || []" :key="h.id" :value="h.id">{{ h.name }}{{ h.online ? "（在线）" : "（离线）" }}</option>
            </select>
          </div>

          <div class="ai-host-register-row">
            <p><Info :size="14" /> {{ hasDesktop ? "在此设备登录的同一账号可以把它登记为 AI 工作主机，让本机直接运行 DSH。" : "这里可以查看和管理工作主机。要登记新的工作主机，请在 LANLink 桌面客户端中操作。" }}</p>
            <template v-if="hasDesktop">
              <button v-if="!localHostHere" class="btn btn-primary btn-sm" type="button" :disabled="registering" @click="registerHost"><Loader2 v-if="registering" :size="14" class="spin" /><Plus v-else :size="14" /> 登记此设备为 AI 工作主机</button>
              <span v-else class="ai-host-here-ok"><Check :size="14" /> 此设备已登记为工作主机</span>
            </template>
          </div>

          <div class="ai-host-list">
            <article v-for="h in allHosts" :key="h.id" class="ai-host-row" :class="{ selected: status.selectedHostId === h.id }">
              <span class="ai-host-icon" :class="{ builtin: h.builtIn }"><Server v-if="h.builtIn" :size="20" /><Laptop v-else :size="20" /></span>
              <div class="ai-host-main">
                <div class="ai-host-title">
                  <strong>{{ h.name }}</strong>
                  <span class="ai-state-chip" :class="hostChipClass(h)">{{ hostStateLabel(h) }}</span>
                  <span v-if="status.selectedHostId === h.id" class="ai-selected-tag">当前指定</span>
                </div>
                <p class="ai-host-meta">{{ hostMeta(h) }}</p>
                <p v-if="localFor(h.id)?.lastError" class="ai-host-error"><CircleAlert :size="13" /> {{ localFor(h.id).lastError }}</p>
                <template v-if="localFor(h.id)">
                  <div class="ai-host-controls">
                    <button class="btn btn-ghost btn-sm" type="button" :disabled="!!hostBusy[h.id]" @click="toggleLocal(localFor(h.id))"><Power :size="14" /> {{ localFor(h.id).enabled ? "停用" : "启用" }}本机</button>
                    <button v-if="localFor(h.id).paused" class="btn btn-ghost btn-sm" type="button" :disabled="!!hostBusy[h.id]" @click="resumeLocal"><RefreshCw :size="14" /> 恢复连接</button>
                    <button class="btn btn-ghost btn-sm danger" type="button" :disabled="!!hostBusy[h.id]" @click="removeHost(h)"><Trash2 :size="14" /> 移除主机</button>
                  </div>
                  <details v-if="drafts[h.id]" class="ai-host-runtime">
                    <summary>本机 DSH 运行时设置</summary>
                    <div class="form-row">
                      <div><label class="field-label" :for="'ai-host-cmd-' + h.id">DSH 启动命令（可选）</label><input :id="'ai-host-cmd-' + h.id" v-model="drafts[h.id].dshCommand" class="input" maxlength="500" placeholder="留空使用客户端内置 DSH" /></div>
                      <div><label class="field-label" :for="'ai-host-entry-' + h.id">入口脚本（可选）</label><input :id="'ai-host-entry-' + h.id" v-model="drafts[h.id].dshEntry" class="input" maxlength="500" placeholder="D:\lanlink\node_modules\@deepseek-ai\dsh\lib\bin.js" /></div>
                    </div>
                    <p class="field-hint">两栏都留空即使用 LANLink 客户端内置的 DSH，无需额外安装。只有需要使用其他版本或自定义运行时，才填写 node.exe 与 bin.js 的绝对路径（两栏需同时填写）。</p>
                    <button class="btn btn-ghost btn-sm" type="button" :disabled="!!hostBusy[h.id]" @click="saveLocalRuntime(localFor(h.id))"><Save :size="14" /> 保存本机运行时</button>
                  </details>
                </template>
                <div v-else-if="!h.builtIn" class="ai-host-remote-actions">
                  <span>请在登记该主机的设备上启用、恢复或调整运行时</span>
                  <button class="btn btn-ghost btn-sm danger" type="button" :disabled="!!hostBusy[h.id]" @click="removeHost(h)"><Trash2 :size="14" /> 移除</button>
                </div>
              </div>
            </article>
          </div>

          <p class="ai-host-foot"><Info :size="14" /> 无论由哪台主机执行，AI 的回复都会保存回服务器上的同一段会话。你在另一台设备登录后仍能看到完整对话，并可切换别的主机继续。</p>
        </section>
      </div>
    </template>
  </div>
</template>
