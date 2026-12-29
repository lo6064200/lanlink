<script setup>
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
import {
  state, requestRemoteAccess, cancelRemoteRequest, endRemoteSession, setRemotePreferences,
  openRemoteControl, stopHostSharing, loadRemoteSources, selectRemoteScreen, connectRemote, toast,
} from "../store/index.js";
import {
  MonitorSmartphone, Monitor, Smartphone, Laptop, ShieldCheck, ScreenShare, MousePointer2, Clock,
  Check, X, Eye, Hand, Square, Play, RefreshCw, Lock, Wifi, WifiOff, AlertCircle, Loader2, UserCheck,
  KeyRound, Settings, ChevronRight, Volume2, MonitorUp, CircleStop,
} from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";

const r = state.remote;
const now = ref(Date.now());
let tick = null;
const note = ref("");

const currentDevice = computed(() => r.devices.find((d) => d.deviceId === r.deviceId) || null);
const myDevices = computed(() => r.devices.filter((d) => d.self && d.deviceId !== r.deviceId));
const otherDevices = computed(() => r.devices.filter((d) => !d.self));
const incomingPending = computed(() => r.pending.filter((p) => p.targetDeviceId === r.deviceId && p.status === "pending"));
const outgoingPending = computed(() => r.pending.filter((p) => p.requesterDeviceId === r.deviceId && p.status === "pending"));
const activeOutgoing = computed(() => r.active.filter((s) => s.requesterDeviceId === r.deviceId));
const activeHost = computed(() => r.active.filter((s) => s.targetDeviceId === r.deviceId));
const activeCount = computed(() => activeOutgoing.value.length + activeHost.value.length);

onMounted(() => {
  tick = setInterval(() => { now.value = Date.now(); }, 1000);
  if (state.remote.canShare) loadRemoteSources();
});
onBeforeUnmount(() => { if (tick) clearInterval(tick); });

function platformLabel(p) {
  return ({ win32: "Windows", darwin: "macOS", linux: "Linux", android: "Android", ios: "iOS", web: "浏览器" })[p] || p || "未知平台";
}
function userOf(d) { return { id: d.userId, nickname: d.nickname, username: d.username, avatar: d.avatar }; }
function canRequest(d) {
  return !!state.remote.connected && d.capable && d.online && d.deviceId !== state.remote.deviceId;
}
function canControlDevice(d) { return !state.remote.isMobile && d && d.platform === "win32"; }
function request(d, mode) {
  if (mode === "control" && state.remote.isMobile) { toast("移动端只读，只能查看远程画面", "info"); return false; }
  if (mode === "control" && !canControlDevice(d)) { toast("该设备仅支持查看，远程输入注入目前仅支持 Windows 主机", "info"); return false; }
  const ok = requestRemoteAccess(d.deviceId, mode, note.value.trim());
  if (ok) note.value = "";
  return ok;
}
function togglePref(key, checked) { setRemotePreferences({ [key]: !!checked }); }
function remaining(item) { return Math.max(0, Math.ceil(((item.expiresAt || 0) - now.value) / 1000)); }
function when(ts) {
  if (!ts) return "";
  try { return new Date(ts).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }); }
  catch { return ""; }
}
function historyTitle(s) { return s.requesterUserId === state.me.id ? "我 → " + (s.targetNickname || "对方") : (s.requesterNickname || "对方") + " → 我"; }
function historyStatus(s) {
  if (s.status === "rejected") return "已拒绝";
  if (s.status === "cancelled") return "已取消";
  if (s.status === "expired") return "已过期";
  if (s.status === "ended") {
    if (s.endReason === "capture_failed") return "共享失败";
    if (s.endReason === "capture_stopped" || s.endReason === "host_stopped") return "对方已停止共享";
    if (s.endReason === "device_disconnected") return "设备已离线";
    return "已结束";
  }
  return s.status || "";
}
function modeLabel(s) { return s.grantedMode === "control" || s.requestedMode === "control" ? "远程控制" : "远程协助"; }
function modeShort(s) { return s.grantedMode === "control" ? "可控制" : "仅查看"; }
function isOutgoing(s) { return s.requesterDeviceId === state.remote.deviceId; }
function activePeer(s) { return isOutgoing(s) ? { name: s.targetNickname || "对方", device: s.targetDeviceName || "" } : { name: s.requesterNickname || "同事", device: s.requesterDeviceName || "" }; }
function chooseSource(id) { selectRemoteScreen(id); }
function reconnect() { connectRemote(); }
function stopShare() { stopHostSharing(); }
</script>

