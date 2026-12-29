<script setup>
import { computed, onMounted, ref } from "vue";
import { state, loadAdminPositions, createPosition, updatePosition, deletePosition, assignUserPosition, toast } from "../store/index.js";
import { Layers, Plus, Save, X, Pencil, Trash2, Loader2, Users, Search, ShieldCheck, Bot, Info } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";

const form = ref({ name: "", rank: 50, canManage: true });
const editingId = ref(null);
const saving = ref(false);
const query = ref("");
const busyUserId = ref(null);
const positions = computed(() => state.admin.positions || []);
const sortedPositions = computed(() => [...positions.value].sort((a, b) => b.rank - a.rank || a.id - b.id));
const memberCount = computed(() => {
  const map = {};
  for (const u of state.users) if (u.positionId) map[u.positionId] = (map[u.positionId] || 0) + 1;
  return map;
});
const filteredMembers = computed(() => {
  const q = query.value.trim().toLowerCase();
  return [...state.users]
    .filter((u) => !q || [u.nickname, u.username, u.positionName, u.departmentName].some((v) => String(v || "").toLowerCase().includes(q)))
    .sort((a, b) => (b.positionRank || 0) - (a.positionRank || 0) || (a.isAgent ? 1 : 0) - (b.isAgent ? 1 : 0) || a.id - b.id);
});

function resetForm() { editingId.value = null; form.value = { name: "", rank: 50, canManage: true }; }
function startEdit(p) { editingId.value = p.id; form.value = { name: p.name, rank: p.rank, canManage: !!p.canManage }; }
async function savePosition() {
  const name = form.value.name.trim();
  const rank = Number(form.value.rank);
  if (!name) { toast("请输入职位名称", "error"); return; }
  if (!Number.isInteger(rank) || rank < 1 || rank > 999) { toast("职级需为 1–999 的整数，数字越大职位越高", "error"); return; }
  saving.value = true;
  try {
    const payload = { name, rank, canManage: !!form.value.canManage };
    if (editingId.value) await updatePosition(editingId.value, payload);
    else await createPosition(payload);
    toast(editingId.value ? "职位已更新" : "职位已创建", "success");
    resetForm();
  } catch (err) { toast(err.message || "保存职位失败", "error"); }
  finally { saving.value = false; }
}
async function removePosition(p) {
  if (!window.confirm("确定删除职位「" + p.name + "」吗？该职位的成员会变为未设职位，但账号与聊天记录不会删除。")) return;
  try { await deletePosition(p.id); toast("职位已删除", "success"); if (editingId.value === p.id) resetForm(); }
  catch (err) { toast(err.message || "删除职位失败", "error"); }
}
async function assign(u, raw) {
  busyUserId.value = u.id;
  try {
    await assignUserPosition(u.id, raw === "" ? null : Number(raw));
    toast("已更新「" + u.nickname + "」的职位", "success");
  } catch (err) { toast(err.message || "分配职位失败", "error"); }
  finally { busyUserId.value = null; }
}
onMounted(() => { loadAdminPositions().catch((err) => toast(err.message || "加载职位失败", "error")); });
</script>

