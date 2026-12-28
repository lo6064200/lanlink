<script setup>
import { reactive, ref, computed, watch, onMounted } from "vue";
import { state, login, register } from "../store/index.js";
import { MessageCircle, ShieldCheck, Wifi, Users, LockKeyhole, Eye, EyeOff, ArrowRight, Server, MonitorSmartphone, UserRound, Sparkles } from "lucide-vue-next";

const mode = ref("login");
const showPwd = ref(false);
const localError = ref("");
const loginForm = reactive({ username: "", password: "" });
const regForm = reactive({ username: "", nickname: "", password: "", confirm: "" });
const deviceName = ref("");
const regPending = ref(false);

function guessDevice() {
  const ua = navigator.userAgent || "";
  let os = "浏览器";
  if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS/i.test(ua)) os = "macOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad/i.test(ua)) os = "iOS";
  else if (/Linux/i.test(ua)) os = "Linux";
  const isElectron = /Electron/i.test(ua);
  return os + (isElectron ? " 客户端" : " 浏览器");
}
onMounted(() => {
  try { deviceName.value = localStorage.getItem("lanlink.device") || guessDevice(); } catch { deviceName.value = guessDevice(); }
});
const registrationMode = computed(() => state.config.registrationMode || (state.config.allowRegistration ? "open" : "closed"));
const canRegister = computed(() => registrationMode.value !== "closed" || !!state.config.allowRegistration);
const requiresApproval = computed(() => registrationMode.value === "approval");
const siteName = computed(() => state.config.siteName || "邻语 LANLink");
const isCommunity = computed(() => state.config.mode === "community");
const errText = computed(() => localError.value || state.loginError);

watch(mode, () => { localError.value = ""; state.loginError = ""; state.loginNotice = ""; regPending.value = false; });
watch([() => loginForm.username, () => loginForm.password], () => { if (localError.value) localError.value = ""; });

function saveDevice() { try { localStorage.setItem("lanlink.device", deviceName.value.trim()); } catch {} }
async function submitLogin() {
  localError.value = "";
  if (!loginForm.username.trim() || !loginForm.password) { localError.value = "请输入用户名和密码"; return; }
  saveDevice();
  await login(loginForm.username.trim(), loginForm.password, deviceName.value.trim() || guessDevice());
}
async function submitRegister() {
  localError.value = "";
  const username = regForm.username.trim();
  if (!/^[\p{L}\p{N}_]{2,24}$/u.test(username)) { localError.value = "用户名需为 2–24 位字母、数字、下划线或中文"; return; }
  if (regForm.password.length < 6) { localError.value = "密码至少需要 6 位"; return; }
  if (regForm.password !== regForm.confirm) { localError.value = "两次输入的密码不一致"; return; }
  saveDevice();
  const res = await register({ username, nickname: regForm.nickname.trim() || username, password: regForm.password, deviceName: deviceName.value.trim() || guessDevice() });
  if (res && res.pending) { regPending.value = true; regForm.password = ""; regForm.confirm = ""; }
}
function backToLogin() { mode.value = "login"; }
</script>