<template>
  <div class="page-view remote-page">
    <header class="page-head remote-head">
      <div>
        <p class="eyebrow">服务器中转 · 授权后连接</p>
        <h1 class="page-title">远程桌面</h1>
        <p class="page-desc">经对方同意后查看或控制其电脑。每次请求都要登录、选择设备并由对方逐次确认；服务器只负责中转画面与输入事件，不保存屏幕内容。</p>
      </div>
      <div class="remote-head-actions">
        <span class="remote-status-chip" :class="state.remote.status"><Wifi v-if="state.remote.connected" :size="14" /><WifiOff v-else :size="14" /> {{ state.remote.connected ? "中转已连接" : state.remote.status === "offline" ? "中转未连接" : "正在连接…" }}</span>
        <button v-if="!state.remote.connected" class="btn btn-ghost btn-sm" @click="reconnect"><RefreshCw :size="14" /> 重新连接</button>
      </div>
    </header>

    <section class="remote-trust">
      <span class="remote-trust-icon"><ShieldCheck :size="21" /></span>
      <div>
        <strong>先登录，再请求；对方同意才开始</strong>
        <p>请求由服务器转发给已登录的目标设备。对方可选择“仅查看”或“允许控制”，会话到期或任一方结束即停止；对方断开后授权立即失效。</p>
      </div>
      <span class="remote-trust-tag"><Lock :size="12" /> 逐次授权</span>
    </section>

    <section v-if="!state.remote.canShare" class="remote-browser-note panel">
      <AlertCircle :size="17" />
      <div><strong>{{ state.remote.isMobile ? "移动端只读模式" : "当前客户端可查看，但不能共享本机屏幕" }}</strong><p>你仍可请求查看他人的屏幕；{{ state.remote.isMobile ? "为保护设备，手机和平板不能发送鼠标键盘控制。" : "共享本机屏幕需要桌面客户端并授予屏幕录制权限。" }}</p></div>
    </section>
    <section v-if="incomingPending.length" class="remote-alert panel">
      <span class="remote-alert-dot"></span><span>有 {{ incomingPending.length }} 个远程请求等待你确认，请在弹窗中选择允许或拒绝。</span>
    </section>

    <div v-if="state.remote.error" class="remote-error panel"><AlertCircle :size="16" /><span>{{ state.remote.error }}</span></div>

    <section class="panel remote-block remote-local">
      <div class="remote-block-head">
        <div><h2><MonitorSmartphone :size="17" /> 本机共享设置</h2><p>{{ state.remote.canShare ? "其他同事请求时，经你确认后可查看这块屏幕。" : "当前客户端不能作为被控端共享屏幕。" }}</p></div>
        <span v-if="currentDevice" class="remote-online" :class="{ on: currentDevice.online }"><span></span>{{ currentDevice.online ? "在线" : "离线" }}</span>
      </div>
      <div v-if="currentDevice" class="remote-local-body">
        <div class="remote-local-device">
          <span class="remote-device-icon"><Monitor :size="23" /></span>
          <div>
            <h3>{{ currentDevice.name }} <span class="remote-tag me">本机</span></h3>
            <p>{{ platformLabel(currentDevice.platform) }}<template v-if="currentDevice.appVersion"> · LANLink {{ currentDevice.appVersion }}</template></p>
          </div>
        </div>
        <div class="remote-prefs">
          <label class="remote-pref" :class="{ disabled: !currentDevice.capable }">
            <input type="checkbox" :checked="currentDevice.allowAssist" :disabled="!currentDevice.capable" @change="togglePref('allowAssist', $event.target.checked)" />
            <span><strong>允许请求查看</strong><small>对方只能看到画面，不能操作鼠标键盘</small></span>
          </label>
          <label class="remote-pref" :class="{ disabled: !currentDevice.capable }">
            <input type="checkbox" :checked="currentDevice.allowControl" :disabled="!currentDevice.capable || currentDevice.platform !== 'win32'" @change="togglePref('allowControl', $event.target.checked)" />
            <span><strong>允许请求控制</strong><small>仍需你在每次弹窗中确认后才会生效</small></span>
          </label>
        </div>
      </div>
      <div v-else class="remote-waiting"><Loader2 :size="16" class="spin" /> 正在向服务器注册本机设备…</div>
    </section>

    <section v-if="state.remote.canShare" class="panel remote-block">
      <div class="remote-block-head">
        <div><h2><ScreenShare :size="17" /> 共享屏幕来源</h2><p>被请求时，将共享选中的这一块屏幕；可在请求到来前先选好。</p></div>
        <button class="btn btn-ghost btn-sm" :disabled="state.remote.sourcesLoading || state.remote.sharing" @click="loadRemoteSources()"><RefreshCw :size="14" :class="{ spin: state.remote.sourcesLoading }" /> 刷新</button>
      </div>
      <p v-if="state.remote.sharing" class="remote-sharing-note"><span class="remote-live-dot"></span> 正在共享屏幕，暂时不能切换来源。</p>
      <div v-if="state.remote.sources.length" class="remote-source-grid">
        <button v-for="(src, idx) in state.remote.sources" :key="src.id" class="remote-source-card" :class="{ selected: state.remote.selectedSourceId === src.id }" :disabled="state.remote.sharing" @click="chooseSource(src.id)">
          <img v-if="src.thumbnail" :src="src.thumbnail" alt="" />
          <span v-else class="remote-source-placeholder"><Monitor :size="28" /></span>
          <span class="remote-source-meta"><strong>{{ src.name || ("屏幕 " + (idx + 1)) }}</strong><small>{{ src.width }} × {{ src.height }}<template v-if="src.primary"> · 主屏幕</template></small></span>
          <span v-if="state.remote.selectedSourceId === src.id" class="remote-source-check"><Check :size="14" /></span>
        </button>
      </div>
      <div v-else class="remote-empty-line"><Loader2 v-if="state.remote.sourcesLoading" :size="16" class="spin" /><Monitor v-else :size="17" /><span>{{ state.remote.sourcesLoading ? "正在读取屏幕列表…" : "未发现可共享的屏幕" }}</span></div>
      <p v-if="state.remote.captureError" class="remote-inline-error">{{ state.remote.captureError }}</p>
    </section>

    <section v-if="activeOutgoing.length || activeHost.length" class="remote-active-wrap">
      <div class="remote-section-title"><h2>进行中的远程会话 <span>{{ activeCount }}</span></h2></div>
      <article v-for="s in activeOutgoing" :key="'out' + s.id" class="remote-session panel outgoing">
        <div class="remote-session-avatar"><MonitorSmartphone :size="23" /></div>
        <div class="remote-session-main">
          <h3>我正在{{ s.grantedMode === "control" ? "控制" : "查看" }} {{ s.targetNickname || "对方" }} 的电脑</h3>
          <p>{{ s.targetDeviceName || "桌面设备" }} · {{ s.grantedMode === "control" ? "已允许鼠标键盘控制" : "仅查看，不可操作" }}</p>
        </div>
        <div class="remote-session-actions">
          <button class="btn btn-primary btn-sm" @click="openRemoteControl(s.id)"><Play :size="14" /> 打开远程窗口</button>
          <button class="btn btn-ghost btn-sm danger" @click="endRemoteSession(s.id)"><Square :size="13" /> 结束</button>
        </div>
      </article>
      <article v-for="s in activeHost" :key="'host' + s.id" class="remote-session panel hosting">
        <div class="remote-session-avatar hosting"><ScreenShare :size="23" /></div>
        <div class="remote-session-main">
          <h3>{{ s.requesterNickname || "同事" }} 正在{{ s.grantedMode === "control" ? "控制" : "查看" }}你的屏幕</h3>
          <p>{{ s.requesterDeviceName || "对方设备" }} · {{ s.grantedMode === "control" ? "对方可操作鼠标键盘" : "仅查看" }} · {{ state.remote.sharing ? "正在共享屏幕" : "正在准备共享画面" }}</p>
        </div>
        <div class="remote-session-actions">
          <button class="btn btn-ghost btn-sm danger" @click="stopShare"><CircleStop :size="14" /> 停止共享</button>
        </div>
      </article>
    </section>

    <section v-if="outgoingPending.length" class="panel remote-block">
      <div class="remote-block-head"><div><h2><Clock :size="17" /> 等待对方确认</h2><p>请求会在 60 秒内过期；对方确认前不会开始传输屏幕。</p></div></div>
      <div class="remote-pending-list">
        <div v-for="p in outgoingPending" :key="p.id" class="remote-pending-row">
          <span class="remote-pending-icon"><Loader2 :size="16" class="spin" /></span>
          <div><strong>{{ p.targetNickname || "对方" }} · {{ p.targetDeviceName || "设备" }}</strong><p>{{ p.requestedMode === "control" ? "请求远程控制" : "请求远程协助（仅查看）" }}<template v-if="p.note"> · {{ p.note }}</template></p></div>
          <span class="remote-pending-time">{{ remaining(p) }} 秒</span>
          <button class="btn btn-ghost btn-sm danger" @click="cancelRemoteRequest(p.id)"><X :size="13" /> 取消请求</button>
        </div>
      </div>
    </section>

    <section class="panel remote-block">
      <div class="remote-block-head">
        <div><h2><UserCheck :size="17" /> 请求远程协助</h2><p>选择一个在线设备发起请求。对方会收到确认弹窗，只有同意后会话才会开始。</p></div>
        <span class="remote-count">{{ r.devices.length }} 台设备</span>
      </div>
      <div class="remote-note-row">
        <label for="remote-note"><KeyRound :size="14" /> 留言（可选）</label>
        <input id="remote-note" v-model="note" class="input" maxlength="200" placeholder="例如：请帮我看一下打印机的连接问题" :disabled="!state.remote.connected" />
      </div>
      <div v-if="myDevices.length" class="remote-device-group">
        <h3 class="remote-group-label">我的其他设备</h3>
        <div class="remote-device-grid">
          <article v-for="d in myDevices" :key="d.deviceId" class="remote-device-card">
            <div class="remote-device-top">
              <UserAvatar :user="userOf(d)" :size="36" />
              <div class="remote-device-name"><h4>{{ d.name }} <span class="remote-tag me">我的设备</span></h4><p>{{ platformLabel(d.platform) }}<template v-if="d.appVersion"> · v{{ d.appVersion }}</template></p></div>
              <span class="remote-online" :class="{ on: d.online }"><span></span>{{ d.online ? "在线" : "离线" }}</span>
            </div>
            <div class="remote-capabilities">
              <span :class="{ off: !d.capable }"><Monitor :size="12" /> {{ d.capable ? "可共享屏幕" : "不支持被控" }}</span>
              <span :class="{ off: !d.allowAssist }"><Eye :size="12" /> {{ d.allowAssist ? "可请求查看" : "查看已关闭" }}</span>
              <span :class="{ off: !d.allowControl || d.platform !== 'win32' }"><MousePointer2 :size="12" /> {{ d.platform !== 'win32' ? "仅支持查看" : d.allowControl ? "可请求控制" : "控制已关闭" }}</span>
            </div>
            <div class="remote-device-actions">
              <button class="btn btn-ghost btn-sm" :disabled="!canRequest(d) || !d.allowAssist || state.remote.requestBusy" @click="request(d, 'assist')"><Eye :size="14" /> 请求协助</button>
              <button v-if="canControlDevice(d)" class="btn btn-soft btn-sm" :disabled="!canRequest(d) || !d.allowControl || state.remote.requestBusy" @click="request(d, 'control')"><Hand :size="14" /> 请求控制</button>
            </div>
          </article>
        </div>
      </div>
      <div v-if="otherDevices.length" class="remote-device-group">
        <h3 class="remote-group-label">同事的电脑</h3>
        <div class="remote-device-grid">
          <article v-for="d in otherDevices" :key="d.deviceId" class="remote-device-card">
            <div class="remote-device-top">
              <UserAvatar :user="userOf(d)" :size="36" show-status :online="d.online" />
              <div class="remote-device-name"><h4>{{ d.nickname || d.username || "同事" }}</h4><p>{{ d.name }} · {{ platformLabel(d.platform) }}</p></div>
              <span class="remote-online" :class="{ on: d.online }"><span></span>{{ d.online ? "在线" : "离线" }}</span>
            </div>
            <div class="remote-capabilities">
              <span :class="{ off: !d.capable }"><Monitor :size="12" /> {{ d.capable ? "可共享屏幕" : "不支持被控" }}</span>
              <span :class="{ off: !d.allowAssist }"><Eye :size="12" /> {{ d.allowAssist ? "可请求查看" : "查看已关闭" }}</span>
              <span :class="{ off: !d.allowControl || d.platform !== 'win32' }"><MousePointer2 :size="12" /> {{ d.platform !== 'win32' ? "仅支持查看" : d.allowControl ? "可请求控制" : "控制已关闭" }}</span>
            </div>
            <div class="remote-device-actions">
              <button class="btn btn-ghost btn-sm" :disabled="!canRequest(d) || !d.allowAssist || state.remote.requestBusy" @click="request(d, 'assist')"><Eye :size="14" /> 请求协助</button>
              <button v-if="canControlDevice(d)" class="btn btn-soft btn-sm" :disabled="!canRequest(d) || !d.allowControl || state.remote.requestBusy" @click="request(d, 'control')"><Hand :size="14" /> 请求控制</button>
            </div>
          </article>
        </div>
      </div>
      <div v-if="!myDevices.length && !otherDevices.length" class="remote-empty">
        <span class="remote-empty-icon"><MonitorSmartphone :size="27" /></span>
        <h3>暂时没有其他可请求的设备</h3>
        <p>同事在桌面客户端登录并开启本机共享后，他们的设备会出现在这里。你也可以从“我的其他设备”选择另一台已登录的电脑。</p>
      </div>
    </section>

    <section class="panel remote-block">
      <div class="remote-block-head"><div><h2><Clock :size="17" /> 最近远程记录</h2><p>只保留最近的会话记录，服务器不保存屏幕画面。</p></div></div>
      <div v-if="r.history.length" class="remote-history">
        <div v-for="s in r.history" :key="'h' + s.id" class="remote-history-row">
          <span class="remote-history-icon" :class="s.status"><component :is="s.status === 'ended' ? MonitorSmartphone : X" :size="16" /></span>
          <div class="remote-history-main"><strong>{{ historyTitle(s) }} <span class="remote-tag">{{ modeLabel(s) }}</span></strong><p>{{ s.requesterDeviceName || "" }} → {{ s.targetDeviceName || "" }} · {{ when(s.endedAt || s.createdAt) }}</p></div>
          <span class="remote-history-status" :class="s.status">{{ historyStatus(s) }}</span>
        </div>
      </div>
      <div v-else class="remote-empty-line"><Clock :size="16" /><span>还没有远程会话记录</span></div>
    </section>
  </div>
</template>
