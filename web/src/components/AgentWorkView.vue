<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { state, loadOrgAgents, loadAgentWork, dispatchAgentWork, toast } from "../store/index.js";
import { Bot, RefreshCw, Send, Loader2, Clock, Wrench, MessageSquare, Activity, UserRound, CircleAlert, CheckCircle2, CircleDot } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import { fmtListTime } from "../utils/format.js";

const agents = computed(() => state.org.agents.filter((a) => a.canManage));
const selectedId = ref(null);
const selectedAgent = computed(() => agents.value.find((a) => a.id === selectedId.value) || null);
const snapshot = ref(null);
const loading = ref(false);
const refreshing = ref(false);
const workText = ref("");
const sending = ref(false);
const filter = ref("all");
const events = computed(() => (snapshot.value?.events || []).filter((e) => filter.value === "all" || e.kind === filter.value));
const latestRun = computed(() => snapshot.value?.latestRun || null);
const statusLabel = computed(() => ({ queued: "排队中", running: "执行中", done: "已完成", failed: "失败" }[latestRun.value?.status] || "暂无任务"));
const statusClass = computed(() => latestRun.value?.status || "idle");
const kindLabel = { thinking: "思考", text: "输出正文", tool_call: "调用工具", tool_result: "工具结果", status: "状态" };
const kindIcon = { thinking: "brain", text: MessageSquare, tool_call: Wrench, tool_result: Activity, status: CircleDot };
const filterOptions = [["all", "全部"], ["thinking", "思考"], ["tool_call", "工具调用"], ["tool_result", "工具结果"], ["text", "输出"], ["status", "状态"]];
let reloadTimer = null;
let workRequestSeq = 0;

function timeText(ts) { if (!ts) return ""; try { return new Date(ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }); } catch { return ""; } }
function whenText(ts) { return ts ? fmtListTime(ts) : ""; }

async function loadWork(id, quiet = false) {
  if (!id) { snapshot.value = null; return; }
  const requestSeq = ++workRequestSeq;
  if (!quiet) loading.value = true;
  try {
    const data = await loadAgentWork(id, 300);
    // Several ai:work/ai:run ticks can overlap. Only the newest response may
    // replace the snapshot, otherwise an older slow response hides live work.
    if (requestSeq === workRequestSeq && selectedId.value === id) snapshot.value = data;
  }
  catch (err) { if (!quiet && requestSeq === workRequestSeq) toast(err.message || "加载员工工作失败", "error"); }
  finally { if (!quiet && requestSeq === workRequestSeq) loading.value = false; }
}

async function selectAgent(id) {
  if (selectedId.value === id) return;
  selectedId.value = id; snapshot.value = null; filter.value = "all";
  await loadWork(id);
}

async function refresh(showToast = false) {
  refreshing.value = true;
  try {
    await loadOrgAgents();
    if (!agents.value.some((a) => a.id === selectedId.value)) { selectedId.value = agents.value[0]?.id || null; snapshot.value = null; }
    if (selectedId.value) await loadWork(selectedId.value, true);
    if (showToast) toast("员工工作记录已刷新", "success");
  } finally { refreshing.value = false; }
}

function scheduleReload() {
  if (!selectedId.value) return;
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => { reloadTimer = null; loadWork(selectedId.value, true); }, 250);
}

async function submitWork() {
  const message = workText.value.trim();
  if (!selectedAgent.value) return;
  if (!message) { toast("请输入要派发的工作内容", "error"); return; }
  sending.value = true;
  try {
    await dispatchAgentWork(selectedAgent.value.id, message);
    workText.value = "";
    toast("工作已派发给「" + selectedAgent.value.name + "」", "success");
    await loadWork(selectedAgent.value.id, true);
  } catch (err) { toast(err.message || "派发工作失败", "error"); }
  finally { sending.value = false; }
}

watch(() => state.ai.workTick, scheduleReload);
watch(() => state.org.agents, () => { if (selectedId.value && !agents.value.some((a) => a.id === selectedId.value)) selectedId.value = null; }, { deep: false });
onMounted(async () => {
  await loadOrgAgents();
  selectedId.value = agents.value[0]?.id || null;
  if (selectedId.value) await loadWork(selectedId.value);
});
onBeforeUnmount(() => { if (reloadTimer) clearTimeout(reloadTimer); });
</script>

