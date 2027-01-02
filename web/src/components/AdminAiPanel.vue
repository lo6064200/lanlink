<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { state, loadAdminAi, saveAdminAiSettings, saveAdminAiCompanyKey, createAiAgent, updateAiAgent, disableAiAgent, saveEmployeeHost, removeEmployeeBinding, toast, discoverAdminAiProviderModels, createAdminAiProvider, updateAdminAiProvider, deleteAdminAiProvider, addAdminAiProviderModels, updateAdminAiModel, deleteAdminAiModel, reorderAdminAiModels } from "../store/index.js";
import { Bot, KeyRound, ShieldCheck, Cpu, Loader2, Save, CircleAlert, Info, Check, Sparkles, Plus, Pencil, Power, Trash2, RefreshCw, X, Laptop, UserCheck, Globe, Layers, ListOrdered, ArrowUp, ArrowDown, ShieldAlert, MessageSquare } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import { fmtListTime } from "../utils/format.js";

const ai = computed(() => state.admin.ai);
const loaded = computed(() => !!state.admin.ai.loaded);

const emptySettings = { enabled: false, allowPersonalKeys: true, model: "deepseek-flash", provider: "deepseek-official", baseUrl: "", reasoningEffort: "high", dshCommand: "", dshEntry: "", dshProfile: "sdk-minimal", globalPersona: "", identityReply: "", keywordRules: [], companyBlockedUsers: [] };
const settingsForm = ref({ ...emptySettings });
const savingSettings = ref(false);
const reloading = ref(false);
const behaviorForm = ref({ globalPersona: "", identityReply: "", keywordRules: [], companyBlockedUsers: [] });
const savingBehavior = ref(false);
const behaviorDirty = ref(false);
const behaviorLoaded = ref(false);

watch(() => state.admin.ai.settings, (s) => {
  if (s) {
    settingsForm.value = { ...emptySettings, ...s };
    if (!behaviorLoaded.value || !behaviorDirty.value) {
      behaviorForm.value = { globalPersona: s.globalPersona || "", identityReply: s.identityReply || "", keywordRules: (s.keywordRules || []).map((r) => ({ ...r })), companyBlockedUsers: [...(s.companyBlockedUsers || [])] };
      behaviorLoaded.value = true;
    }
  }
}, { immediate: true });

onMounted(async () => { await loadAdminAi(); });
async function reload(showToast = true) {
  reloading.value = true;
  try {
    behaviorDirty.value = false;
    await loadAdminAi();
    if (showToast) toast("AI 管理数据已刷新", "success");
  } finally { reloading.value = false; }
}

async function submitSettings() {
  const f = settingsForm.value;
  if (!String(f.model || "").trim()) { toast("请填写模型名称", "error"); return; }
  if (!String(f.provider || "").trim()) { toast("请填写模型 Provider", "error"); return; }
  savingSettings.value = true;
  try {
    await saveAdminAiSettings({
      enabled: !!f.enabled, allowPersonalKeys: !!f.allowPersonalKeys,
      model: String(f.model).trim(), provider: String(f.provider).trim(), baseUrl: String(f.baseUrl || "").trim(),
      reasoningEffort: String(f.reasoningEffort || "high"),
      dshCommand: String(f.dshCommand || "").trim(), dshEntry: String(f.dshEntry || "").trim(), dshProfile: String(f.dshProfile).trim(),
    });
  } catch {} finally { savingSettings.value = false; }
}

/* ---------- Company key ---------- */
const companyKeyInput = ref("");
const savingCompanyKey = ref(false);
const clearingCompanyKey = ref(false);
async function submitCompanyKey() {
  const value = companyKeyInput.value.trim();
  if (value.length < 8) { toast("请输入有效的公司 API Key（至少 8 位）", "error"); return; }
  savingCompanyKey.value = true;
  try { await saveAdminAiCompanyKey(value); companyKeyInput.value = ""; }
  catch {} finally { savingCompanyKey.value = false; }
}
async function clearCompanyKey() {
  if (!window.confirm("确定清除公司 API Key 吗？尚未配置个人 Key 的成员将无法使用 AI 助手。")) return;
  clearingCompanyKey.value = true;
  try { await saveAdminAiCompanyKey(""); } catch {} finally { clearingCompanyKey.value = false; }
}

/* ---------- Agents ---------- */
const editorOpen = ref(false);
const editingAgent = ref(null);
const savingAgent = ref(false);
const togglingAgentId = ref(null);
const agentForm = ref({ name: "", description: "", greeting: "", persona: "", enabled: true });
const editorTitle = computed(() => editingAgent.value ? "编辑 AI 助手" : "新建 AI 助手");

