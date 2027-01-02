<script setup>
import { computed, onMounted, ref } from "vue";
import { state, loadAdminPlugins, installBuiltinPlugin, adminPluginAction, uploadAdminPlugin, adminMoliUpdateAction, loadMarketplace, toast } from "../store/index.js";
import { Puzzle, Upload, Loader2, RefreshCw, Package, Trash2, RotateCcw, PowerOff, ShieldCheck, FileArchive, CheckCircle2, Users, Info, Server, Wrench, Sparkles } from "lucide-vue-next";

import { api } from "../utils/http.js";
const busy = ref("");
const uploading = ref(false);
const fileInput = ref(null);
const chosenFile = ref(null);
const records = computed(() => state.admin.plugins.items || []);
const catalog = computed(() => state.admin.plugins.catalog || []);
const stats = computed(() => state.admin.plugins.stats || { total: 0, installed: 0, userInstalls: 0 });
const loaded = computed(() => !!state.admin.plugins.loaded);
const hosted = ref([]);
const hostedBusy = ref("");
const hostedDrafts = ref({});
const hostedError = ref("");
function hostedDraft(p) { if (!hostedDrafts.value[p.id]) hostedDrafts.value[p.id] = { ...(p.settings || {}), routes: (p.settings?.routes || []).map(r => ({ ...r })) }; return hostedDrafts.value[p.id]; }
async function refreshHosted() { try { const r = await api("/api/admin/plugins/hosted"); hosted.value = r.plugins || []; hostedError.value = ""; } catch (e) { hostedError.value = e.message || "无法读取托管插件"; } }
async function saveHosted(p) { hostedBusy.value = p.id; try { const d = hostedDraft(p); if (Array.isArray(d.routes)) d.routes = d.routes.map(r => { const route = { ...r }; if (!route.apiKey) delete route.apiKey; return route; }); const config = p.settings ? d : {}; const r = await api("/api/admin/plugins/hosted/" + p.id, { method: "PUT", body: { enabled: p.enabled, config } }); hosted.value = hosted.value.map(x => x.id === p.id ? r.plugin : x); delete hostedDrafts.value[p.id]; hostedError.value = ""; } catch (e) { hostedError.value = e.message || "保存失败"; } finally { hostedBusy.value = ""; } }
const moliUpdate = computed(() => state.admin.plugins.moliUpdate || null);
const moliBusy = computed(() => busy.value.startsWith("moli:"));

onMounted(() => { loadAdminPlugins(); refreshHosted(); });

function recordFor(item) { return records.value.find((row) => row.source === "builtin" && row.slug === item.id) || null; }
function refreshMarketplaceIfLoaded() { if (state.plugins.loaded) loadMarketplace(); }
function fmtSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + " MB";
  return Math.max(0.1, bytes / 1024).toFixed(1) + " KB";
}
function fmtWhen(value) {
  if (!value) return "尚未检查";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN", { hour12: false });
}

async function refresh() {
  if (busy.value || uploading.value) return;
  await loadAdminPlugins();
  refreshMarketplaceIfLoaded();
}

async function installCatalog(item) {
  if (busy.value) return;
  busy.value = "catalog:" + item.id;
  try {
    await installBuiltinPlugin(item.id);
    toast("已安装「" + item.name + "」", "success");
    refreshMarketplaceIfLoaded();
  } catch (err) { toast(err.message || "安装插件失败", "error"); }
  finally { busy.value = ""; }
}

async function checkMoliUpdate() {
  if (busy.value || uploading.value) return;
  busy.value = "moli:check";
  try {
    await adminMoliUpdateAction("check");
    const status = moliUpdate.value;
    if (status && status.updateAvailable) toast("发现 Moli v" + status.latest.version + "，可升级", "success");
    else toast("Moli 已是最新版本", "success");
  } catch (err) { toast(err.message || "检查 Moli 更新失败", "error"); }
  finally { busy.value = ""; }
}