<template>
  <div class="work-view">
    <header class="work-head">
      <div>
        <h1 class="page-title">员工工作台</h1>
        <p class="page-desc">查看员工 Agent 的思考、工具调用与工作结果，并随时发布新工作。你的权限来自管理员设置的职位等级。</p>
      </div>
      <button class="btn btn-ghost btn-sm" type="button" :disabled="refreshing" @click="refresh(true)">
        <Loader2 v-if="refreshing" :size="15" class="spin" /><RefreshCw v-else :size="15" /> 刷新
      </button>
    </header>

    <div v-if="state.org.loading && !state.org.loaded" class="panel-empty">
      <Loader2 :size="24" class="spin" /><p>正在读取可管理的员工 Agent…</p>
    </div>
    <div v-else-if="agents.length === 0" class="panel-empty work-empty">
      <Bot :size="34" />
      <h3>暂无可管理的员工 Agent</h3>
      <p>只有职位高于目标员工且职位开启「向下管理」的成员才能查看工作并派工。请联系管理员在「职位等级」中设置你的职位，或在「AI 助手 → 电脑员工 Agent」为员工设置职位。</p>
    </div>
    <div v-else class="work-layout">
      <aside class="work-agents">
        <div class="work-list-head"><span>可管理的员工</span><span class="work-count">{{ agents.length }}</span></div>
        <button v-for="a in agents" :key="a.id" type="button" class="work-agent-card" :class="{ active: selectedId === a.id }" @click="selectAgent(a.id)">
          <UserAvatar :user="a" :size="38" />
          <span class="work-agent-main">
            <span class="work-agent-name">{{ a.name }}</span>
            <span class="work-agent-meta">
              <span v-if="a.position" class="work-position">{{ a.position.name }} · {{ a.position.rank }} 级</span>
              <span v-else>未设职位</span>
              <span class="work-online" :class="{ online: a.employeeOnline }">{{ a.employeeOnline ? "电脑在线" : "电脑离线" }}</span>
            </span>
          </span>
        </button>
      </aside>

      <section v-if="selectedAgent" class="work-main">
        <div class="panel work-agent-summary">
          <UserAvatar :user="selectedAgent" :size="46" />
          <div class="work-summary-main">
            <div class="work-summary-title"><h2>{{ selectedAgent.name }}</h2><span class="work-position">{{ selectedAgent.position?.name || "未设职位" }}</span><span class="work-online" :class="{ online: selectedAgent.employeeOnline }">{{ selectedAgent.employeeOnline ? "电脑在线" : "电脑离线" }}</span></div>
            <p>{{ selectedAgent.description || "暂无岗位职责描述" }}</p>
          </div>
          <div class="work-run-state" :class="statusClass">
            <span class="work-run-dot"></span>{{ statusLabel }}
            <small v-if="latestRun?.finishedAt">{{ whenText(latestRun.finishedAt) }}</small>
          </div>
        </div>

        <div v-if="latestRun && latestRun.error" class="work-error"><CircleAlert :size="15" /> {{ latestRun.error }}</div>
        <div v-if="selectedAgent.employeeOnline === false" class="work-offline-note"><CircleAlert :size="15" /> 该员工的电脑当前离线，派发的工作会先写入聊天记录，待电脑上线后不会自动执行；请确认电脑已登录 LANLink 客户端。</div>

        <form class="panel work-dispatch" @submit.prevent="submitWork">
          <label class="field-label" for="agent-work-dispatch">随时发布新工作</label>
          <textarea id="agent-work-dispatch" v-model="workText" class="input work-textarea" rows="3" maxlength="4000" placeholder="描述任务目标、交付物和期限，例如：整理今天的客户跟进并给出下一步建议…"></textarea>
          <div class="work-dispatch-foot">
            <span>{{ workText.length }} / 4000</span>
            <button class="btn btn-primary btn-sm" type="submit" :disabled="sending || !workText.trim()"><Loader2 v-if="sending" :size="15" class="spin" /><Send v-else :size="15" /> 派发工作</button>
          </div>
        </form>

        <div class="work-log-head">
          <h2><Activity :size="18" /> 工作记录 <small>最近 {{ snapshot?.runs?.length || 0 }} 次任务 · {{ snapshot?.events?.length || 0 }} 条事件</small></h2>
          <div class="work-filters">
            <button v-for="opt in filterOptions" :key="opt[0]" type="button" class="work-filter" :class="{ active: filter === opt[0] }" @click="filter = opt[0]">{{ opt[1] }}</button>
          </div>
        </div>

        <div v-if="loading" class="panel-empty"><Loader2 :size="22" class="spin" /><p>正在读取工作记录…</p></div>
        <div v-else-if="events.length === 0" class="panel-empty work-empty">
          <MessageSquare :size="30" /><h3>暂无工作记录</h3>
          <p>在上方派发一项工作，或让员工在群聊中接单，思考、工具调用与结果会实时出现在这里。</p>
        </div>
        <div v-else class="work-events">
          <article v-for="e in events" :key="e.id" class="work-event" :class="e.kind">
            <div class="work-event-head">
              <span class="work-kind" :class="e.kind"><span v-if="e.kind === 'thinking'">思</span><span v-else-if="e.kind === 'tool_call'">工</span><span v-else-if="e.kind === 'tool_result'">果</span><span v-else-if="e.kind === 'text'">文</span><span v-else>态</span>{{ kindLabel[e.kind] || e.kind }}</span>
              <span class="work-event-meta">#{{ e.runId }} · {{ timeText(e.createdAt) }}</span>
            </div>
            <pre class="work-event-content">{{ e.content }}</pre>
          </article>
        </div>
      </section>
    </div>
  </div>
</template>
