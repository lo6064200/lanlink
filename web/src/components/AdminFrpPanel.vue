<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { api } from "../utils/http.js";
import { toast } from "../store/index.js";
import { RadioTower, Globe2, Save, Loader2, Play, Square, RefreshCw, Info, Copy, ShieldCheck, CircleAlert, KeyRound } from "lucide-vue-next";

const loading = ref(true);
const busy = ref("");
const status = ref(null);
const authToken = ref("");
const clearToken = ref(false);
const hasToken = ref(false);
const form = ref({ enabled: false, serverAddr: "", serverPort: 7000, proxyName: "lanlink", proxyType: "tcp", remotePort: "", subdomain: "", customDomains: "", publicUrl: "" });
let timer = null;

function fill(data) {
  status.value = data;
  const c = data?.config || {};
  form.value = { enabled: !!c.enabled, serverAddr: c.serverAddr || "", serverPort: c.serverPort || 7000, proxyName: c.proxyName || "lanlink", proxyType: c.proxyType || "tcp", remotePort: c.remotePort ?? "", subdomain: c.subdomain || "", customDomains: c.customDomains || "", publicUrl: c.publicUrl || "" };
  hasToken.value = !!c.hasToken; authToken.value = ""; clearToken.value = false;
}
async function load(showError = true) {
  try { fill(await api("/api/admin/frp")); }
  catch (err) { if (showError) toast(err.message || "加载 FRP 配置失败", "error"); }
  finally { loading.value = false; }
}
async function refreshStatus() {
  try { status.value = await api("/api/admin/frp"); } catch {}
}
onMounted(async () => { await load(); timer = setInterval(refreshStatus, 4000); });
onUnmounted(() => { if (timer) clearInterval(timer); });

async function save() {
  const f = form.value;
  if (!String(f.serverAddr || "").trim()) { toast("请填写 FRP 服务器地址", "error"); return; }
  const serverPort = Number(f.serverPort);
  if (!Number.isInteger(serverPort) || serverPort < 1 || serverPort > 65535) { toast("FRP 服务端口需为 1–65535", "error"); return; }
  const payload = { enabled: !!f.enabled, serverAddr: String(f.serverAddr).trim(), serverPort, proxyName: String(f.proxyName || "lanlink").trim(), proxyType: f.proxyType, remotePort: f.remotePort === "" || f.remotePort === null ? null : Number(f.remotePort), subdomain: String(f.subdomain || "").trim(), customDomains: String(f.customDomains || "").trim(), publicUrl: String(f.publicUrl || "").trim() };
  if (authToken.value.trim()) payload.authToken = authToken.value.trim();
  if (clearToken.value) payload.clearToken = true;
  busy.value = "save";
  try { const data = await api("/api/admin/frp", { method: "PUT", json: payload }); fill(data); toast(data.config?.enabled ? "FRP 配置已保存，正在连接公网服务器" : "FRP 配置已保存", "success"); }
  catch (err) { toast(err.message || "保存 FRP 配置失败", "error"); }
  finally { busy.value = ""; }
}
async function action(kind) {
  if (kind === "stop" && !window.confirm("停止 FRP 后，公网 IP 将无法访问此服务器，确定继续吗？")) return;
  busy.value = kind;
  try { const data = await api("/api/admin/frp/" + kind, { method: "POST" }); fill(data); toast(kind === "stop" ? "FRP 隧道已停止" : "FRP 隧道操作已完成", "success"); }
  catch (err) { toast(err.message || "FRP 操作失败", "error"); }
  finally { busy.value = ""; }
}
const running = computed(() => !!status.value?.status?.running);
const stateLabel = computed(() => ({ stopped: "已停止", starting: "正在连接", running: "运行中", error: "连接失败", unavailable: "缺少 frpc" }[status.value?.status?.state] || status.value?.status?.state || "未知"));
async function copyPublicUrl() {
  const url = status.value?.publicUrl; if (!url) return;
  try { await navigator.clipboard.writeText(url); toast("公网地址已复制，外部客户端可在「连接服务器」中填写", "success"); }
  catch { toast("复制失败，请手动选择公网地址", "error"); }
}
</script>