async function upgradeMoli() {
  const info = moliUpdate.value;
  if (!info || busy.value || uploading.value || !info.canUpdate || !info.latest) return;
  const targetCount = (info.targets || []).length || 5;
  if (!window.confirm("确定把 Moli 智能浏览器从 v" + info.current + " 升级到 v" + info.latest.version + " 吗？\n\n服务器将从 lexmount/moli 官方发布下载 " + targetCount + " 个平台的运行时，逐个校验 SHA-256 和版本后原子切换；成员已启用的 Moli 保持不变，无需重装插件或重启服务。已连接的员工电脑会在下一次任务中获取新版运行时。")) return;
  busy.value = "moli:upgrade";
  try {
    await adminMoliUpdateAction("upgrade", info.latest.version);
    toast("Moli 已升级到 v" + moliUpdate.value.latest.version, "success");
    refreshMarketplaceIfLoaded();
  } catch (err) { toast(err.message || "Moli 升级失败", "error"); }
  finally { busy.value = ""; }
}

async function rollbackMoli() {
  const info = moliUpdate.value;
  if (!info || busy.value || uploading.value || !info.canRollback || !info.previous) return;
  if (!window.confirm("确定把 Moli 智能浏览器回退到 v" + info.previous + " 吗？\n\n回退只会切换当前运行时，不会删除已下载的新版本缓存；员工电脑会在之后的任务中使用回退后的版本。")) return;
  busy.value = "moli:rollback";
  try {
    await adminMoliUpdateAction("rollback");
    toast("Moli 已回退到 v" + moliUpdate.value.current, "success");
    refreshMarketplaceIfLoaded();
  } catch (err) { toast(err.message || "Moli 回退失败", "error"); }
  finally { busy.value = ""; }
}

async function uninstallRecord(plugin) {
  if (!plugin || busy.value) return;
  if (!window.confirm("确定要卸载「" + plugin.name + "」吗？\n\n卸载后所有成员将立即无法使用该插件，已启用的记录也会被清除；原安装包会保留，可以稍后重新安装。")) return;
  busy.value = "record:" + plugin.id;
  try {
    await adminPluginAction(plugin.id, "uninstall");
    toast("已卸载「" + plugin.name + "」", "success");
    refreshMarketplaceIfLoaded();
  } catch (err) { toast(err.message || "卸载插件失败", "error"); }
  finally { busy.value = ""; }
}

async function reinstallRecord(plugin) {
  if (!plugin || busy.value) return;
  busy.value = "record:" + plugin.id;
  try {
    await adminPluginAction(plugin.id, "reinstall");
    toast("已重新安装「" + plugin.name + "」", "success");
    refreshMarketplaceIfLoaded();
  } catch (err) { toast(err.message || "重新安装失败", "error"); }
  finally { busy.value = ""; }
}

async function deleteRecord(plugin) {
  if (!plugin || busy.value) return;
  if (!window.confirm("确定要彻底删除「" + plugin.name + "」吗？\n\n此操作会删除插件记录和服务器上的原始安装包，之后必须重新上传才能恢复，且无法撤销。")) return;
  busy.value = "record:" + plugin.id;
  try {
    await adminPluginAction(plugin.id, "delete");
    toast("已彻底删除「" + plugin.name + "」", "success");
    refreshMarketplaceIfLoaded();
  } catch (err) { toast(err.message || "删除插件失败", "error"); }
  finally { busy.value = ""; }
}

function chooseFile(event) {
  chosenFile.value = (event.target.files && event.target.files[0]) || null;
}
function clearChosenFile() {
  chosenFile.value = null;
  if (fileInput.value) fileInput.value.value = "";
}
async function uploadPlugin() {
  if (uploading.value) return;
  if (!chosenFile.value) { toast("请先选择一个 .tgz 插件包", "info"); return; }
  if (chosenFile.value.size > 12 * 1024 * 1024) { toast("插件包不能超过 12 MB", "error"); return; }
  uploading.value = true;
  try {
    await uploadAdminPlugin(chosenFile.value);
    toast("插件包已上传并安装", "success");
    clearChosenFile();
    refreshMarketplaceIfLoaded();
  } catch (err) { toast(err.message || "上传插件包失败", "error"); }
  finally { uploading.value = false; }
}
</script>