function openCreateAgent() {
  editingAgent.value = null;
  agentForm.value = { name: "", description: "", greeting: "", persona: "", enabled: true };
  editorOpen.value = true;
}
function openEditAgent(a) {
  editingAgent.value = a;
  agentForm.value = { name: a.name || "", description: a.description || "", greeting: a.greeting || "", persona: a.persona || "", enabled: !!a.enabled };
  editorOpen.value = true;
}
async function submitAgent() {
  const f = agentForm.value;
  const name = String(f.name || "").trim();
  const persona = String(f.persona || "").trim();
  if (!name) { toast("请填写 AI 助手名称", "error"); return; }
  if (name.length > 40) { toast("助手名称最多 40 个字符", "error"); return; }
  if (!persona) { toast("请填写人格提示词（Persona）", "error"); return; }
  savingAgent.value = true;
  const payload = { name, description: String(f.description || "").trim(), greeting: String(f.greeting || "").trim(), persona, enabled: !!f.enabled };
  try {
    if (editingAgent.value) await updateAiAgent(editingAgent.value.id, payload);
    else await createAiAgent(payload);
    editorOpen.value = false; editingAgent.value = null;
  } catch {} finally { savingAgent.value = false; }
}
async function toggleAgent(a) {
  if (togglingAgentId.value) return;
  togglingAgentId.value = a.id;
  try {
    if (a.enabled) await disableAiAgent(a.id);
    else await updateAiAgent(a.id, { enabled: true });
  } catch {} finally { togglingAgentId.value = null; }
}
/* ---------- Employee computer agents ---------- */
const employeeOpen = ref(false);
const employeeHost = ref(null);
const savingEmployee = ref(false);
const unbindingHostId = ref(null);
const emptyEmployee = { name: "", description: "", greeting: "", persona: "", skills: "", enabled: true };
const employeeForm = ref({ ...emptyEmployee });
function openEmployee(h) {
  employeeHost.value = h;
  const agent = h.employeeAgentId ? ai.value.agents.find((a) => a.id === h.employeeAgentId) : null;
  employeeForm.value = agent ? { name: agent.name || "", description: agent.description || "", greeting: agent.greeting || "", persona: agent.persona || "", skills: agent.skills || "", enabled: !!agent.enabled } : { ...emptyEmployee };
  employeeOpen.value = true;
}
async function submitEmployee() {
  const f = employeeForm.value;
  if (!String(f.name || "").trim()) { toast("请填写员工 Agent 名称", "error"); return; }
  if (!String(f.persona || "").trim()) { toast("请填写员工 Agent 的人格提示词", "error"); return; }
  savingEmployee.value = true;
  try {
    await saveEmployeeHost(employeeHost.value.id, { name: String(f.name).trim(), description: String(f.description || "").trim(), greeting: String(f.greeting || "").trim(), persona: String(f.persona).trim(), skills: String(f.skills || "").trim(), enabled: !!f.enabled });
    employeeOpen.value = false;
  } catch {} finally { savingEmployee.value = false; }
}
async function unbindEmployee(h) {
  if (!window.confirm("确定解除「" + (h.employeeName || h.name) + "」与这台电脑的绑定吗？员工 Agent 会被停用。")) return;
  unbindingHostId.value = h.id;
  try { await removeEmployeeBinding(h.id); } catch {} finally { unbindingHostId.value = null; }
}
/* ---------- Global persona, fixed replies and company-model access ---------- */
const blockableUsers = computed(() => (state.users || []).filter((u) => !u.isAgent));
function addKeywordRule() {
  if (behaviorForm.value.keywordRules.length >= 200) { toast("关键词规则最多 200 条", "error"); return; }
  behaviorForm.value.keywordRules.push({ keyword: "", reply: "", enabled: true });
  behaviorDirty.value = true;
}
function removeKeywordRule(index) { behaviorForm.value.keywordRules.splice(index, 1); behaviorDirty.value = true; }
function isBlocked(userId) { return behaviorForm.value.companyBlockedUsers.includes(userId); }
function toggleBlockedUser(userId) {
  const arr = behaviorForm.value.companyBlockedUsers;
  const i = arr.indexOf(userId);
  if (i >= 0) arr.splice(i, 1); else arr.push(userId);
  behaviorDirty.value = true;
}
async function submitBehavior() {
  const f = behaviorForm.value;
  const cleaned = [];
  for (const r of f.keywordRules || []) {
    const keyword = String(r.keyword || "").trim();
    const reply = String(r.reply || "").trim();
    if (!keyword && !reply) continue;
    if (!keyword) { toast("关键词规则缺少关键词", "error"); return; }
    if (!reply) { toast("关键词「" + keyword.slice(0, 20) + "」缺少固定回复内容", "error"); return; }
    if (keyword.startsWith("*") && !keyword.slice(1).trim()) { toast("以 * 开头的关键词必须在 * 后填写要包含的文字", "error"); return; }
    cleaned.push({ keyword, reply, enabled: r.enabled !== false });
  }
  savingBehavior.value = true;
  try {
    await saveAdminAiSettings({ globalPersona: String(f.globalPersona || "").trim(), identityReply: String(f.identityReply || "").trim(), keywordRules: cleaned, companyBlockedUsers: [...f.companyBlockedUsers] });
    behaviorDirty.value = false; behaviorLoaded.value = false;
  } catch {} finally { savingBehavior.value = false; }
}
/* ---------- Third-party providers, model discovery and failover routes ---------- */
const providerProtocols = [
  { id: "openai", label: "OpenAI Chat Completions" },
  { id: "anthropic", label: "Anthropic Messages" },
  { id: "gemini", label: "Google Gemini" },
];
function protocolLabel(id) { return providerProtocols.find((p) => p.id === id)?.label || id; }
function emptyProviderForm() { return { providerId: "", displayName: "", protocol: "openai", baseUrl: "", apiKey: "" }; }
const providerModalOpen = ref(false);
const editingProvider = ref(null);
const providerForm = ref(emptyProviderForm());
const discoveredModels = ref([]);
const selectedModelIds = ref([]);
const providerVerified = ref(false);
const discovering = ref(false);
const savingProvider = ref(false);
const providerBusyId = ref(null);
const modelBusyId = ref(null);
const reordering = ref(false);
const providerTitle = computed(() => editingProvider.value ? "编辑供应商" : "添加第三方供应商");
const canDiscoverProvider = computed(() => !!String(providerForm.value.baseUrl || "").trim() && (!!editingProvider.value || !!String(providerForm.value.apiKey || "").trim()));
watch(() => [providerForm.value.protocol, providerForm.value.baseUrl, providerForm.value.apiKey], () => {
  if (!providerModalOpen.value) return;
  providerVerified.value = false; discoveredModels.value = []; selectedModelIds.value = [];
});
function openCreateProvider() {
  editingProvider.value = null; providerForm.value = emptyProviderForm();
  discoveredModels.value = []; selectedModelIds.value = []; providerVerified.value = false;
  providerModalOpen.value = true;
}
function openEditProvider(p) {
  editingProvider.value = p;
  providerForm.value = { providerId: p.providerId, displayName: p.displayName || p.providerId, protocol: p.protocol, baseUrl: p.baseUrl, apiKey: "" };
  discoveredModels.value = []; selectedModelIds.value = []; providerVerified.value = false;
  providerModalOpen.value = true;
}
async function discoverModelsForForm() {
  if (discovering.value || !canDiscoverProvider.value) return;
  discovering.value = true;
  try {
    const payload = { protocol: providerForm.value.protocol, baseUrl: providerForm.value.baseUrl.trim(), apiKey: providerForm.value.apiKey.trim() || undefined };
    if (editingProvider.value) payload.id = editingProvider.value.id; else payload.providerId = providerForm.value.providerId.trim();
    const res = await discoverAdminAiProviderModels(payload);
    discoveredModels.value = Array.isArray(res.models) ? res.models : [];
    selectedModelIds.value = editingProvider.value ? [] : discoveredModels.value.map((m) => m.id);
    providerVerified.value = true;
    toast("验证成功，获取到 " + discoveredModels.value.length + " 个可用模型", "success");
  } catch {} finally { discovering.value = false; }
}
function selectAllDiscoveredModels() { selectedModelIds.value = discoveredModels.value.map((m) => m.id); }
async function saveProvider() {
  const f = providerForm.value;
  if (!editingProvider.value && !/^[a-z][a-z0-9._-]{1,63}$/.test(String(f.providerId || "").trim().toLowerCase())) { toast("Provider ID 需以小写字母开头，仅含小写字母、数字、点、下划线或连字符（2–64 位）", "error"); return; }
  if (!String(f.displayName || "").trim()) { toast("请填写显示名称", "error"); return; }
  if (!String(f.baseUrl || "").trim()) { toast("请填写 API 地址", "error"); return; }
  if (!editingProvider.value && !providerVerified.value) { toast("请先验证并获取可用模型", "error"); return; }
  if (!editingProvider.value && !String(f.apiKey || "").trim()) { toast("请填写 API 密钥", "error"); return; }
  savingProvider.value = true;
  try {
    if (editingProvider.value) {
      const payload = { displayName: f.displayName.trim(), protocol: f.protocol, baseUrl: f.baseUrl.trim() };
      if (String(f.apiKey || "").trim()) payload.apiKey = f.apiKey.trim();
      await updateAdminAiProvider(editingProvider.value.id, payload);
    } else {
      await createAdminAiProvider({ providerId: f.providerId.trim().toLowerCase(), displayName: f.displayName.trim() || f.providerId.trim(), protocol: f.protocol, baseUrl: f.baseUrl.trim(), apiKey: f.apiKey.trim(), models: selectedModelIds.value.map((id) => ({ modelId: id })) });
    }
    providerModalOpen.value = false; editingProvider.value = null;
  } catch {} finally { savingProvider.value = false; }
}
async function toggleProvider(p) {
  if (providerBusyId.value) return;
  providerBusyId.value = p.id;
  try { await updateAdminAiProvider(p.id, { enabled: !p.enabled }); } catch {} finally { providerBusyId.value = null; }
}
async function removeProvider(p) {
  if (providerBusyId.value) return;
  if (!window.confirm("确定删除供应商「" + p.displayName + "」吗？其下 " + p.models.length + " 个模型及调用顺序都会一并移除。")) return;
  providerBusyId.value = p.id;
  try { await deleteAdminAiProvider(p.id); } catch {} finally { providerBusyId.value = null; }
}
const flatModels = computed(() => (ai.value.providers || []).flatMap((p) => (p.models || []).map((m) => ({ ...m, providerName: p.displayName || p.providerId, providerEnabled: !!p.enabled }))).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.id - b.id));
async function toggleModel(m) {
  if (modelBusyId.value) return;
  modelBusyId.value = m.id;
  try { await updateAdminAiModel(m.id, { enabled: !m.enabled }); } catch {} finally { modelBusyId.value = null; }
}
async function removeModel(m) {
  if (modelBusyId.value) return;
  if (!window.confirm("确定从公司模型中删除「" + m.displayName + "」吗？")) return;
  modelBusyId.value = m.id;
  try { await deleteAdminAiModel(m.id); } catch {} finally { modelBusyId.value = null; }
}
async function moveModel(index, direction) {
  if (reordering.value) return;
  const target = index + direction;
  const list = [...flatModels.value];
  if (target < 0 || target >= list.length) return;
  [list[index], list[target]] = [list[target], list[index]];
  reordering.value = true;
  try { await reorderAdminAiModels(list.map((m) => m.id)); } catch {} finally { reordering.value = false; }
}
/* ---------- Add models to an existing provider ---------- */
const modelModalOpen = ref(false);
const modelProvider = ref(null);
const fetchedModels = ref([]);
const selectedNewModelIds = ref([]);
const fetchingModels = ref(false);
const addingModels = ref(false);
const existingModelIds = computed(() => new Set((modelProvider.value?.models || []).map((m) => m.modelId)));
const newModelOptions = computed(() => fetchedModels.value.filter((m) => !existingModelIds.value.has(m.id)));
function openModelPicker(p) { modelProvider.value = p; fetchedModels.value = []; selectedNewModelIds.value = []; modelModalOpen.value = true; }
async function fetchProviderModels() {
  if (!modelProvider.value || fetchingModels.value) return;
  fetchingModels.value = true;
  try {
    const res = await discoverAdminAiProviderModels({ id: modelProvider.value.id });
    fetchedModels.value = Array.isArray(res.models) ? res.models : [];
    selectedNewModelIds.value = newModelOptions.value.map((m) => m.id);
    toast("获取到 " + fetchedModels.value.length + " 个模型，可新增 " + newModelOptions.value.length + " 个", "success");
  } catch {} finally { fetchingModels.value = false; }
}
async function submitNewModels() {
  if (!modelProvider.value || addingModels.value) return;
  if (!selectedNewModelIds.value.length) { toast("请至少选择一个要添加的模型", "error"); return; }
  addingModels.value = true;
  try {
    await addAdminAiProviderModels(modelProvider.value.id, { models: selectedNewModelIds.value.map((id) => ({ modelId: id })) });
    modelModalOpen.value = false; modelProvider.value = null;
  } catch {} finally { addingModels.value = false; }
}
</script>

