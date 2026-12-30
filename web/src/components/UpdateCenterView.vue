<script setup>
import { computed, watch } from "vue";
import { state, checkForUpdates, installUpdateLatest, cancelUpdate, openUpdateDownload, updateBridgeAvailable } from "../store/index.js";
import { ArrowUpCircle, Check, CircleAlert, Loader2, RefreshCw, ExternalLink, Download, HardDrive, ShieldCheck, Bell } from "lucide-vue-next";
const status = computed(() => state.update.status || {});
const notice = computed(() => state.update.notice || {});
const desktop = computed(() => updateBridgeAvailable());
const nativeShell = computed(() => !desktop.value && !!window.lanlinkDesktop && state.update.client === "native");
const admin = computed(() => !!state.me && state.me.role === "admin" && !desktop.value);
const serverOnClient = computed(() => admin.value && status.value.current && state.config.version && status.value.current !== state.config.version);
const current = computed(() => desktop.value ? status.value.current || state.config.version : admin.value ? state.config.version : status.value.current || "");
const latest = computed(() => notice.value.latest || status.value.latest || "");
const available = computed(() => desktop.value ? !!status.value.available : admin.value ? !!status.value.available || !!notice.value.available : state.update.loaded && (notice.value.available || !!release.value.available));
const release = computed(() => status.value.release || notice.value.release || {});
const busy = computed(() => status.value.busy || state.update.busy);
const progress = computed(() => status.value.job?.percent || 0);
const label = computed(() => ({ unsigned: "此构建未启用发布签名验证，请前往官方发布页手动安装。", "feed-unavailable": "暂时无法读取更新源，请稍后再试或前往发布页。", "not-packaged": "当前设备暂无对应安装包。", "manual-package": "此平台请前往发布页下载安装包手动更新。", "manual-client-archive": "Linux 桌面客户端为目录归档，不能只替换主程序；请下载并解压完整新版本。", "manual-install": "当前运行方式不支持自动替换，请从官方发布页下载新版本。", "same-origin": "请在运行服务端的电脑上通过本机地址登录管理后台更新。", unsupported: "请前往发布页，选择当前设备平台的安装包。" }[status.value.reason || notice.value.reason] || ""));
const manual = computed(() => status.value.manualUrl || notice.value.manualUrl || release.value.downloadUrl || release.value.releaseUrl || "");
watch(() => state.tab, (t) => { if (t === "update" && state.me) checkForUpdates(true); }, { immediate: true });
</script>
<template>
<section class="update-center">
<header class="update-center-head"><div class="update-center-title"><div class="update-icon"><ArrowUpCircle :size="28" /></div><div><h2>更新中心</h2><p>自动发现新版本。服务端、桌面端与网页端分别提示可用更新。</p></div></div><button class="btn btn-secondary" :disabled="busy" @click="checkForUpdates(true)"><RefreshCw :size="16" :class="{ spin: busy }" />检查更新</button></header>
<div v-if="state.update.error || status.reason === 'feed-unavailable'" class="update-alert error"><CircleAlert :size="18" /><span>{{ state.update.error || label }}</span></div>
<div v-if="available" class="update-hero available">
<div class="update-hero-icon"><ArrowUpCircle :size="30" /></div>
<div class="update-hero-copy"><span class="update-kicker">发现新版本</span><h3>LANLink {{ latest }}</h3><p>{{ current ? '当前 ' + current : (desktop ? '已切换服务器，不替换本机客户端' : '跟随当前服务器的发布通道') }}</p></div>
<div class="update-hero-actions"><button v-if="(desktop || admin) && status.canInstall" class="btn btn-primary update-install" :disabled="busy" @click="installUpdateLatest"><Download :size="16" />{{ busy ? '更新进行中' : '立即更新到最新版本' }}</button><button v-if="manual && !(desktop && current === latest)" class="btn" :class="desktop ? 'btn-secondary' : 'btn-primary'" @click="openUpdateDownload(manual)"><ExternalLink :size="16" />前往下载最新版</button></div>
<div v-if="!desktop && !admin" class="update-install-note"><ShieldCheck :size="15" />网页端仅提示版本，不自动更改浏览器中的程序。请使用官方桌面客户端或对应平台安装包。</div>
<div v-if="desktop && !status.canInstall" class="update-install-note"><ShieldCheck :size="15" /><span>{{ serverOnClient ? "当前只是连接其他服务器。请使用官方桌面客户端管理更新。" : label || status.error || "此安装方式不支持自动替换，请前往发布页手动更新。" }}</span></div>
</div>
<div v-else-if="state.update.loaded && status.loaded && !busy" class="update-hero current"><div class="update-hero-icon"><Check :size="29" /></div><div class="update-hero-copy"><span class="update-kicker">版本状态</span><h3>{{ latest && current === latest ? '已是最新版本' : 'LANLink ' + (current || '当前版本') }}</h3><p>{{ latest && latest !== current ? '最新版本 ' + latest : label || (desktop && current !== state.config.version ? '正在连接其他服务器，更新中心显示本机版本。' : '已检查官方发布通道。发现新版本后可在此选择更新。') }}</p></div></div>
<div v-else class="update-card update-empty"><Loader2 :size="22" :class="{ spin: !state.update.loaded }" /><p>{{ state.update.loaded ? "正在准备此客户端的发布信息…" : "正在检查版本…" }}</p></div>
<div v-if="status.job" class="update-card update-progress"><div class="update-progress-head"><Loader2 :size="18" class="spin" /><strong>{{ status.phase === 'downloading' ? '正在下载更新' : '正在准备安装' }}</strong><span>{{ progress }}%</span></div><div class="update-progress-track"><div :style="{ width: progress + '%' }"></div></div><div class="update-progress-text">{{ (status.job.logs || []).join(' → ') }} 下载后可取消，校验不通过不会运行安装包。</div><button v-if="status.canCancel" class="btn btn-secondary" @click="cancelUpdate">取消下载</button></div>
<div class="update-grid"><article class="update-card"><div class="update-card-title"><HardDrive :size="18" />当前设备</div><dl><div><dt>客户端</dt><dd>{{ desktop ? 'LANLink 桌面客户端' : nativeShell ? 'LANLink 原生客户端' : state.me?.role === 'admin' ? '服务端管理端' : '网页连接端' }}</dd></div><div><dt>本机版本</dt><dd>{{ current || state.config.version }}</dd></div><div><dt>最新版本</dt><dd>{{ latest || state.config.version }}</dd></div><div><dt>平台</dt><dd>{{ desktop ? (status.platform || window.lanlinkDesktop?.platform || "desktop") + " · " + status.arch : nativeShell ? (status.platform || window.lanlinkDesktop?.platform || 'native') : '浏览器' }}</dd></div></dl></article>
<article class="update-card"><div class="update-card-title"><ShieldCheck :size="18" />安装与验证</div><p v-if="desktop" class="update-card-copy">桌面客户端校验签名与摘要后，由独立安装器等待旧程序退出，再原子替换旧程序并重启。换用其他服务器时仅跟随该服务器的发布提示，不替换本机客户端。</p><p v-else class="update-card-copy">服务端请在运行它的电脑上打开本机管理后台（默认 http://127.0.0.1:3210）点击更新；服务端自动更新仅支持签名发布的 Windows / Linux 单文件版本。远程成员更新自己的客户端即可；手机与 macOS 自签名包请前往发布页，无法替您绕过系统安装确认。</p></article></div>
<article v-if="release.notes || notice.notes" class="update-card update-notes"><div class="update-card-title"><Bell :size="18" />LANLink {{ latest }} 发布说明</div><div class="update-notes-text">{{ release.notes || notice.notes }}</div><a v-if="manual" href="#" @click.prevent="openUpdateDownload(manual)">查看官方发布页 <ExternalLink :size="14" /></a><button v-else class="btn btn-secondary" @click="openUpdateDownload('https://github.com/lo6064200/lanlink/releases/latest')">前往官方发布页 <ExternalLink :size="14" /></button></article>
<footer class="update-footer"><span><Check :size="14" />在线通知不会自动强制安装；下载与安装由您确认。</span><span>{{ status.checkedAt ? '上次检查 ' + new Date(status.checkedAt).toLocaleString() : '' }}</span></footer>
</section>
</template>