<template>
  <section class="admin-section plugin-admin">
    <div class="admin-card-head">
      <div>
        <h2>服务端插件市场</h2>
        <p>统一安装、卸载和管理 DSH 工具与提示词技能。只有服务器已安装的插件，成员才能在「插件」页看到并为自己启用。</p>
      </div>
      <div class="plugin-admin-head-actions">
        <button class="btn btn-ghost btn-sm" type="button" :disabled="!!busy || uploading" @click="refresh">
          <RefreshCw :size="14" :class="{ spin: state.admin.plugins.loading }" /> 刷新
        </button>
      </div>
    </div>

    <div class="plugin-admin-stats">
      <div class="plugin-admin-stat"><span>插件记录</span><strong>{{ stats.total }}</strong></div>
      <div class="plugin-admin-stat"><span>服务器已安装</span><strong>{{ stats.installed }}</strong></div>
      <div class="plugin-admin-stat"><span>成员启用数</span><strong>{{ stats.userInstalls }}</strong></div>
      <div class="plugin-admin-policy"><ShieldCheck :size="16" /><span>客户端没有安装或上传插件的入口，只能启用这里已安装的插件。</span></div>
    </div>

    <section v-if="moliUpdate" class="panel plugin-admin-block plugin-moli-updater" data-testid="moli-updater">
      <div class="plugin-admin-block-head">
        <h3><Sparkles :size="17" /> Moli 智能浏览器 · 服务端更新</h3>
        <span>lexmount/moli 官方 GitHub 发布 · 校验 SHA-256 后原子切换</span>
      </div>
      <div class="moli-update-versions">
        <div><span>当前版本</span><strong>v{{ moliUpdate.current }}</strong></div>
        <div><span>官方最新</span><strong>{{ moliUpdate.latest ? "v" + moliUpdate.latest.version : "尚未检查" }}</strong></div>
        <div><span>可回退</span><strong>{{ moliUpdate.previous ? "v" + moliUpdate.previous : "—" }}</strong></div>
      </div>
      <p v-if="moliBusy" class="moli-update-note busy">
        <Loader2 :size="15" class="spin" />
        {{ busy === "moli:check" ? "正在查询 Moli 官方发布信息…" : "服务器正在下载并逐个校验官方运行时包，请保持页面打开…" }}
      </p>
      <p v-else-if="moliUpdate.updateAvailable && moliUpdate.latest" class="moli-update-note new">发现新版本 v{{ moliUpdate.latest.version }}<template v-if="!moliUpdate.installed">（先在上方目录安装 Moli 智能浏览器，再回到这里升级服务器运行时）</template><template v-else>，可以一键升级；成员已启用的 Moli 保持不变。</template></p>
      <p v-else-if="!moliUpdate.installed" class="moli-update-note">请先在上方内置插件目录安装「Moli 智能浏览器」；安装后即可在这里检查并升级服务端运行时。</p>
      <p v-else-if="moliUpdate.latest" class="moli-update-note"><CheckCircle2 :size="15" /> 当前已是官方最新稳定版本。</p>
      <p v-else class="moli-update-note">尚未检查官方更新。点击「检查更新」查询 lexmount/moli 的最新稳定发布。</p>
      <p v-if="moliUpdate.lastError" class="moli-update-error"><Info :size="14" /> 上次操作未成功（{{ moliUpdate.lastError.code }}）：{{ moliUpdate.lastError.message }} · {{ fmtWhen(moliUpdate.lastError.at) }}</p>
      <div class="moli-update-actions">
        <button class="btn btn-ghost btn-sm" type="button" :disabled="!!busy || uploading" @click="checkMoliUpdate">
          <Loader2 v-if="busy === 'moli:check'" :size="14" class="spin" /><RefreshCw v-else :size="14" /> 检查官方更新
        </button>
        <button v-if="moliUpdate.canUpdate && moliUpdate.latest" class="btn btn-primary btn-sm" type="button" :disabled="!!busy || uploading" @click="upgradeMoli">
          <Loader2 v-if="busy === 'moli:upgrade'" :size="14" class="spin" /><Package v-else :size="14" /> 升级到 v{{ moliUpdate.latest.version }}
        </button>
        <button v-if="moliUpdate.canRollback" class="btn btn-ghost btn-sm" type="button" :disabled="!!busy || uploading" @click="rollbackMoli">
          <Loader2 v-if="busy === 'moli:rollback'" :size="14" class="spin" /><RotateCcw v-else :size="14" /> 回退到 v{{ moliUpdate.previous }}
        </button>
      </div>
      <div class="moli-update-meta">
        <span>上次检查：{{ fmtWhen(moliUpdate.latest && moliUpdate.latest.checkedAt) }}</span>
        <span v-if="moliUpdate.lastUpdate">最近切换：v{{ moliUpdate.lastUpdate.from }} → v{{ moliUpdate.lastUpdate.to }} · {{ fmtWhen(moliUpdate.lastUpdate.at) }}</span>
      </div>
      <p class="moli-update-policy"><ShieldCheck :size="14" /> 只从官方 GitHub 发布下载固定版本，并校验发布摘要、压缩包哈希与运行时完整性；校验失败不会切换版本，旧版本可用于回退。</p>
      <details v-if="moliUpdate.latest && moliUpdate.latest.notes" class="plugin-format-help moli-update-notes">
        <summary>官方更新说明（v{{ moliUpdate.latest.version }}）</summary>
        <p>{{ moliUpdate.latest.notes }}</p>
      </details>
    </section>

      <section class="panel plugin-admin-block hosted-admin-plugins">
        <div class="plugin-admin-block-head">
          <h3><Server :size="17" /> 服务端托管集成</h3>
          <span>仅管理员配置 · 不安装上游服务</span>
        </div>
        <p>内置桥接与原生服务端工具在各 AI 任务中按需授权；配置服务需使用 HTTPS，本机回环地址可用 HTTP。上游凭证保存在服务器，不回显原值。
        </p>
        <p v-if="hostedError" role="alert" class="hosted-config-error">{{ hostedError }}</p>
        <div v-if="!hosted.length && !hostedError" class="plugin-admin-empty">无法读取托管集成，请刷新重试。</div>
        <article v-for="p in hosted" :key="p.id" class="plugin-admin-record hosted-setting" :class="{ off: !p.enabled }">
          <div class="plugin-admin-record-main">
            <label class="hosted-switch"><input type="checkbox" :checked="p.id === 'dsh-memory' ? true : p.enabled" :disabled="p.id === 'dsh-memory' || hostedBusy === p.id" @change="p.enabled = $event.target.checked" /><strong>{{ p.name }}</strong></label>
            <span>{{ p.mode }} · {{ p.version }} · {{ p.id === "dsh-memory" ? "服务端内置存储，默认启用" : p.enabled ? "已启用" : "未启用" }}</span>
            <p>{{ p.note }}</p>
            <div v-if="hostedDraft(p).baseUrl !== undefined" class="hosted-fields">
              <label>服务地址<input v-model.trim="hostedDraft(p).baseUrl" type="url" placeholder="https://内网或第三方服务地址" autocomplete="off" /></label>
              <label>API Key<input v-model.trim="hostedDraft(p).apiKey" type="password" :placeholder="p.hasKey ? '已保存（留空保持原值）' : '输入服务凭证'" autocomplete="new-password" /></label>
              <label v-if="!p.routes">模型<input v-model.trim="hostedDraft(p).model" type="text" placeholder="例如视觉模型名称" autocomplete="off" /></label>
            </div>
            <div v-if="p.id === 'weknora' || p.id === 'hindsight-cn'" class="hosted-fields"><label>租户 ID<input v-model.trim="hostedDraft(p).tenantId" type="text" autocomplete="off" /></label></div>
            <div v-if="p.id === 'openviking'" class="hosted-fields"><label>账户 ID<input v-model.trim="hostedDraft(p).account" type="text" autocomplete="off" /></label><label>用户 ID<input v-model.trim="hostedDraft(p).user" type="text" autocomplete="off" /></label></div>
            <div v-for="(route, i) in hostedDraft(p).routes || []" :key="i" class="hosted-fields">
              <label>路由名<input v-model.trim="route.name" type="text" /></label><label>路由地址<input v-model.trim="route.baseUrl" type="url" autocomplete="off" /></label><label>模型<input v-model.trim="route.model" type="text" /></label><label>API Key<input v-model.trim="route.apiKey" type="password" :placeholder="route.hasKey ? '留空保持原值' : '输入凭证'" autocomplete="new-password" /></label>
            </div>
            <div v-if="hostedDraft(p).baseUrl !== undefined || p.routes" class="hosted-fields"><label class="hosted-check"><input v-model="hostedDraft(p).allowPublicHttp" type="checkbox" /> 明确允许使用非回环 HTTP（凭证可能明文传输）</label></div>
            <div class="hosted-controls">
              <button v-if="p.routes" class="btn btn-ghost btn-sm" type="button" :disabled="hostedDraft(p).routes.length >= 16" @click="hostedDraft(p).routes.push({ name: 'route-' + (hostedDraft(p).routes.length + 1), baseUrl: '', model: '', apiKey: '' })">添加路由</button>
              <button class="btn btn-primary btn-sm" type="button" :disabled="hostedBusy === p.id" @click="saveHosted(p)">保存配置</button>
              <button v-if="p.canReinstall || p.installed" class="btn btn-ghost btn-sm" type="button" :disabled="!!busy || hostedBusy === p.id" @click="reinstallRecord(p)">原生目录</button>
            </div>
          </div>
        </article>
      </section>

    <div v-if="state.admin.plugins.loading && !loaded" class="panel-empty"><Loader2 :size="24" class="spin" /><p>正在加载服务端插件…</p></div>

    <template v-else>
      <section class="panel plugin-admin-block">
        <div class="plugin-admin-block-head">
          <h3><Puzzle :size="17" /> 内置插件目录</h3>
          <span>由服务器管理员一键安装</span>
        </div>
        <div class="plugin-catalog-grid">
          <article v-for="item in catalog" :key="item.id" class="plugin-catalog-card">
            <div class="plugin-catalog-top">
              <span class="plugin-catalog-icon"><component :is="item.kind === 'dsh' ? Wrench : Sparkles" :size="18" /></span>
              <div>
                <h3>{{ item.name }}</h3>
                <div class="plugin-catalog-meta">{{ item.kind === "dsh" ? "DSH 工具" : "提示词技能" }} · v{{ item.version }} · {{ item.category }}</div>
              </div>
            </div>
            <p class="plugin-catalog-desc">{{ item.description }}</p>
            <div class="plugin-catalog-foot">
              <span v-if="item.installed" class="plugin-admin-chip on"><CheckCircle2 :size="12" /> 已安装</span>
              <template v-else>
                <span v-if="recordFor(item)" class="plugin-admin-chip off">已卸载，可重装</span>
                <button v-if="recordFor(item)" class="btn btn-ghost btn-sm" type="button" :disabled="!!busy" @click="reinstallRecord(recordFor(item))">
                  <Loader2 v-if="busy === 'record:' + recordFor(item).id" :size="14" class="spin" /><RotateCcw v-else :size="14" /> 重新安装
                </button>
                <button v-else class="btn btn-primary btn-sm" type="button" :disabled="!!busy" @click="installCatalog(item)">
                  <Loader2 v-if="busy === 'catalog:' + item.id" :size="14" class="spin" /><Package v-else :size="14" /> 安装到服务器
                </button>
              </template>
            </div>
          </article>
        </div>
      </section>

      <section class="panel plugin-admin-block">
        <div class="plugin-admin-block-head">
          <h3><Server :size="17" /> 已管理的插件</h3>
          <span>卸载会立即对全部客户端生效</span>
        </div>
        <div v-if="!records.length" class="plugin-admin-empty">
          <Puzzle :size="22" /><p>还没有插件记录。可以安装内置插件，或在下方上传自定义插件包。</p>
        </div>
        <div v-else class="plugin-admin-records">
          <article v-for="plugin in records" :key="plugin.id" class="plugin-admin-record" :class="{ off: !plugin.installed }">
            <div class="plugin-admin-record-main">
              <div class="plugin-admin-record-title">
                <h4>{{ plugin.name }}</h4>
                <span class="plugin-admin-chip" :class="plugin.installed ? 'on' : 'off'">{{ plugin.installed ? "已安装" : "已卸载" }}</span>
                <span class="plugin-admin-source">{{ plugin.source === "builtin" ? "内置" : "管理员上传" }}</span>
              </div>
              <p>{{ plugin.description || "暂无说明" }}</p>
              <div class="plugin-admin-record-meta">
                <span>v{{ plugin.version }}</span><span>{{ plugin.size }}</span><span>{{ plugin.category }}</span><span><Users :size="12" /> {{ plugin.userCount }} 人已启用</span>
              </div>
            </div>
            <div class="plugin-admin-record-actions">
              <template v-if="plugin.installed">
                <button class="btn btn-ghost btn-sm danger" type="button" :disabled="!!busy" @click="uninstallRecord(plugin)">
                  <Loader2 v-if="busy === 'record:' + plugin.id" :size="14" class="spin" /><PowerOff v-else :size="14" /> 卸载
                </button>
              </template>
              <template v-else>
                <button class="btn btn-primary btn-sm" type="button" :disabled="!!busy" @click="reinstallRecord(plugin)">
                  <Loader2 v-if="busy === 'record:' + plugin.id" :size="14" class="spin" /><RotateCcw v-else :size="14" /> 重新安装
                </button>
                <button class="btn btn-ghost btn-sm danger" type="button" :disabled="!!busy" @click="deleteRecord(plugin)">
                  <Loader2 v-if="busy === 'record:' + plugin.id" :size="14" class="spin" /><Trash2 v-else :size="14" /> 彻底删除
                </button>
              </template>
            </div>
          </article>
        </div>
      </section>

      <section class="panel plugin-admin-block plugin-upload-block">
        <div class="plugin-admin-block-head">
          <h3><FileArchive :size="17" /> 上传自定义插件包</h3>
          <span>上传后立即在服务器安装，对所有成员可见</span>
        </div>
        <div class="plugin-upload-layout">
          <div class="plugin-upload-main">
            <label class="plugin-file-pick" :class="{ chosen: chosenFile }">
              <Upload :size="19" />
              <span class="plugin-file-pick-text">
                <strong>{{ chosenFile ? chosenFile.name : "选择插件包（.tgz）" }}</strong>
                <small>{{ chosenFile ? fmtSize(chosenFile.size) : "支持 .tgz / .tar.gz，最大 12 MB" }}</small>
              </span>
              <input ref="fileInput" type="file" accept=".tgz,.tar.gz,application/gzip" @change="chooseFile" />
            </label>
            <div class="plugin-upload-actions">
              <button class="btn btn-primary" type="button" :disabled="!chosenFile || uploading" @click="uploadPlugin">
                <Loader2 v-if="uploading" :size="15" class="spin" /><Upload v-else :size="15" /> {{ uploading ? "正在安装…" : "上传并安装" }}
              </button>
              <button v-if="chosenFile" class="btn btn-ghost" type="button" :disabled="uploading" @click="clearChosenFile">清除</button>
            </div>
            <p class="plugin-upload-hint"><Info :size="14" /> 管理员上传的插件会立刻出现在所有成员的插件市场中；成员只能选择是否为自己启用，不能上传或安装任意插件。</p>
          </div>
          <details class="plugin-format-help">
            <summary>插件包格式说明</summary>
            <p>压缩包根目录需要 <code>lanlink-plugin.json</code>（或 package.json 的 lanlink 字段）。支持 skill 提示词技能与 dsh 工具插件；dsh 还需要入口 .mjs 文件。</p>
            <pre>{{ '{\n  "id": "weekly-report",\n  "name": "周报助手",\n  "version": "1.0.0",\n  "kind": "skill",\n  "category": "办公",\n  "description": "辅助整理项目周报",\n  "prompt": "请根据以下素材，按本周进展、风险、下周计划整理周报。"\n}' }}</pre>
            <p>原生 DSH 插件包需要补充 lanlink-plugin.json 清单；不支持直接解析带 !!js 标签的 YAML 补丁。单包上限 12 MB、解压后上限 32 MB、最多 1200 个文件。</p>
          </details>
        </div>
      </section>
    </template>
  </section>
</template>