<template>
  <section class="admin-section ai-admin-section">
    <div class="admin-card-head">
      <div><h2>AI 助手与人格</h2><p>为不同工作创建不同人格的 AI 助手。成员可以在「AI 助手」页直接与它们私聊，聊天记录保存在服务器上，可跨设备继续。</p></div>
      <div class="ai-admin-head-actions">
        <button class="btn btn-ghost btn-sm" type="button" :disabled="reloading" @click="reload()"><Loader2 v-if="reloading" :size="14" class="spin" /><RefreshCw v-else :size="14" /> 刷新</button>
        <button class="btn btn-primary btn-sm" type="button" @click="openCreateAgent"><Plus :size="15" /> 新建 AI 助手</button>
      </div>
    </div>

    <div v-if="ai.loading && !loaded" class="panel-empty"><Loader2 :size="24" class="spin" /><p>正在加载 AI 管理设置…</p></div>
    <template v-else>
      <section class="panel ai-admin-card ai-unified-models">
        <div class="ai-admin-list-head ai-unified-head">
          <div>
            <h3><Globe :size="18" /> 公司统一模型与供应商 <span>{{ ai.providers?.length || 0 }}</span></h3>
            <p>添加第三方中转站或自建模型 API（OpenAI Chat Completions、Anthropic Messages、Google Gemini）。服务端会先验证地址与密钥并获取可用模型；启用后，所有客户端只看到统一的「公司统一模型」，不能选择具体上游。</p>
          </div>
          <div class="ai-admin-head-actions"><button class="btn btn-primary btn-sm" type="button" @click="openCreateProvider"><Plus :size="15" /> 添加供应商</button></div>
        </div>
        <div class="ai-company-model-state" :class="{ active: ai.companyModel?.active }">
          <Layers :size="21" />
          <div>
            <strong>{{ ai.companyModel?.active ? "公司统一模型已启用" : "尚未启用公司统一模型" }}</strong>
            <span v-if="ai.companyModel?.active">已配置 {{ ai.companyModel.modelCount }} 个模型路由（{{ ai.companyModel.providerCount }} 个供应商）。客户端仅显示「公司统一模型」；某个上游出错时立即按下方顺序切换下一个并继续携带上下文，错误只记录在服务端，成员不会看到上游报错。</span>
            <span v-else>添加供应商并启用至少一个模型后，所有普通 AI 助手会统一由服务端调用公司模型，并隐藏上游供应商、模型名称与报错；在此之前仍使用下方的传统 DSH / 公司 Key 配置。</span>
          </div>
        </div>
        <div v-if="!ai.providers || ai.providers.length === 0" class="ai-provider-empty">
          <Globe :size="26" /><p>还没有第三方供应商。点击右上角「添加供应商」，填写协议、API 地址与密钥，验证成功后即可选择模型。</p>
        </div>
        <div v-else class="ai-provider-list">
          <article v-for="p in ai.providers" :key="p.id" class="ai-provider-row" :class="{ disabled: !p.enabled }">
            <div class="ai-provider-main">
              <div class="ai-provider-title">
                <strong>{{ p.displayName }}</strong>
                <span class="ai-state-chip" :class="p.enabled ? 'online' : 'muted'">{{ p.enabled ? "已启用" : "已停用" }}</span>
                <code>{{ p.providerId }}</code>
              </div>
              <p>{{ p.protocolLabel || protocolLabel(p.protocol) }} · {{ p.baseUrl }}</p>
              <p>密钥：{{ p.hasKey ? "已加密保存 " + (p.keyHint || "") : "未保存" }} · 已添加 {{ p.models?.length || 0 }} 个模型（{{ (p.models || []).filter((m) => m.enabled).length }} 个启用）</p>
            </div>
            <div class="ai-provider-actions">
              <button class="btn btn-ghost btn-sm" type="button" @click="openEditProvider(p)"><Pencil :size="14" /> 编辑</button>
              <button class="btn btn-ghost btn-sm" type="button" :disabled="providerBusyId === p.id" @click="toggleProvider(p)"><Loader2 v-if="providerBusyId === p.id" :size="14" class="spin" /><Power v-else :size="14" /> {{ p.enabled ? "停用" : "启用" }}</button>
              <button class="btn btn-ghost btn-sm" type="button" @click="openModelPicker(p)"><Plus :size="14" /> 管理模型</button>
              <button class="btn btn-ghost btn-sm danger" type="button" :disabled="providerBusyId === p.id" @click="removeProvider(p)"><Trash2 :size="14" /> 删除</button>
            </div>
          </article>
        </div>

        <div v-if="flatModels.length" class="ai-model-order">
          <h4><ListOrdered :size="16" /> 模型调用顺序 <span>同一次回答按此顺序尝试，失败后自动切换到下一个并携带完整上下文</span></h4>
          <div class="ai-model-order-list">
            <div v-for="(m, index) in flatModels" :key="m.id" class="ai-model-order-row" :class="{ disabled: !m.enabled || !m.providerEnabled }">
              <span class="ai-route-index">{{ index + 1 }}</span>
              <div class="ai-route-main"><strong>{{ m.displayName }}</strong><span>{{ m.modelId }} · {{ m.providerName }}{{ !m.providerEnabled ? "（供应商已停用）" : "" }}</span></div>
              <span class="ai-state-chip" :class="m.enabled ? 'online' : 'muted'">{{ m.enabled ? "参与切换" : "已跳过" }}</span>
              <button class="icon-btn" type="button" title="上移" aria-label="上移" :disabled="index === 0 || reordering" @click="moveModel(index, -1)"><ArrowUp :size="15" /></button>
              <button class="icon-btn" type="button" title="下移" aria-label="下移" :disabled="index === flatModels.length - 1 || reordering" @click="moveModel(index, 1)"><ArrowDown :size="15" /></button>
              <button class="btn btn-ghost btn-sm" type="button" :disabled="modelBusyId === m.id" @click="toggleModel(m)"><Loader2 v-if="modelBusyId === m.id" :size="14" class="spin" /><Power v-else :size="14" /> {{ m.enabled ? "跳过" : "启用" }}</button>
              <button class="btn btn-ghost btn-sm danger" type="button" :disabled="modelBusyId === m.id" @click="removeModel(m)"><Trash2 :size="14" /> 删除</button>
            </div>
          </div>
        </div>

        <details class="ai-upstream-logs">
          <summary><ShieldAlert :size="15" /> 上游错误日志 <span>{{ ai.upstreamLogs?.length || 0 }}</span></summary>
          <p v-if="!ai.upstreamLogs || ai.upstreamLogs.length === 0" class="field-hint">暂无上游模型错误记录。发生超时、鉴权失败、HTTP 4xx/5xx 等错误时会记录在这里和服务端日志中；客户端只会看到统一的友好提示。</p>
          <div v-else class="ai-upstream-log-list">
            <div v-for="log in ai.upstreamLogs" :key="log.id" class="ai-upstream-log-row">
              <div class="ai-upstream-log-head"><strong>{{ log.providerKey }} / {{ log.modelId }}</strong><span>{{ log.protocol }}{{ log.status ? " · HTTP " + log.status : "" }} · {{ fmtListTime(log.createdAt) }}</span></div>
              <p>{{ log.message }}</p>
            </div>
          </div>
        </details>
      </section>

      <div class="ai-admin-top">
        <form class="panel ai-admin-card" @submit.prevent="submitSettings">
          <h3 class="ai-admin-card-title"><Cpu :size="17" /> AI 引擎与运行</h3>
          <label class="setting-toggle"><div><strong>启用 AI 助手功能</strong><p>关闭后所有成员都无法与 AI 助手对话；已有的聊天记录不会丢失。</p></div><span class="switch-wrap"><input v-model="settingsForm.enabled" type="checkbox" /><span class="switch-track"></span></span></label>
          <label class="setting-toggle"><div><strong>允许成员使用个人 API Key</strong><p>开启后成员可在「AI 助手」页保存自己的 DeepSeek API Key，并选择优先使用公司 Key 还是自己的 Key。</p></div><span class="switch-wrap"><input v-model="settingsForm.allowPersonalKeys" type="checkbox" /><span class="switch-track"></span></span></label>
          <div class="form-row ai-admin-form-row">
            <div><label class="field-label" for="ai-model">模型</label><input id="ai-model" v-model="settingsForm.model" class="input" maxlength="80" placeholder="deepseek-flash" /></div>
            <div><label class="field-label" for="ai-provider">Provider</label><input id="ai-provider" v-model="settingsForm.provider" class="input" maxlength="80" placeholder="deepseek-official" /></div>
          </div>
          <label class="field-label" for="ai-base-url">API Base URL（可选）</label>
          <input id="ai-base-url" v-model="settingsForm.baseUrl" class="input" maxlength="300" placeholder="留空使用 DeepSeek 官方地址；可填写兼容网关 URL" />
          <label class="field-label" for="ai-reasoning-effort">深度思考强度</label>
          <select id="ai-reasoning-effort" v-model="settingsForm.reasoningEffort" class="select">
            <option value="off">off · 关闭深度思考</option>
            <option value="low">low · 较轻量</option>
            <option value="high">high · 推荐</option>
            <option value="max">max · 最深入</option>
          </select>
          <p class="field-hint">传给 DSH 的 reasoningEffort。图片理解、联网搜索与网页读取由运行时自动提供。API Key 通过环境变量注入 DSH 子进程，不写入命令行或日志。</p>

          <div class="ai-admin-divider"><span>内置 DSH 运行时与高级覆盖</span></div>
          <label class="field-label" for="ai-dsh-command">自定义 DSH 启动命令（可选）</label>
          <input id="ai-dsh-command" v-model="settingsForm.dshCommand" class="input" maxlength="500" placeholder="留空 = 使用安装包内置的 DSH（推荐）" />
          <p class="field-hint"><strong>留空即可：</strong>服务器和服务客户端已自带 Node.js 与 DeepSeek Harness，首次运行会自动解压到缓存目录，无需另外安装 DSH。只有需要自定义运行时，才填写 Node.js 可执行文件的绝对路径，并在下方填写 bin.js 入口。</p>
          <label class="field-label" for="ai-dsh-entry">DSH 入口脚本（可选）</label>
          <input id="ai-dsh-entry" v-model="settingsForm.dshEntry" class="input" maxlength="500" placeholder="node_modules\@deepseek-ai\dsh\lib\bin.js 的绝对路径" />
          <label class="field-label" for="ai-dsh-profile">DSH Profile</label>
          <input id="ai-dsh-profile" v-model="settingsForm.dshProfile" class="input" maxlength="80" placeholder="sdk-minimal" />
          <p class="field-hint">默认使用随服务端/客户端分发的内置 DSH；管理员可在「DSH 升级」页检查更新、安装并回滚服务端运行时。也可以在 Electron 客户端的「AI 助手」页登记「AI 工作主机」，把运行任务放到成员自己的电脑上。</p>
          <div class="settings-save-bar"><span><Info :size="15" /> 保存后立即生效，并在客户端下次下发任务时使用新配置。</span><button class="btn btn-primary" type="submit" :disabled="savingSettings"><Loader2 v-if="savingSettings" :size="15" class="spin" /><Save v-else :size="15" /> 保存 AI 设置</button></div>
        </form>

        <div class="ai-admin-side">
          <section class="panel ai-admin-card ai-company-key-card">
            <h3 class="ai-admin-card-title"><KeyRound :size="17" /> 公司 API Key</h3>
            <p class="field-hint">由公司统一配置的 DeepSeek API Key。保存后加密存入服务器，所有成员默认可以调用它，无需各自配置。</p>
            <div class="ai-company-key-state" :class="{ set: ai.companyKey?.set }">
              <ShieldCheck :size="22" />
              <div>
                <strong>{{ ai.companyKey?.set ? "公司 Key 已配置" : "公司 Key 尚未配置" }}</strong>
                <span v-if="ai.companyKey?.set">{{ ai.companyKey.hint }}<template v-if="ai.companyKey.updatedAt"> · {{ fmtListTime(ai.companyKey.updatedAt) }} 更新</template></span>
                <span v-else>成员需要配置个人 Key，或由你在这里配置公司 Key。</span>
              </div>
            </div>
            <form class="ai-company-key-form" @submit.prevent="submitCompanyKey">
              <label class="field-label" for="ai-company-key">新的公司 API Key</label>
              <input id="ai-company-key" v-model="companyKeyInput" class="input" type="password" autocomplete="new-password" maxlength="512" placeholder="sk-…（不会回显已保存的密钥）" aria-label="公司 API Key" />
              <button class="btn btn-primary" type="submit" :disabled="savingCompanyKey || !companyKeyInput.trim()"><Loader2 v-if="savingCompanyKey" :size="15" class="spin" /><Save v-else :size="15" /> 保存公司 Key</button>
            </form>
            <button v-if="ai.companyKey?.set" class="btn btn-ghost btn-sm danger" type="button" :disabled="clearingCompanyKey" @click="clearCompanyKey"><Loader2 v-if="clearingCompanyKey" :size="14" class="spin" /><Trash2 v-else :size="14" /> 清除公司 Key</button>
            <p class="field-hint"><ShieldCheck :size="13" /> 使用 AES-256-GCM 加密保存；主密钥位于数据目录的 ai-master.key，请与数据库一起备份。</p>
          </section>
          <details class="panel ai-admin-card ai-setup-help">
            <summary><Info :size="15" /> DSH 运行时部署说明</summary>
            <div>
              <p><strong>开箱即用：</strong>完整安装包已内置 Node.js 与 <code>@deepseek-ai/dsh</code> 运行库。本页的「自定义 DSH 启动命令」保持留空即可，无需用户在命令行安装 Node 或 DSH。首次调用会在数据目录的 <code>ai/runtime</code> 或客户端缓存中解压约 150 MB 的归档。</p>
              <p><strong>员工设备主机：</strong>成员在 LANLink 客户端打开「AI 助手」，点击「登记此设备为 AI 工作主机」，选择「此电脑」后即可把任务交给已登录的设备执行。设备主机默认也使用客户端内置 DSH。</p>
              <p><strong>可用能力：</strong>文字与图片理解（PNG / JPEG / WebP / GIF，单张不超过 12 MB，每次最多 4 张）、联网搜索（web_search）、网页读取（web_fetch），以及 off / low / high / max 四档深度思考。</p>
              <p><strong>安全边界：</strong>LANLink 在隔离的 DSH_HOME 与工作区启动 DSH，不把 API Key 写入命令行；为避免任意聊天成员借提示词在服务器或他人电脑上执行命令，当前已禁用 DSH 的 shell、终端与文件读写工具，仅开放人格对话、联网搜索与网页读取能力。</p>
            </div>
          </details>
        </div>
      </div>

      <form class="panel ai-admin-card ai-behavior-card" @submit.prevent="submitBehavior" @input="behaviorDirty = true">
        <div class="ai-admin-list-head">
          <div>
            <h3><MessageSquare :size="18" /> 总人格与固定回复</h3>
            <p>总人格会注入所有 AI 助手的系统提示词；身份回复与关键词规则会在调用任何上游模型之前匹配，命中后直接返回固定内容，不影响上下文无关的正常回答。</p>
          </div>
        </div>
        <div class="ai-behavior-grid">
          <div>
            <label class="field-label" for="ai-global-persona">总人格（注入所有助手）</label>
            <textarea id="ai-global-persona" v-model="behaviorForm.globalPersona" class="input textarea" rows="5" maxlength="8000" placeholder="例如：你代表云途视界飞讯，回答简洁、专业、友善；涉及公司内部信息时以公司设定为准。"></textarea>
          </div>
          <div>
            <label class="field-label" for="ai-identity-reply">身份问题统一回复</label>
            <textarea id="ai-identity-reply" v-model="behaviorForm.identityReply" class="input textarea" rows="5" maxlength="4000" placeholder="例如：我是云途视界飞讯的公司 AI 助手，很高兴为你服务。"></textarea>
            <p class="field-hint">当成员询问“你是谁 / 你叫什么 / 介绍一下你自己”等类似问题时，直接回复这里设定的内容。留空则交由模型正常回答。</p>
          </div>
        </div>
        <div class="ai-keyword-head">
          <div><h4>关键词固定回复</h4><p class="field-hint">普通关键词仅在整条消息与关键词一致时触发；以 <code>*</code> 开头表示“包含”：例如 <code>*发票</code> 会在消息包含“发票”时触发并回复固定内容。多条规则按列表顺序匹配，仅检查当前这条提问本身。</p></div>
          <button class="btn btn-ghost btn-sm" type="button" @click="addKeywordRule"><Plus :size="14" /> 添加规则</button>
        </div>
        <div v-if="behaviorForm.keywordRules.length" class="ai-keyword-list">
          <div v-for="(rule, index) in behaviorForm.keywordRules" :key="index" class="ai-keyword-row">
            <div class="ai-keyword-fields">
              <input v-model="rule.keyword" class="input" maxlength="200" placeholder="关键词，如：*发票 或 公司地址" :aria-label="'关键词 ' + (index + 1)" />
              <textarea v-model="rule.reply" class="input textarea" rows="2" maxlength="4000" placeholder="匹配到关键词后固定回复的内容" :aria-label="'固定回复 ' + (index + 1)"></textarea>
            </div>
            <label class="ai-keyword-enabled"><input v-model="rule.enabled" type="checkbox" @change="behaviorDirty = true" /> 启用</label>
            <button class="icon-btn danger" type="button" title="删除规则" aria-label="删除规则" @click="removeKeywordRule(index)"><Trash2 :size="15" /></button>
          </div>
        </div>
        <div v-else class="ai-keyword-empty"><MessageSquare :size="16" /> 暂无关键词规则。点击「添加规则」设置固定回复。</div>

        <div class="ai-blocked-block">
          <h4><ShieldAlert :size="15" /> 禁止访问公司 API 模型的成员</h4>
          <p class="field-hint">勾选的成员无法使用公司统一模型（公司模型启用时也无法回退到个人 Key 调用普通助手）；管理员可在下方随时解除。修改保存后立即生效。</p>
          <div v-if="blockableUsers.length" class="ai-blocked-grid">
            <label v-for="u in blockableUsers" :key="u.id" class="ai-blocked-user" :class="{ checked: isBlocked(u.id) }">
              <input type="checkbox" :checked="isBlocked(u.id)" @change="toggleBlockedUser(u.id)" />
              <UserAvatar :user="u" :size="28" />
              <span><strong>{{ u.nickname || u.username }}</strong><small>@{{ u.username }}{{ u.role === "admin" ? " · 管理员" : "" }}</small></span>
            </label>
          </div>
          <p v-else class="field-hint">暂未加载到成员列表，请刷新后重试。</p>
        </div>
        <div class="settings-save-bar">
          <span><Info :size="15" /> 总人格、身份回复、关键词规则和访问限制保存后立即生效。</span>
          <button class="btn btn-primary" type="submit" :disabled="savingBehavior"><Loader2 v-if="savingBehavior" :size="15" class="spin" /><Save v-else :size="15" /> 保存总人格与规则</button>
        </div>
      </form>

      <section class="panel ai-admin-agents">
        <div class="ai-admin-list-head">
          <div><h3><Bot :size="18" /> 已配置的 AI 助手 <span>{{ ai.agents.length }}</span></h3><p>「人格提示词」决定这位助手是谁、如何思考与回答；成员在聊天里看到的是它的名字、职责和开场白。</p></div>
        </div>
        <div v-if="ai.agents.length === 0" class="panel-empty ai-admin-agents-empty"><Sparkles :size="30" /><p>还没有 AI 助手。点击右上角「新建 AI 助手」，为它设定名称、职责和人格提示词。</p><button class="btn btn-primary btn-sm" type="button" @click="openCreateAgent"><Plus :size="15" /> 新建 AI 助手</button></div>
        <div v-else class="ai-admin-agent-list">
          <article v-for="a in ai.agents" :key="a.id" class="ai-admin-agent-row" :class="{ disabled: !a.enabled }">
            <UserAvatar :user="a" :size="48" />
            <div class="ai-admin-agent-main">
              <div class="ai-admin-agent-title"><h3>{{ a.name }}</h3><span class="ai-state-chip" :class="a.enabled ? 'online' : 'muted'">{{ a.enabled ? "已启用" : "已停用" }}</span><span class="ai-admin-agent-handle">@{{ a.username }}</span></div>
              <p class="ai-admin-agent-desc">{{ a.description || "尚未填写职责描述" }}</p>
              <p v-if="a.greeting" class="ai-admin-greeting"><span>开场白</span>{{ a.greeting }}</p>
              <details class="ai-persona-details"><summary>人格提示词</summary><pre class="ai-persona-pre">{{ a.persona }}</pre></details>
            </div>
            <div class="ai-admin-agent-actions">
              <button class="btn btn-ghost btn-sm" type="button" @click="openEditAgent(a)"><Pencil :size="14" /> 编辑人格</button>
              <button class="btn btn-ghost btn-sm" :class="{ danger: a.enabled }" type="button" :disabled="togglingAgentId === a.id" @click="toggleAgent(a)"><Loader2 v-if="togglingAgentId === a.id" :size="14" class="spin" /><Power v-else :size="14" /> {{ a.enabled ? "停用" : "启用" }}</button>
            </div>
          </article>
        </div>
      </section>

      <section class="panel ai-admin-employees">
        <div class="ai-admin-list-head">
          <div><h3><Laptop :size="18" /> 电脑员工 Agent <span>{{ ai.hosts.length }}</span></h3><p>桌面客户端登录后会自动把本机登记为 AI 工作主机。管理员可把任意一台已登记电脑标注为员工 Agent，设置姓名、岗位人格和技能；之后只有这台电脑在线时，该员工才会执行组织指令。</p></div>
        </div>
        <div v-if="ai.hosts.length === 0" class="panel-empty ai-admin-agents-empty"><Laptop :size="30" /><p>还没有已登记的电脑。请让成员使用 LANLink 桌面客户端登录，客户端会自动登记本机；也可以在「AI 助手」页手动登记。</p></div>
        <div v-else class="employee-host-list">
          <article v-for="h in ai.hosts" :key="h.id" class="employee-host-row" :class="{ bound: !!h.employeeAgentId }">
            <span class="employee-host-icon"><Laptop :size="20" /></span>
            <div class="employee-host-main">
              <h3>{{ h.employeeName || h.name }}<span v-if="h.employeeAgentId" class="employee-chip"><UserCheck :size="12" /> 员工 Agent</span><span class="employee-online" :class="{ online: h.online }">{{ h.online ? "在线" : "离线" }}</span></h3>
              <p>电脑：{{ h.name }} · 归属 {{ h.ownerName || h.ownerUsername }}（@{{ h.ownerUsername }}）· {{ h.platform || "未知平台" }} {{ h.version ? "v" + h.version : "" }}</p>
              <p class="employee-host-meta">{{ h.online ? "主机已连接，可以接收组织指令" : (h.lastSeenAt ? "最后在线：" + fmtListTime(h.lastSeenAt) : "尚未连接") }}</p>
            </div>
            <div class="employee-host-actions">
              <button class="btn btn-primary btn-sm" type="button" @click="openEmployee(h)"><UserCheck :size="14" /> {{ h.employeeAgentId ? "编辑人格与技能" : "设为员工 Agent" }}</button>
              <button v-if="h.employeeAgentId" class="btn btn-ghost btn-sm danger" type="button" :disabled="unbindingHostId === h.id" @click="unbindEmployee(h)"><Loader2 v-if="unbindingHostId === h.id" :size="14" class="spin" /><Trash2 v-else :size="14" /> 解除绑定</button>
            </div>
          </article>
        </div>
      </section>
    </template>

    <div v-if="editorOpen" class="modal-layer" @click.self="editorOpen = false">
      <div class="modal-card ai-agent-editor">
        <header class="modal-head">
          <div><h2>{{ editorTitle }}</h2><p>{{ editingAgent ? "修改后只影响之后的新回复，已有聊天记录保持不变。" : "创建后可立即在「AI 助手」页找到它并开始对话。" }}</p></div>
          <button class="icon-btn" type="button" title="关闭" aria-label="关闭" @click="editorOpen = false"><X :size="18" /></button>
        </header>
        <form class="modal-body" @submit.prevent="submitAgent">
          <label class="field-label" for="ai-agent-name">助手名称</label>
          <input id="ai-agent-name" v-model="agentForm.name" class="input" maxlength="40" placeholder="例如：法务顾问小邻" />
          <label class="field-label" for="ai-agent-description">职责描述</label>
          <input id="ai-agent-description" v-model="agentForm.description" class="input" maxlength="1000" placeholder="例如：起草与审阅合同，提示法律风险" />
          <label class="field-label" for="ai-agent-persona">人格提示词（Persona）</label>
          <textarea id="ai-agent-persona" v-model="agentForm.persona" class="input textarea" rows="8" maxlength="8000" placeholder="描述这位助手是谁、擅长什么、按什么风格和原则回答。例如：你是一位严谨的公司法务顾问，回答时先给结论，再列出风险与建议，不确定时明确说明。"></textarea>
          <p class="field-hint">人格提示词会作为 DSH 的系统提示词。最多 8000 个字符。</p>
          <label class="field-label" for="ai-agent-greeting">开场白</label>
          <input id="ai-agent-greeting" v-model="agentForm.greeting" class="input" maxlength="1000" placeholder="在新对话的助手卡片上向成员打招呼（可选）" />
          <label class="setting-toggle"><div><strong>启用这位 AI 助手</strong><p>停用后仍保留历史记录，成员无法再选择它开始新的对话。</p></div><span class="switch-wrap"><input v-model="agentForm.enabled" type="checkbox" /><span class="switch-track"></span></span></label>
          <div class="modal-actions"><button class="btn btn-ghost" type="button" @click="editorOpen = false">取消</button><button class="btn btn-primary" type="submit" :disabled="savingAgent"><Loader2 v-if="savingAgent" :size="15" class="spin" /><Save v-else :size="15" /> {{ editingAgent ? "保存修改" : "创建 AI 助手" }}</button></div>
        </form>
      </div>
    </div>

    <div v-if="employeeOpen" class="modal-layer" @click.self="employeeOpen = false">
      <div class="modal-card ai-agent-editor">
        <header class="modal-head">
          <div><h2>{{ employeeHost?.employeeAgentId ? "编辑电脑员工 Agent" : "设为电脑员工 Agent" }}</h2><p>绑定电脑：{{ employeeHost?.name }}。绑定后该员工只在这台电脑在线时执行指令，不会跑到其他电脑上。</p></div>
          <button class="icon-btn" type="button" title="关闭" aria-label="关闭" @click="employeeOpen = false"><X :size="18" /></button>
        </header>
        <form class="modal-body" @submit.prevent="submitEmployee">
          <label class="field-label" for="employee-name">员工 Agent 名称</label>
          <input id="employee-name" v-model="employeeForm.name" class="input" maxlength="40" placeholder="例如：销售助理·小陈" />
          <label class="field-label" for="employee-description">岗位职责</label>
          <input id="employee-description" v-model="employeeForm.description" class="input" maxlength="1000" placeholder="例如：整理客户线索、起草跟进邮件、维护销售日报" />
          <label class="field-label" for="employee-persona">人格提示词（Persona）</label>
          <textarea id="employee-persona" v-model="employeeForm.persona" class="input textarea" rows="6" maxlength="8000" placeholder="描述这位员工是谁、负责什么、用什么口吻与原则工作。例如：你是公司销售助理，汇报简洁，所有客户跟进都给出下一步行动与截止时间。"></textarea>
          <label class="field-label" for="employee-skills">岗位技能与工作规范</label>
          <textarea id="employee-skills" v-model="employeeForm.skills" class="input textarea" rows="5" maxlength="12000" placeholder="例如：写跟进邮件时先给摘要，再给正文；整理日报时使用 Markdown 表格；引用数字必须标注来源。&#10;服务端已安装的 DSH 插件技能会自动注入。"></textarea>
          <p class="field-hint">人格与技能会进入该员工每次任务的系统提示词；DSH 的 shell 与文件工具仍处于禁用状态。</p>
          <label class="field-label" for="employee-greeting">开场白</label>
          <input id="employee-greeting" v-model="employeeForm.greeting" class="input" maxlength="1000" placeholder="可选：员工在群聊或私聊里打招呼的话" />
          <label class="setting-toggle"><div><strong>启用这位员工 Agent</strong><p>停用后不会响应群聊中的 @指令，历史记录保留。</p></div><span class="switch-wrap"><input v-model="employeeForm.enabled" type="checkbox" /><span class="switch-track"></span></span></label>
          <div class="modal-actions"><button class="btn btn-ghost" type="button" @click="employeeOpen = false">取消</button><button class="btn btn-primary" type="submit" :disabled="savingEmployee"><Loader2 v-if="savingEmployee" :size="15" class="spin" /><Save v-else :size="15" /> {{ employeeHost?.employeeAgentId ? "保存员工设置" : "创建并绑定员工 Agent" }}</button></div>
        </form>
      </div>
    </div>

    <div v-if="providerModalOpen" class="modal-layer" @click.self="providerModalOpen = false">
      <div class="modal-card ai-provider-modal">
        <header class="modal-head">
          <div><h2>{{ providerTitle }}</h2><p>支持中转站、自部署服务或其他兼容接口。填写后先验证并获取可用模型，验证通过才会加密保存密钥。</p></div>
          <button class="icon-btn" type="button" title="关闭" aria-label="关闭" @click="providerModalOpen = false"><X :size="18" /></button>
        </header>
        <form class="modal-body" @submit.prevent="saveProvider">
          <div class="form-row">
            <div><label class="field-label" for="ai-provider-id">Provider ID</label><input id="ai-provider-id" v-model="providerForm.providerId" class="input" maxlength="64" :disabled="!!editingProvider" placeholder="例如：acme-gateway" /><p class="field-hint">小写字母开头的标识，仅含小写字母、数字、点、下划线或连字符。</p></div>
            <div><label class="field-label" for="ai-provider-name">显示名称</label><input id="ai-provider-name" v-model="providerForm.displayName" class="input" maxlength="80" placeholder="例如：公司中转站" /></div>
          </div>
          <div class="form-row">
            <div><label class="field-label" for="ai-provider-protocol">API 协议</label><select id="ai-provider-protocol" v-model="providerForm.protocol" class="select"><option v-for="p in providerProtocols" :key="p.id" :value="p.id">{{ p.label }}</option></select></div>
            <div><label class="field-label" for="ai-provider-base">API 地址</label><input id="ai-provider-base" v-model="providerForm.baseUrl" class="input" maxlength="500" placeholder="https://gateway.example/v1" /></div>
          </div>
          <label class="field-label" for="ai-provider-key">API 密钥<template v-if="editingProvider">（留空保留已保存的密钥）</template></label>
          <input id="ai-provider-key" v-model="providerForm.apiKey" class="input" type="password" autocomplete="new-password" maxlength="512" :placeholder="editingProvider ? '当前密钥 ' + (editingProvider.keyHint || '已保存') + '，留空保持不变' : '输入 API 密钥'" />
          <p class="field-hint">密钥使用 AES-256-GCM 加密保存在服务端，任何客户端接口都不会回显完整密钥。修改协议、地址或密钥时会重新验证。</p>
          <div class="ai-provider-verify-row">
            <button class="btn btn-ghost btn-sm" type="button" :disabled="discovering || !canDiscoverProvider" @click="discoverModelsForForm"><Loader2 v-if="discovering" :size="14" class="spin" /><RefreshCw v-else :size="14" /> {{ discovering ? "正在验证并获取模型…" : "验证并获取可用模型" }}</button>
            <span v-if="providerVerified" class="ai-verify-ok"><Check :size="14" /> 验证成功，获取到 {{ discoveredModels.length }} 个可用模型</span>
          </div>
          <template v-if="!editingProvider && providerVerified">
            <div class="ai-model-pick-head"><strong>选择要添加的模型（{{ selectedModelIds.length }} / {{ discoveredModels.length }}）</strong><div><button class="btn btn-ghost btn-sm" type="button" @click="selectAllDiscoveredModels">全选</button><button class="btn btn-ghost btn-sm" type="button" :disabled="!selectedModelIds.length" @click="selectedModelIds = []">清空</button></div></div>
            <div v-if="discoveredModels.length" class="ai-model-pick-list">
              <label v-for="m in discoveredModels" :key="m.id" class="ai-model-pick-row"><input v-model="selectedModelIds" type="checkbox" :value="m.id" /><span><strong>{{ m.displayName || m.id }}</strong><small>{{ m.id }}</small></span></label>
            </div>
            <p v-else class="field-hint">该供应商没有返回可用模型，仍可先保存供应商，稍后再通过「管理模型」添加。</p>
            <p class="field-hint">已选中的模型会加入「模型调用顺序」，可在供应商列表下方调整先后顺序或暂时跳过。</p>
          </template>
          <p v-if="!editingProvider && !providerVerified" class="field-hint">请先点击「验证并获取可用模型」，确认地址与密钥有效后再选择模型并创建供应商。</p>
          <div class="modal-actions"><button class="btn btn-ghost" type="button" @click="providerModalOpen = false">取消</button><button class="btn btn-primary" type="submit" :disabled="savingProvider || (!editingProvider && !providerVerified)"><Loader2 v-if="savingProvider" :size="15" class="spin" /><Save v-else :size="15" /> {{ editingProvider ? "保存供应商" : "创建供应商" }}</button></div>
        </form>
      </div>
    </div>

    <div v-if="modelModalOpen" class="modal-layer" @click.self="modelModalOpen = false">
      <div class="modal-card ai-provider-modal">
        <header class="modal-head">
          <div><h2>管理模型 · {{ modelProvider?.displayName }}</h2><p>从该供应商获取最新可用模型，并选择要添加到公司统一模型的条目。使用已加密保存的密钥向 {{ modelProvider?.baseUrl }} 发起请求。</p></div>
          <button class="icon-btn" type="button" title="关闭" aria-label="关闭" @click="modelModalOpen = false"><X :size="18" /></button>
        </header>
        <div class="modal-body">
          <div class="ai-provider-verify-row">
            <button class="btn btn-ghost btn-sm" type="button" :disabled="fetchingModels" @click="fetchProviderModels"><Loader2 v-if="fetchingModels" :size="14" class="spin" /><RefreshCw v-else :size="14" /> {{ fetchingModels ? "正在获取可用模型…" : "获取可用模型" }}</button>
            <span v-if="fetchedModels.length" class="ai-verify-ok"><Check :size="14" /> 共获取 {{ fetchedModels.length }} 个，可新增 {{ newModelOptions.length }} 个</span>
          </div>
          <template v-if="fetchedModels.length">
            <div v-if="newModelOptions.length" class="ai-model-pick-list">
              <label v-for="m in newModelOptions" :key="m.id" class="ai-model-pick-row"><input v-model="selectedNewModelIds" type="checkbox" :value="m.id" /><span><strong>{{ m.displayName || m.id }}</strong><small>{{ m.id }}</small></span></label>
            </div>
            <p v-else class="field-hint">该供应商返回的可用模型均已添加，无需重复添加。</p>
          </template>
          <div class="ai-existing-models">
            <h4>已添加的模型（{{ modelProvider?.models?.length || 0 }}）</h4>
            <div v-if="modelProvider?.models?.length" class="ai-existing-model-list">
              <span v-for="m in modelProvider.models" :key="m.id"><strong>{{ m.displayName }}</strong><small>{{ m.modelId }}</small></span>
            </div>
            <p v-else class="field-hint">尚未添加任何模型，先点击上方「获取可用模型」。</p>
          </div>
          <div class="modal-actions"><button class="btn btn-ghost" type="button" @click="modelModalOpen = false">关闭</button><button class="btn btn-primary" type="button" :disabled="addingModels || !selectedNewModelIds.length" @click="submitNewModels"><Loader2 v-if="addingModels" :size="15" class="spin" /><Plus v-else :size="15" /> 添加所选模型（{{ selectedNewModelIds.length }}）</button></div>
        </div>
      </div>
    </div>
  </section>
</template>
