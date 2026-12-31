<script setup>
import { onMounted, ref } from "vue";
import { state, loadMarketplace, setMyPluginEnabled, toast } from "../store/index.js";
import { Puzzle, ShieldCheck, RefreshCw, Loader2, Wrench, Sparkles, CheckCircle2, Power, PowerOff, Users } from "lucide-vue-next";

const busy = ref("");

onMounted(() => { loadMarketplace(); });

async function toggle(plugin) {
  if (busy.value) return;
  const enable = !plugin.installedForMe;
  busy.value = plugin.id;
  try {
    await setMyPluginEnabled(plugin.id, enable);
    toast(enable ? "已为我的 AI 助手启用「" + plugin.name + "」" : "已停用「" + plugin.name + "」", "success");
  } catch (err) { toast(err.message || "插件操作失败", "error"); }
  finally { busy.value = ""; }
}
</script>

<template>
  <div class="page-view plugin-market">
    <header class="page-head">
      <div>
        <p class="eyebrow">AI 能力扩展</p>
        <h1 class="page-title">插件市场</h1>
        <p class="page-desc">由管理员在服务器统一安装的插件会显示在这里。只为自己需要的技能启用即可，客户端不能自行上传或安装任意插件。启用后，你的 AI 助手和由你派发任务的电脑员工 Agent 都可以使用该能力。</p>
      </div>
      <div class="plugin-page-actions">
        <span class="plugin-stat-chip"><CheckCircle2 :size="14" /> 已启用 {{ state.plugins.enabledCount }} 个</span>
        <button class="btn btn-ghost" :disabled="state.plugins.loading" @click="loadMarketplace()">
          <RefreshCw :size="15" :class="{ spin: state.plugins.loading }" /> 刷新
        </button>
      </div>
    </header>

    <section class="plugin-trust" aria-label="服务端统一管理说明">
      <span class="plugin-trust-icon"><ShieldCheck :size="20" /></span>
      <div class="plugin-trust-copy">
        <strong>服务端统一管理，客户端保持一致</strong>
        <p>这里只展示服务器已经安装的插件。未出现在列表中的插件，客户端无法启用；管理员卸载后，所有成员的对应技能会立即失效。</p>
      </div>
      <span class="plugin-trust-tag">仅服务端已安装</span>
    </section>

    <div v-if="state.plugins.loading && !state.plugins.loaded" class="panel plugin-loading">
      <Loader2 :size="22" class="spin" />
      <span>正在读取服务器插件列表…</span>
    </div>

    <section v-else-if="!state.plugins.items.length" class="panel plugin-empty">
      <span class="plugin-empty-icon"><Puzzle :size="26" /></span>
      <h2>插件市场暂时为空</h2>
      <p>服务端管理员尚未安装任何插件。安装完成后，可用插件会自动出现在这里。</p>
      <button class="btn btn-ghost" :disabled="state.plugins.loading" @click="loadMarketplace()">
        <RefreshCw :size="15" :class="{ spin: state.plugins.loading }" /> 重新读取
      </button>
    </section>

    <div v-else class="plugin-grid">
      <article v-for="plugin in state.plugins.items" :key="plugin.id" class="plugin-card panel" :class="{ enabled: plugin.installedForMe }">
        <div class="plugin-card-top">
          <span class="plugin-icon"><component :is="plugin.kind === 'dsh' ? Wrench : Sparkles" :size="21" /></span>
          <div class="plugin-card-heading">
            <div class="plugin-card-titleline">
              <h2>{{ plugin.name }}</h2>
              <span class="plugin-version">v{{ plugin.version }}</span>
            </div>
            <div class="plugin-tags">
              <span class="plugin-tag kind">{{ plugin.size }}</span>
              <span class="plugin-tag">{{ plugin.category }}</span>
            </div>
          </div>
        </div>
        <p class="plugin-desc">{{ plugin.description || "暂无说明" }}</p>
        <p v-if="plugin.id === 'll-moli'" class="plugin-moli-note">专为 Agent 员工设计：员工会在绑定的电脑上用它搜索公开资料、阅读原文和学习内容，并在回答中附上来源。需要管理员先在服务端安装；你在本页启用后，由你发起的员工任务即可使用。</p>
        <div class="plugin-card-meta">
          <span><ShieldCheck :size="13" /> 服务器已安装</span>
          <span><Users :size="13" /> {{ plugin.userCount }} 人已启用</span>
        </div>
        <footer class="plugin-card-footer">
          <span class="plugin-status" :class="{ on: plugin.installedForMe }">
            <CheckCircle2 v-if="plugin.installedForMe" :size="14" />
            {{ plugin.installedForMe ? "已为我的 AI 助手启用" : "未启用" }}
          </span>
          <button
            class="btn plugin-toggle"
            :class="plugin.installedForMe ? 'btn-ghost danger' : 'btn-primary'"
            :disabled="!!busy || state.plugins.loading"
            @click="toggle(plugin)"
          >
            <Loader2 v-if="busy === plugin.id" :size="15" class="spin" />
            <component v-else :is="plugin.installedForMe ? PowerOff : Power" :size="15" />
            {{ plugin.installedForMe ? "停用" : "为我的 AI 启用" }}
          </button>
        </footer>
      </article>
    </div>
  </div>
</template>
