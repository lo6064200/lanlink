<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { state, closeProfile, updateMe, updatePreferences, changePassword, logoutAll, logoutOthers, toast } from "../store/index.js";
import { unlockAudio, playPing, ensureNotificationPermission, showDesktopNotification } from "../utils/notify.js";
import { X, UserRound, Bell, ShieldCheck, Camera, Trash2, Save, KeyRound, LogOut, MonitorSmartphone, Volume2, BellRing, Smartphone, Info, Loader2, Eye, EyeOff, Check, AlertCircle, Server } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";

const tab = ref(state.ui.profileTab || "profile");
watch(() => state.ui.profileTab, (v) => { if (v && v !== tab.value) tab.value = v; });
watch(tab, (v) => { state.ui.profileTab = v; });

const tabs = [
  { key: "profile", label: "个人资料", desc: "头像、昵称与签名", icon: UserRound },
  { key: "notify", label: "通知偏好", desc: "声音与桌面提醒", icon: Bell },
  { key: "security", label: "账号安全", desc: "密码与登录设备", icon: ShieldCheck },
];
const deviceName = localStorage.getItem("lanlink.device") || "当前设备";
const desktopBridge = typeof window !== "undefined" ? window.lanlinkDesktop : null;
const serverHost = typeof location !== "undefined" ? location.host : "";

/* ---------- Profile ---------- */
const profileForm = ref({ nickname: "", signature: "", avatar: "" });
const avatarBusy = ref(false);
const savingProfile = ref(false);
const avatarInput = ref(null);
function syncProfile() {
  profileForm.value = { nickname: state.me?.nickname || "", signature: state.me?.signature || "", avatar: state.me?.avatar || "" };
}
watch(() => [state.me?.id, state.me?.nickname, state.me?.signature, state.me?.avatar], syncProfile, { immediate: true });
const previewUser = computed(() => ({ ...(state.me || {}), avatar: profileForm.value.avatar, nickname: profileForm.value.nickname || state.me?.username || "我" }));
function pickAvatar() { avatarInput.value?.click(); }
function fileToDataUrl(file) { return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result || "")); r.onerror = () => reject(new Error("读取图片失败")); r.readAsDataURL(file); }); }
function loadImage(src) { return new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error("图片解析失败")); img.src = src; }); }
async function onAvatarChange(e) {
  const file = e.target.files && e.target.files[0]; e.target.value = "";
  if (!file) return;
  if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) { toast("仅支持 PNG、JPEG、WebP 或 GIF 图片", "error"); return; }
  if (file.size > 12 * 1024 * 1024) { toast("图片不能超过 12 MB", "error"); return; }
  avatarBusy.value = true;
  try {
    let data = await fileToDataUrl(file);
    if (data.length > 390000) {
      const img = await loadImage(data);
      const max = 256;
      const scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round((img.width || 1) * scale)); canvas.height = Math.max(1, Math.round((img.height || 1) * scale));
      const ctx = canvas.getContext("2d"); ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      data = canvas.toDataURL("image/jpeg", 0.86);
      if (data.length > 390000) data = canvas.toDataURL("image/jpeg", 0.62);
    }
    if (data.length > 390000) { toast("图片过大，压缩后仍超过头像大小限制，请选择更小的图片", "error"); return; }
    profileForm.value.avatar = data;
    toast("头像已更新，点击“保存资料”后生效", "info");
  } catch (err) { toast(err.message || "头像处理失败", "error"); }
  finally { avatarBusy.value = false; }
}
function clearAvatar() { profileForm.value.avatar = ""; }
async function saveProfile() {
  const nickname = profileForm.value.nickname.trim();
  if (!nickname) { toast("昵称不能为空", "error"); return; }
  savingProfile.value = true;
  try {
    await updateMe({ nickname, signature: profileForm.value.signature.trim(), avatar: profileForm.value.avatar });
    toast("个人资料已更新", "success");
  } catch (err) { toast(err.message || "保存个人资料失败", "error"); }
  finally { savingProfile.value = false; }
}

/* ---------- Notifications ---------- */
const notifyForm = ref({ notifySound: true, notifyDesktop: false });
const savingNotify = ref(false);
const permission = ref(typeof Notification !== "undefined" ? Notification.permission : "unsupported");
watch(() => state.me?.id, () => {
  if (!state.me) return;
  notifyForm.value.notifySound = !!state.me.notifySound;
  notifyForm.value.notifyDesktop = !!state.me.notifyDesktop;
}, { immediate: true });
function permissionLabel() { return { granted: "已授权浏览器通知", denied: "浏览器已拒绝通知（需在浏览器设置中开启）", default: "尚未请求浏览器通知权限", unsupported: "当前环境不支持浏览器通知" }[permission.value] || "未知"; }
async function enableDesktop() {
  const p = await ensureNotificationPermission(); permission.value = p;
  if (p === "granted") { notifyForm.value.notifyDesktop = true; toast("已授权桌面通知", "success"); }
  else if (p === "denied") toast("浏览器没有授予通知权限，请在浏览器设置中允许通知", "error");
  else if (p === "unsupported") toast("当前环境不支持桌面通知", "info");
}
function testSound() { unlockAudio(); playPing(); toast("已播放提示音", "info"); }
function testDesktop() {
  if (permission.value !== "granted") { toast("请先授权浏览器通知权限", "info"); return; }
  showDesktopNotification("邻语 LANLink · 测试通知", "通知功能正常，新消息到来时你会看到这样的提醒。");
  toast("已发送测试通知", "info");
}
async function saveNotify() {
  savingNotify.value = true;
  try {
    if (notifyForm.value.notifyDesktop && permission.value === "default") { const p = await ensureNotificationPermission(); permission.value = p; }
    await updatePreferences({ notifySound: !!notifyForm.value.notifySound, notifyDesktop: !!notifyForm.value.notifyDesktop });
    toast("通知偏好已保存", "success");
  } catch (err) { toast(err.message || "保存通知偏好失败", "error"); }
  finally { savingNotify.value = false; }
}

