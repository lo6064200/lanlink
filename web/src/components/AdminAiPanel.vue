<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { state, loadAdminAi, saveAdminAiSettings, saveAdminAiCompanyKey, createAiAgent, updateAiAgent, disableAiAgent, saveEmployeeHost, removeEmployeeBinding, toast } from "../store/index.js";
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
  </section>
</template>