<template>
  <div class="login-page">
    <section class="login-hero">
      <div class="hero-glow one"></div>
      <div class="hero-glow two"></div>
      <div class="hero-brand">
        <div class="brand-mark big"><MessageCircle :size="28" /></div>
        <div>
          <div class="hero-name">{{ siteName }}</div>
          <div class="hero-kicker">LAN-BASED INSTANT MESSAGING</div>
        </div>
      </div>
      <div class="hero-copy">
        <span class="hero-pill"><Wifi :size="14" /> 局域网内，实时沟通</span>
        <h1>让每一次协作<br />近在咫尺。</h1>
        <p>无需外网、无需第三方云服务。消息、文件、音视频通话都在您的局域网内安全流转。</p>
      </div>
      <div class="hero-features">
        <div class="hero-feature"><div><Server :size="18" /></div><span><strong>数据自有</strong><small>服务部署在本地，消息与文件不出内网</small></span></div>
        <div class="hero-feature"><div><Users :size="18" /></div><span><strong>高效协作</strong><small>群聊、公告、@提醒与成员管理一应俱全</small></span></div>
        <div class="hero-feature"><div><ShieldCheck :size="18" /></div><span><strong>安心可控</strong><small>管理员统一管理成员、部门与敏感词</small></span></div>
      </div>
      <div class="hero-foot">© {{ new Date().getFullYear() }} {{ siteName }} · 私有局域网部署</div>
    </section>

    <section class="login-panel">
      <div class="login-card">
        <div class="login-badges">
          <span class="mode-badge" :class="state.config.mode"><Sparkles :size="12" /> {{ isCommunity ? "社区模式" : "企业模式" }}</span>
          <span class="login-version" v-if="state.config.version">v{{ state.config.version }}</span>
        </div>
        <div class="login-title">
          <h2>{{ mode === "login" ? "欢迎回来" : (requiresApproval ? "申请加入" : "创建你的账号") }}</h2>
          <p>{{ mode === "login" ? "登录后即可与你的同事实时沟通" : (requiresApproval ? "提交注册申请，管理员审核通过后即可登录" : "加入 " + siteName + "，开始局域网协作") }}</p>
        </div>

        <div v-if="canRegister" class="auth-tabs" role="tablist">
          <button :class="{ active: mode === 'login' }" @click="mode = 'login'" type="button" role="tab">登录</button>
          <button :class="{ active: mode === 'register' }" @click="mode = 'register'" type="button" role="tab">注册</button>
        </div>

        <div v-if="state.loginNotice && !regPending" class="form-note note-info">{{ state.loginNotice }}</div>
        <div v-if="errText" class="form-note note-error" role="alert">{{ errText }}</div>

        <div v-if="regPending" class="login-pending" role="status">
          <div class="form-note note-info">{{ state.loginNotice || "注册申请已提交，请等待管理员审核通过后再登录" }}</div>
          <button class="btn btn-primary auth-submit" type="button" @click="backToLogin">返回登录</button>
        </div>
        <form v-else-if="mode === 'login'" class="auth-form" @submit.prevent="submitLogin">
          <label class="field-label" for="login-username">用户名</label>
          <div class="input-with-icon">
            <UserRound :size="17" />
            <input id="login-username" v-model="loginForm.username" autocomplete="username" placeholder="请输入用户名" autofocus />
          </div>
          <label class="field-label" for="login-password">密码</label>
          <div class="input-with-icon">
            <LockKeyhole :size="17" />
            <input id="login-password" v-model="loginForm.password" :type="showPwd ? 'text' : 'password'" autocomplete="current-password" placeholder="请输入密码" />
            <button type="button" class="pwd-toggle" :aria-label="showPwd ? '隐藏密码' : '显示密码'" @click="showPwd = !showPwd"><EyeOff v-if="showPwd" :size="17" /><Eye v-else :size="17" /></button>
          </div>
          <label class="field-label" for="device-name">设备名称 <span class="field-hint">多设备登录时便于区分</span></label>
          <div class="input-with-icon">
            <MonitorSmartphone :size="17" />
            <input id="device-name" v-model="deviceName" maxlength="50" placeholder="例如：办公室电脑" />
          </div>
          <button class="btn btn-primary auth-submit" type="submit" :disabled="state.loginBusy">
            <span v-if="state.loginBusy" class="btn-spinner"></span>
            {{ state.loginBusy ? "正在登录…" : "登录" }}
            <ArrowRight v-if="!state.loginBusy" :size="17" />
          </button>
        </form>

        <form v-else class="auth-form" @submit.prevent="submitRegister">
          <label class="field-label" for="reg-username">用户名</label>
          <div class="input-with-icon">
            <UserRound :size="17" />
            <input id="reg-username" v-model="regForm.username" autocomplete="username" placeholder="2–24 位字母、数字、下划线或中文" autofocus />
          </div>
          <label class="field-label" for="reg-nickname">昵称 <span class="field-hint">选填</span></label>
          <div class="input-with-icon">
            <Sparkles :size="17" />
            <input id="reg-nickname" v-model="regForm.nickname" maxlength="30" placeholder="大家怎么称呼你？" />
          </div>
          <div class="field-grid">
            <div>
              <label class="field-label" for="reg-password">密码</label>
              <div class="input-with-icon">
                <LockKeyhole :size="17" />
                <input id="reg-password" v-model="regForm.password" :type="showPwd ? 'text' : 'password'" autocomplete="new-password" placeholder="至少 6 位" />
              </div>
            </div>
            <div>
              <label class="field-label" for="reg-confirm">确认密码</label>
              <div class="input-with-icon">
                <LockKeyhole :size="17" />
                <input id="reg-confirm" v-model="regForm.confirm" :type="showPwd ? 'text' : 'password'" autocomplete="new-password" placeholder="再次输入密码" />
              </div>
            </div>
          </div>
          <label class="check-line"><input type="checkbox" v-model="showPwd" /> 显示密码</label>
          <button class="btn btn-primary auth-submit" type="submit" :disabled="state.loginBusy">
            <span v-if="state.loginBusy" class="btn-spinner"></span>
            {{ state.loginBusy ? "正在提交…" : (requiresApproval ? "提交注册申请" : "注册并进入") }}
            <ArrowRight v-if="!state.loginBusy" :size="17" />
          </button>
        </form>

        <div v-if="!canRegister" class="login-closed">
          <LockKeyhole :size="14" />
          <span>当前未开放自由注册，请联系管理员创建账号或开启审核/开放注册</span>
        </div>
        <p class="login-tip">连接同一局域网即可使用 · 所有消息数据保存在本地服务器</p>
      </div>
    </section>
  </div>
</template>