<template>
  <section class="admin-section frp-admin-section">
    <div class="admin-card-head">
      <div><h2>公网接入（FRP）</h2><p>通过 frpc 把本机 LANLink 服务映射到一台有公网 IPv4 的 FRP 服务器。外部客户端填写公网地址即可连接，与局域网使用同一个服务端。</p></div>
      <button class="btn btn-ghost btn-sm" type="button" :disabled="!!busy" @click="load()"><RefreshCw :size="14" /> 刷新</button>
    </div>
    <div v-if="loading" class="panel-empty"><Loader2 :size="24" class="spin" /><p>正在加载 FRP 配置…</p></div>
    <template v-else>
      <div class="panel frp-status-card" :class="status?.status?.state">
        <div class="frp-status-main">
          <span class="frp-status-icon"><RadioTower :size="22" /></span>
          <div><h3>公网隧道 <span class="frp-state-chip" :class="status?.status?.state">{{ stateLabel }}</span></h3>
            <p v-if="running">frpc 已连接公网 FRP 服务器，公网地址：<strong>{{ status.publicUrl || "未配置可推导地址" }}</strong></p>
            <p v-else-if="status?.status?.error">{{ status.status.error }}</p>
            <p v-else>当前未建立公网隧道；配置并启用后，外部客户端可通过公网 IPv4 访问。</p>
          </div>
        </div>
        <div v-if="status?.publicUrl" class="frp-public-url"><code>{{ status.publicUrl }}</code><button class="btn btn-ghost btn-sm" type="button" @click="copyPublicUrl"><Copy :size="14" /> 复制公网地址</button></div>
        <div class="frp-status-actions">
          <button v-if="!running" class="btn btn-primary btn-sm" type="button" :disabled="!!busy" @click="action('start')"><Loader2 v-if="busy === 'start'" :size="14" class="spin" /><Play v-else :size="14" /> 启动公网隧道</button>
          <button v-else class="btn btn-ghost btn-sm danger" type="button" :disabled="!!busy" @click="action('stop')"><Loader2 v-if="busy === 'stop'" :size="14" class="spin" /><Square v-else :size="14" /> 停止隧道</button>
          <button class="btn btn-ghost btn-sm" type="button" :disabled="!!busy" @click="action('restart')"><RefreshCw :size="14" /> 重启连接</button>
          <span v-if="status?.status?.pid" class="frp-pid">frpc PID {{ status.status.pid }} · {{ status?.binary?.version ? "v" + status.binary.version : "" }}</span>
        </div>
      </div>

      <div v-if="status?.binary && !status.binary.available" class="form-note note-error frp-binary-warning"><CircleAlert :size="16" /><span>{{ status.binary.error || "未找到 frpc 可执行文件" }} 请设置 LANLINK_FRPC_PATH，或把 frpc.exe 放到数据目录的 tools 文件夹。</span></div>

      <form class="panel admin-settings-card frp-config-card" @submit.prevent="save">
        <h3 class="frp-card-title"><Globe2 :size="17" /> FRP 客户端配置</h3>
        <div class="form-row">
          <div><label class="field-label" for="frp-server-addr">FRP 服务器 IPv4 / 域名</label><input id="frp-server-addr" v-model="form.serverAddr" class="input" maxlength="255" placeholder="例如：203.0.113.20" autocomplete="off" /></div>
          <div><label class="field-label" for="frp-server-port">FRP 服务端口（frps bindPort）</label><input id="frp-server-port" v-model.number="form.serverPort" class="input" type="number" min="1" max="65535" /></div>
        </div>
        <div class="form-row">
          <div><label class="field-label" for="frp-proxy-type">代理类型</label><select id="frp-proxy-type" v-model="form.proxyType" class="select"><option value="tcp">TCP（推荐，直接使用公网 IPv4:端口）</option><option value="http">HTTP（需要域名与 frps vhost）</option></select></div>
          <div><label class="field-label" for="frp-proxy-name">代理名称</label><input id="frp-proxy-name" v-model="form.proxyName" class="input" maxlength="64" placeholder="lanlink" /></div>
        </div>
        <div v-if="form.proxyType === 'tcp'" class="form-row">
          <div><label class="field-label" for="frp-remote-port">公网远程端口（frps 需允许此端口）</label><input id="frp-remote-port" v-model="form.remotePort" class="input" type="number" min="1" max="65535" placeholder="例如：3210" /></div>
          <div><label class="field-label" for="frp-public-url">公网访问地址（可选，留空自动推导）</label><input id="frp-public-url" v-model="form.publicUrl" class="input" maxlength="300" placeholder="例如：http://203.0.113.20:3210" /></div>
        </div>
        <template v-else>
          <div class="form-row"><div><label class="field-label" for="frp-subdomain">子域名（可选）</label><input id="frp-subdomain" v-model="form.subdomain" class="input" maxlength="63" placeholder="例如：lanlink" /></div><div><label class="field-label" for="frp-custom-domains">自定义域名（可选，逗号分隔）</label><input id="frp-custom-domains" v-model="form.customDomains" class="input" maxlength="1000" placeholder="例如：lanlink.example.com" /></div></div>
          <label class="field-label" for="frp-public-url-http">公网访问地址（可选，留空自动推导）</label><input id="frp-public-url-http" v-model="form.publicUrl" class="input" maxlength="300" placeholder="例如：https://lanlink.example.com" />
        </template>
        <label class="field-label" for="frp-auth-token"><KeyRound :size="13" /> FRP 鉴权令牌（auth.token）</label>
        <input id="frp-auth-token" v-model="authToken" class="input" type="password" autocomplete="new-password" maxlength="512" :placeholder="hasToken ? '已保存令牌；留空保持不变' : '与 frps 的 auth.token 保持一致'" />
        <label v-if="hasToken" class="check-line"><input v-model="clearToken" type="checkbox" /> 清除已保存的令牌（frps 未启用鉴权时）</label>
        <label class="setting-toggle frp-enabled-toggle"><div><strong>保存后自动启用并连接</strong><p>启用后 LANLink 启动时会自动恢复 frpc 连接；关闭则停止隧道。</p></div><span class="switch-wrap"><input v-model="form.enabled" type="checkbox" /><span class="switch-track"></span></span></label>
        <div class="settings-save-bar"><span><Info :size="15" /> 本地 LANLink 服务仍监听原端口；FRP 仅做反向代理，不会把消息数据库上传到 FRP 服务器。</span><button class="btn btn-primary" type="submit" :disabled="!!busy"><Loader2 v-if="busy === 'save'" :size="15" class="spin" /><Save v-else :size="15" /> 保存并应用</button></div>
      </form>

      <section class="panel frp-logs-card">
        <h3 class="frp-card-title"><ShieldCheck :size="17" /> frpc 最近日志</h3>
        <p v-if="!status?.status?.logs?.length" class="field-hint">暂无日志。启动隧道后会在这里显示 frpc 的连接结果。</p>
        <pre v-else class="frp-logs">{{ status.status.logs.join("\n") }}</pre>
      </section>

      <details class="panel frp-help-card">
        <summary><Info :size="15" /> 公网服务器 frps 最小配置示例</summary>
        <div><p>在一台有公网 IPv4 的服务器上运行官方 <code>frps</code>，例如 <code>frps.toml</code>：</p><pre class="frp-logs">bindPort = 7000\nauth.method = "token"\nauth.token = "请替换为强随机令牌"\nallowPorts = [{ start = 3210, end = 3210 }]</pre><p>启动 frps 后，在 LANLink 管理后台上面的表单填写服务器 IPv4、端口 7000、相同令牌和远程端口 3210，保存启用。外部客户端在「连接服务器」中输入 <code>http://服务器IPv4:3210</code> 即可访问；公网防火墙/安全组需放行 7000 与 3210（或你选择的其他端口）。</p></div>
      </details>
    </template>
  </section>
</template>