<template>
  <section class="admin-section">
    <div class="admin-card-head">
      <div>
        <h2>职位等级</h2>
        <p>自定义「董事长 / 总经理 / 部长 / 主管 / 经理 / 组长」等职位与职级；数字越大职位越高，可向下管理职级更低的成员和员工 Agent。</p>
      </div>
    </div>

    <div class="panel pos-intro">
      <Info :size="16" />
      <div>
        <strong>管理权限怎么生效？</strong>
        <p>只有职位开启「可向下管理」且职级高于目标时，才能查看该员工 Agent 的思考与工作记录并随时派活。同职级之间、下级不能管理上级；系统管理员不受职位限制。没有设置职位的员工 Agent 不响应有职位员工的越级 @ 指令。</p>
      </div>
    </div>

    <div class="pos-grid">
      <section class="panel pos-form-panel">
        <h3 class="panel-subtitle"><Layers :size="16" /> {{ editingId ? "编辑职位" : "新建职位" }}</h3>
        <form @submit.prevent="savePosition">
          <label class="field-label">职位名称</label>
          <input v-model="form.name" class="input" maxlength="30" placeholder="例如：董事长、总经理、部长、主管" />
          <label class="field-label">职级数字（1–999，越大越高）</label>
          <input v-model.number="form.rank" class="input narrow-input" type="number" min="1" max="999" step="1" />
          <label class="setting-toggle pos-toggle"><div><strong>可向下管理</strong><p>允许查看下级员工 Agent 的工作记录、派发工作，并在群聊中向下级员工 @ 派活。</p></div><span class="switch-wrap"><input v-model="form.canManage" type="checkbox" /><span class="switch-track"></span></span></label>
          <div class="pos-form-actions">
            <button class="btn btn-primary btn-sm" type="submit" :disabled="saving"><Loader2 v-if="saving" :size="15" class="spin" /><Save v-else :size="15" /> {{ editingId ? "保存修改" : "创建职位" }}</button>
            <button v-if="editingId" class="btn btn-ghost btn-sm" type="button" @click="resetForm"><X :size="15" /> 取消编辑</button>
          </div>
        </form>
      </section>

      <section class="panel pos-list-panel">
        <h3 class="panel-subtitle"><ShieldCheck :size="16" /> 职位列表 <span>{{ positions.length }}</span></h3>
        <div v-if="sortedPositions.length === 0" class="panel-empty"><Layers :size="28" /><p>还没有职位。先在左侧创建董事长、总经理或部长等职位。</p></div>
        <div v-else class="pos-list">
          <article v-for="p in sortedPositions" :key="p.id" class="pos-row" :class="{ editing: editingId === p.id }">
            <span class="pos-rank" :title="'职级 ' + p.rank">{{ p.rank }}</span>
            <div class="pos-main">
              <strong>{{ p.name }}</strong>
              <span>{{ memberCount[p.id] || 0 }} 位成员 · {{ p.canManage ? "可向下管理" : "仅头衔，无管理权限" }}</span>
            </div>
            <div class="pos-actions">
              <button class="icon-btn small" type="button" title="编辑职位" aria-label="编辑职位" @click="startEdit(p)"><Pencil :size="14" /></button>
              <button class="icon-btn small danger" type="button" title="删除职位" aria-label="删除职位" @click="removePosition(p)"><Trash2 :size="14" /></button>
            </div>
          </article>
        </div>
      </section>
    </div>

    <section class="panel pos-members-panel">
      <div class="pos-members-head">
        <div><h3 class="panel-subtitle"><Users :size="16" /> 为成员与员工 Agent 分配职位 <span>{{ filteredMembers.length }}</span></h3><p class="field-hint">职位可同时分配给真人员工与电脑员工 Agent。员工 Agent 的职级会决定它能指挥哪些下级员工，也会决定谁可以查看它的工作。</p></div>
        <div class="search-box pos-search"><Search :size="16" /><input v-model="query" type="search" placeholder="搜索昵称、用户名、部门或职位…" aria-label="搜索成员" /></div>
      </div>
      <div v-if="filteredMembers.length === 0" class="panel-empty"><Users :size="28" /><p>没有找到符合条件的成员</p></div>
      <div v-else class="pos-member-list">
        <article v-for="u in filteredMembers" :key="u.id" class="pos-member-row">
          <UserAvatar :user="u" :size="38" />
          <div class="pos-member-main">
            <strong>{{ u.nickname }}<span v-if="u.role === 'admin'" class="pos-tag admin">管理员</span><span v-if="u.isAgent" class="pos-tag agent"><Bot :size="11" /> 员工 Agent</span></strong>
            <span>@{{ u.username }}<template v-if="u.departmentName"> · {{ u.departmentName }}</template></span>
          </div>
          <span class="pos-member-current">{{ u.positionName || "未设职位" }}</span>
          <select class="input select pos-select" :value="u.positionId ?? ''" :disabled="busyUserId === u.id" aria-label="分配职位" @change="assign(u, $event.target.value)">
            <option value="">未设职位</option>
            <option v-for="p in sortedPositions" :key="p.id" :value="p.id">{{ p.name }}（{{ p.rank }} 级）</option>
          </select>
          <Loader2 v-if="busyUserId === u.id" :size="15" class="spin pos-loading" />
        </article>
      </div>
    </section>
  </section>
</template>
