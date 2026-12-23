<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { state, loadAdminAi, saveAdminAiSettings, saveAdminAiCompanyKey, createAiAgent, updateAiAgent, disableAiAgent, toast } from "../store/index.js";
import { Bot, KeyRound, ShieldCheck, Cpu, Loader2, Save, CircleAlert, Info, Check, Sparkles, Plus, Pencil, Power, Trash2, RefreshCw, X, Server, Laptop, UserCheck } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import { fmtListTime } from "../utils/format.js";

const ai = computed(() => state.admin.ai);
const loaded = computed(() => !!state.admin.ai.loaded);

const emptySettings = { enabled: false, allowPersonalKeys: true, model: "deepseek-flash", provider: "deepseek-official", baseUrl: "", reasoningEffort: "high", dshCommand: "", dshEntry: "", dshProfile: "sdk-minimal" };
const settingsForm = ref({ ...emptySettings });
const savingSettings = ref(false);
const reloading = ref(false);

watch(() => state.admin.ai.settings, (s) => {
  if (s) settingsForm.value = { ...emptySettings, ...s };
}, { immediate: true });

onMounted(async () => { await loadAdminAi(); });
async function reload(showToast = true) {
  reloading.value = true;
  try {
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
          <p class="field-hint">默认使用随服务端/客户端分发的内置 DSH，内置版本 0.3.0-rc.4。也可以在 Electron 客户端的「AI 助手」页登记「AI 工作主机」，把运行任务放到成员自己的电脑上。</p>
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
  </section>
</template>