/* ---------- Security ---------- */
const pwd = ref({ oldPassword: "", newPassword: "", confirm: "" });
const showPwd = ref(false);
const savingPwd = ref(false);
async function submitPassword() {
  if (!pwd.value.oldPassword) { toast("请输入原密码", "error"); return; }
  if (pwd.value.newPassword.length < 6 || pwd.value.newPassword.length > 128) { toast("新密码需为 6–128 位", "error"); return; }
  if (pwd.value.newPassword !== pwd.value.confirm) { toast("两次输入的新密码不一致", "error"); return; }
  savingPwd.value = true;
  try {
    await changePassword(pwd.value.oldPassword, pwd.value.newPassword);
    pwd.value = { oldPassword: "", newPassword: "", confirm: "" };
    toast("密码已修改，其他设备的登录已退出", "success");
  } catch (err) { toast(err.message || "修改密码失败", "error"); }
  finally { savingPwd.value = false; }
}
async function doLogoutOthers() { if (window.confirm("确定让其他所有设备退出登录吗？当前设备会保持登录。")) await logoutOthers(); }
async function doLogoutAll() { if (window.confirm("确定退出所有登录设备吗？你需要重新登录才能继续使用。")) await logoutAll(); }
</script>

<template>
  <div class="profile-layer" @click.self="closeProfile">
    <section class="profile-dialog" role="dialog" aria-label="个人资料与设置">
      <header class="profile-head">
        <div class="profile-head-user">
          <UserAvatar :user="state.me" :size="44" show-status :online="state.wsStatus === 'connected'" />
          <div><h2>{{ state.me?.nickname || state.me?.username }}</h2><p>@{{ state.me?.username }} · {{ state.me?.title || (state.me?.role === "admin" ? "系统管理员" : "成员") }}</p></div>
        </div>
        <button class="icon-btn" type="button" title="关闭" aria-label="关闭个人设置" @click="closeProfile"><X :size="20" /></button>
      </header>

      <div class="profile-body">
        <nav class="profile-nav" aria-label="个人设置分类">
          <button v-for="t in tabs" :key="t.key" type="button" class="profile-nav-item" :class="{ active: tab === t.key }" @click="tab = t.key">
            <component :is="t.icon" :size="18" />
            <span><strong>{{ t.label }}</strong><small>{{ t.desc }}</small></span>
          </button>
        </nav>

        <div class="profile-content">
          <template v-if="tab === 'profile'">
            <h3 class="profile-section-title">个人资料</h3>
            <p class="profile-section-desc">这些信息会展示在通讯录、群聊和聊天窗口中。</p>
            <div class="avatar-editor">
              <UserAvatar :user="previewUser" :size="84" />
              <div class="avatar-editor-actions">
                <input ref="avatarInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden @change="onAvatarChange" />
                <button class="btn btn-ghost btn-sm" type="button" :disabled="avatarBusy" @click="pickAvatar"><Loader2 v-if="avatarBusy" :size="14" class="spin" /><Camera v-else :size="15" /> {{ profileForm.avatar ? "更换头像" : "上传头像" }}</button>
                <button v-if="profileForm.avatar" class="btn btn-ghost btn-sm danger" type="button" @click="clearAvatar"><Trash2 :size="14" /> 恢复默认</button>
                <p>支持 PNG、JPEG、WebP、GIF，大图会自动压缩到适合头像的尺寸。</p>
              </div>
            </div>
            <form class="profile-form" @submit.prevent="saveProfile">
              <label class="field-label">昵称</label>
              <input v-model="profileForm.nickname" class="input" maxlength="30" placeholder="输入你的昵称" />
              <label class="field-label">个性签名</label>
              <textarea v-model="profileForm.signature" class="input textarea" rows="3" maxlength="120" placeholder="用一句话介绍自己…"></textarea>
              <p class="field-hint">最多 120 个字符。</p>
              <div class="profile-form-footer"><button class="btn btn-primary" type="submit" :disabled="savingProfile"><Loader2 v-if="savingProfile" :size="15" class="spin" /><Save v-else :size="15" /> 保存资料</button></div>
            </form>
            <div class="profile-identity-note"><Info :size="15" /><span>你的用户名 <strong>@{{ state.me?.username }}</strong> 是唯一登录标识，暂不支持修改。</span></div>
          </template>

          <template v-else-if="tab === 'notify'">
            <h3 class="profile-section-title">通知偏好</h3>
            <p class="profile-section-desc">新消息到来时，用合适的方式提醒你。</p>
            <form class="profile-form" @submit.prevent="saveNotify">
              <label class="setting-toggle notify-toggle"><div><strong>新消息提示音</strong><p>收到新消息时播放一声轻柔的提示音。</p></div><span class="switch-wrap"><input v-model="notifyForm.notifySound" type="checkbox" /><span class="switch-track"></span></span></label>
              <label class="setting-toggle notify-toggle"><div><strong>桌面通知</strong><p>窗口不在前台时，通过系统或浏览器通知提醒你。</p></div><span class="switch-wrap"><input v-model="notifyForm.notifyDesktop" type="checkbox" /><span class="switch-track"></span></span></label>
              <div class="notify-permission-row">
                <span class="permission-badge" :class="permission"><BellRing :size="14" /> {{ permissionLabel() }}</span>
                <button class="btn btn-ghost btn-sm" type="button" @click="enableDesktop"><Bell :size="14" /> 授权桌面通知</button>
              </div>
              <div class="notify-test-row">
                <button class="btn btn-ghost btn-sm" type="button" @click="testSound"><Volume2 :size="15" /> 试听提示音</button>
                <button class="btn btn-ghost btn-sm" type="button" @click="testDesktop"><BellRing :size="15" /> 发送测试通知</button>
              </div>
              <div class="profile-form-footer"><button class="btn btn-primary" type="submit" :disabled="savingNotify"><Loader2 v-if="savingNotify" :size="15" class="spin" /><Save v-else :size="15" /> 保存通知设置</button></div>
            </form>
            <div class="profile-identity-note"><Info :size="15" /><span>桌面通知依赖浏览器或 Electron 的系统通知权限。若未收到通知，请检查系统通知设置或浏览器网站权限。</span></div>
          </template>

          <template v-else>
            <h3 class="profile-section-title">账号安全</h3>
            <p class="profile-section-desc">定期更换密码，并管理你登录过的设备。</p>
            <div v-if="state.me?.mustChangePassword" class="security-alert"><AlertCircle :size="17" /><span>你当前使用的是初始密码，请立即修改以保护账号安全。</span></div>
            <form class="profile-form" @submit.prevent="submitPassword">
              <label class="field-label">原密码</label>
              <input v-model="pwd.oldPassword" class="input" :type="showPwd ? 'text' : 'password'" autocomplete="current-password" placeholder="输入当前密码" />
              <label class="field-label">新密码</label>
              <div class="password-wrap"><input v-model="pwd.newPassword" class="input" :type="showPwd ? 'text' : 'password'" autocomplete="new-password" placeholder="6–128 位" /><button class="icon-btn small" type="button" :title="showPwd ? '隐藏密码' : '显示密码'" :aria-label="showPwd ? '隐藏密码' : '显示密码'" @click="showPwd = !showPwd"><EyeOff v-if="showPwd" :size="16" /><Eye v-else :size="16" /></button></div>
              <label class="field-label">确认新密码</label>
              <input v-model="pwd.confirm" class="input" :type="showPwd ? 'text' : 'password'" autocomplete="new-password" placeholder="再次输入新密码" />
              <div class="profile-form-footer"><button class="btn btn-primary" type="submit" :disabled="savingPwd"><Loader2 v-if="savingPwd" :size="15" class="spin" /><KeyRound v-else :size="15" /> 修改密码</button></div>
            </form>
            <div class="profile-divider"></div>
            <h4 class="profile-subtitle"><MonitorSmartphone :size="16" /> 登录设备管理</h4>
            <div class="device-card">
              <span class="device-icon"><Smartphone :size="19" /></span>
              <div><strong>{{ deviceName }}</strong><p>当前设备 · 正在使用</p></div>
              <span class="device-current"><Check :size="13" /> 当前设备</span>
            </div>
            <p class="field-hint">LANLink 支持手机、电脑等多个设备同时在线。退出其他设备不会影响当前设备；退出全部设备后需要重新登录。</p>
            <div class="device-actions">
              <button class="btn btn-ghost" type="button" @click="doLogoutOthers"><LogOut :size="15" /> 退出其他设备</button>
              <button class="btn btn-ghost danger" type="button" @click="doLogoutAll"><LogOut :size="15" /> 退出全部设备</button>
            </div>
            <template v-if="desktopBridge">
              <div class="profile-divider"></div>
              <h4 class="profile-subtitle"><Server :size="16" /> 桌面客户端</h4>
              <div class="device-card">
                <span class="device-icon"><Server :size="19" /></span>
                <div><strong>当前服务器</strong><p>{{ serverHost }}</p></div>
                <button class="btn btn-ghost btn-sm" type="button" @click="desktopBridge.openConnect()">切换服务器</button>
              </div>
            </template>
          </template>
        </div>
      </div>
    </section>
  </div>
</template>