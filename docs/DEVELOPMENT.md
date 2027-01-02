# 开发指南

本指南面向想要修改、调试或自行打包 LANLink 的开发者。使用说明见 [README](../README.md)，接口见 [API.md](API.md)，架构见 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 环境

| 工具 | 本仓库验证版本 | 用途 |
| --- | --- | --- |
| Windows x64 | Windows 11 / Server 类环境 | 主开发/构建与已回归平台；另交叉构建 Linux/macOS 服务端与 Linux 客户端（未在目标系统实机启动） |
| Bun | 1.5.0 | 服务端、测试、Web 构建、单文件服务端编译 |
| Node.js | 26.13.1（22+ 可构建） | 构建/打包工具；Windows DSH 运行时使用归档内的 `node.exe`，Linux/macOS 使用各自目标平台的 `node`，用户无需另装 |
| DeepSeek Harness（仅重建内置归档时） | `@deepseek-ai/dsh` 0.3.0-rc.4 及其 sdk-minimal/搜索插件依赖 | **运行时已打进发布包**。只有从源码重建 `runtime/dsh-runtime.tar.gz` 时才需临时安装到开发机 node_modules（不要写成项目依赖或提交 lockfile）；见 [AI.md](AI.md) |

v1.7.0 的 Android、HarmonyOS、iOS、macOS 客户端仍是 `mobile/` 下的独立工程，不参与 `bun run build`，也不需要为了运行 Windows 服务端/客户端而安装移动 SDK。Android 用 JDK 21 + Android SDK 35 + Gradle 8.11.1；HarmonyOS 用 DevEco/hvigor 与 SDK 26.0.0；iOS 仅在 macOS 的 Xcode 中可编译；macOS zip 可用本机 bash 或 `scripts/build-macos-portable.py` 生成。Linux 完整 Electron 客户端与 Linux/macOS/HarmonyOS PC 服务端见 [LINUX.md](LINUX.md)；具体移动端版本、签名与限制见 [MOBILE.md](MOBILE.md)。

~~~powershell
git clone https://github.com/你的账号/lanlink.git
cd lanlink
bun install
~~~

- 依赖写在 `package.json`：依赖 Vue 3、lucide-vue-next，`devDependencies` 含 Electron、electron-builder、happy-dom。用户运行发布 exe 不需要安装 Node、Bun 或 DSH（AI 运行时已内置）。从源码重建内置 DSH 归档时，才需临时 `npm install --no-save @deepseek-ai/dsh@0.3.0-rc.4` 到开发机根 node_modules，再跑 `node scripts/build-dsh-runtime.mjs`；不要把它加入项目依赖或 lockfile（会带入数百个包且体积很大）。
- Electron 二进制由安装脚本下载。若 `node_modules/electron/dist/electron.exe` 缺失，运行 `node node_modules/electron/install.js`。
- 国内网络可在安装前设置 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`；打包脚本另支持 `ELECTRON_BUILDER_BINARIES_MIRROR`。

## 常用命令

在仓库根目录执行：

| 命令 | 作用 |
| --- | --- |
| `bun run web:build` | 把 `web/src` 编译成 `web/dist`（单入口 app.js + app.css） |
| `bun run web:embed` | 把 `web/dist` 转成 `server/src/embedded-web.mjs` |
| `bun run start` | 依次 web:build → web:embed → 用 Bun 运行源码服务器（默认 3210，自动开浏览器） |
| `bun run server` | 不重新构建，直接启动源码服务端；依赖现有 embedded-web.mjs |
| `bun run test` | 仅服务端 API/WS 自动化测试 |
| `bun run test:ui` | happy-dom 无浏览器 UI 冒烟（自动启动临时真实服务端） |
| `bun run test:all` | test + test:ui |
| `bun run test:ai-host` | 仅运行设备 AI 主机管理器测试（tests/ai-host.test.mjs） |
| `bun run test:client` | 用 Node mock 检查 Electron 主进程的安全来源与重启逻辑 |
| `node scripts/build-dsh-runtime.mjs` | 默认从开发机 node_modules 的 DSH 闭包生成 Windows `runtime/dsh-runtime.tar.gz` 与清单（约 150 MB）；`--target=<id> --modules=<目标 node_modules> --node=<目标 Node> --node-version=<版本>` 生成 `runtime/v17/<id>/` 目标归档 |
| `bun run runtime:verify` | 用真实内置 DSH 对本地 mock Messages API 验证图片块、联网工具声明、`reasoningEffort=max` 与回复收集 |
| `bun run build:server` | 默认生成 Windows embedded-frp.mjs，编译 `release/LANLink-Server.exe` 并把内置 DSH 归档追加到 exe（需先 web:embed 和 runtime 归档；frpc 由 build-server 自动嵌入）。`bun scripts/build-server.mjs --target=<id> --bun-runtime=<目标 Bun>` 生成对应 Linux/macOS 服务端 |
| `bun run build:client` | 用 electron-builder 打包 `release/LANLink-Client.exe`，并把 `runtime/dsh-runtime.tar.gz` 作为 extraResources 放进客户端 |
| `bun run build` | 依次 web:build、web:embed、build:server、build:client（Windows，不重新生成 DSH 归档）。v1.7.0 跨平台另用 `python scripts/build-linux-portable.py --arch both`、`python scripts/build-harmony-pc-server.py --arch arm64` 与各目标 `build-server.mjs --target=...` |

> `web/dist`、`server/src/embedded-web.mjs`、`server/src/embedded-frp.mjs`、`release` 与 `build-out` 是生成物，已在 `.gitignore` 中排除。源代码仓库不提交 exe；到 GitHub Releases 下载。若要修改 Web 界面，必须重新执行 `web:build` 与 `web:embed` 后再编译服务端 exe，否则 exe 仍提供旧的前端。

### 本地运行服务端

~~~powershell
bun run server/src/index.mjs --port 3210 --data-dir ./lanlink-data --no-open
~~~

或最简单地 `bun run start`。首次启动在指定目录创建 `lanlink.db`、`uploads/`，打印管理员 `admin / admin123`。开发时可用 `LANLINK_ADMIN_PASSWORD` 指定首次初始化密码。浏览器打开 `http://127.0.0.1:3210`。Linux/macOS 源码运行与各平台服务端的启动、systemd 示例和防火墙说明见 [LINUX.md](LINUX.md)。

端口被占用时换 `--port 3211`。用于局域网手机测试时监听 `0.0.0.0`（默认），并先用控制台打印的 LAN 地址访问。数据目录可随用随删（临时测试），不要删除正式数据。

### 前端开发说明

- 没有 Vite/Webpack 开发服务器，也没有热重载。改 `web/src/**` 后运行 `bun run web:build`，刷新浏览器即可；若要刷新已运行的服务端 exe，则还要 `web:embed` → `build:server` 并重启 exe。
- 入口 `web/src/main.js` 从 `vue/dist/vue.esm-bundler.js` 引入带运行时模板编译器的 Vue，挂载 `App.vue`；所有全局样式在 `web/src/styles.css`。组件不能带 `<style>` 块（`scripts/build-web.mjs` 会报错），样式统一写在 styles.css。
- `scripts/build-web.mjs` 是自定义的小型 Bun.build 插件：用 `@vue/compiler-sfc` 的 `parse / compileScript / compileTemplate` 编译每个 `.vue`，再把单个入口打包到 `web/dist/assets/app.js` 并生成 `index.html`。不用调整 Vite 配置。
- `web/src/store/index.js` 是 reactive 状态仓库（没有 Pinia、没有 Vue Router）：维护登录态、会话、消息、成员、好友、管理后台、通话状态，以及 v1.1.0 的 `state.ai`（AIStatus、本地主机、`runs` 按会话保存最近 AIRun）、`state.admin.ai`、WS `ai:update`/`ai:run` 处理与 AI 动作；v1.3.0 新增 `state.plugins` 与 `state.admin.plugins`；v1.4.0 新增 `state.remote`（设备、pending/active 会话、历史、连接状态、本机共享设置与屏幕来源）；v1.5.0 新增注册申请审核、员工 Agent 绑定/状态、公网接入状态与登录后桌面工作主机自动登记。页面组件只做展示与调用 store 动作。
- `web/src/ai.css` 是 AI 工作台、AI 聊天横幅和管理面板的专用样式（在 `main.js` 中紧跟 `styles.css` 引入）；v1.3.0 的插件界面使用 `web/src/plugins.css`；v1.4.0 的远程桌面使用 `web/src/remote.css`。`AiView.vue` / `AdminAiPanel.vue` 是 v1.1.0 新增；`PluginMarketplaceView.vue`（仅展示并启用服务器已安装插件）与 `AdminPluginsPanel.vue`（内置安装、上传、卸载、重装、删除）是 v1.3.0 新增；`RemoteDesktopView.vue`、`RemoteRequestDialog.vue`、`RemoteControlOverlay.vue`、`RemoteHostBanner.vue` 是 v1.4.0 新增；v1.5.0 新增 `AdminFrpPanel.vue`（公网接入），并在 `AdminView.vue`（注册方式、注册申请）、`AdminAiPanel.vue`（电脑员工 Agent）、`LoginView.vue`（待审核提示）及聊天/通讯录在线状态中接入。管理员上传时 `store.uploadAdminPlugin(file)` 先把 File 转成 ArrayBuffer 再 POST 原始字节并设置 `X-File-Name`，便于嵌入式 WebView 与测试 DOM 都能工作。
- `web/src/utils/http.js` 封装 token 存储（localStorage 的 `lanlink.token`）、Bearer 请求、错误 `ApiError`、文件 URL 与 XHR 上传进度。`utils/notify.js` 封装 AudioContext 提示音、浏览器 Notification 权限和桌面通知；`utils/format.js` 为时间、大小、文件类型与预览辅助。
- `web/src/components/` 主要文件：`Sidebar.vue`（导航、会话列表）、`ChatView.vue`（聊天布局、搜索、滚动、加载更多）、`MessageItem.vue`（各消息类型、回复、撤回）、`Composer.vue`（输入、表情、上传、录制、@）、`GroupInfoPanel.vue`、`ProfileDialog.vue`、`AdminView.vue`、`DirectoryView.vue`、`FriendsView.vue`、`NewChatDialog.vue`、`UserCardDialog.vue`、`CallOverlay.vue`、`VoiceBubble.vue`、`ImageLightbox.vue`、`FilePreviewDialog.vue` 等。
- 远程桌面前端（v1.4.0）：`RemoteDesktopView.vue` 展示本机共享设置、屏幕来源、待确认 / 进行中会话与历史；`RemoteRequestDialog.vue` 逐个确认请求；`RemoteControlOverlay.vue` 显示 canvas 帧并发送受授权的输入；`RemoteHostBanner.vue` 显示本机共享状态。`store/index.js` 单独连接 `/ws/remote?token=…`，用 `desktopCapturer` 来源和 `getDisplayMedia` 采集，约每 200 ms 生成 JPEG 二进制帧；输入仅发给 grantedMode=control 的会话。Electron main/preload 的权限、显示来源与 `client/remote-input.ps1` 调用见下文。v1.5.0 在登录后调用 `ensureDesktopAiHostEnrollment` 自动登记桌面工作主机；`AdminFrpPanel.vue` 仅管理员可见，保存/启停 frpc 并显示 `publicUrl`。
- 布局是桌面优先 + <860px 响应式侧栏；窄屏由 `App.vue` 的 `mobile-pane-open` 切换会话列表和主面板。修改 UI 时请同时检查 1440px 与手机宽度。
- 这里的运行时模板编译是“把 Vue 编译器放进前端 bundle”，生产包会较大（约 420 KB JS）；这是为了简化无 Vite 的构建流程，不是 JSON 接口的负担。

## 服务端源码地图

| 路径 | 看什么 |
| --- | --- |
| `server/src/index.mjs` | CLI 参数/环境变量、打印地址、打开浏览器、启动与退出 |
| `server/src/app.mjs` | 路由、auth、权限、DTO、消息广播、文件 Range、WebSocket（含 /ws/remote 升级分发）、通话信令、静态文件 |
| `server/src/db.mjs` | `openDatabase` / `closeDatabase`、schema、默认设置、初始 admin |
| `server/src/security.mjs` | `hashPassword` / `verifyPassword`（scrypt）、`newToken`、`hashToken`、`newId` |
| `server/src/util.mjs` | `HttpError`、输入校验、敏感词掩码、公开/管理设置读取 |
| `server/src/ai-service.mjs` | AiService：AIAgent 虚拟用户、API Key 策略、运行队列、内置/设备主机派发、DSH 会话记录、运行状态；v1.5.0 增加员工主机绑定与群 @ 接力 |
| `server/src/ai-vault.mjs` | API Key 的 AES-256-GCM 加密与解密（主密钥来自 `LANLINK_AI_SECRET` 或 `dataDir/ai-master.key`） |
| `server/src/plugins.mjs` | PluginService：服务端插件记录、内置安装、`.tgz` manifest 校验与解包、DSH patch 路径改写、成员启用表、运行上下文与 `plugins:update` 广播 |
| `server/src/remote-service.mjs` | RemoteService：设备注册/偏好、pending/active 会话状态机、授权与输入校验、JPEG 帧与输入中转、历史/超时/断线清理 |
| `server/src/frp-service.mjs` | FrpService：frp_config 读写、配置校验、frpc.toml 生成、frpc 启停/状态/日志、内置 frpc 延迟解压 |
| `server/src/embedded-frp.mjs` | 生成的 frpc gzip 嵌入模块（不要手改），由 scripts/embed-frp.mjs 按目标从 Windows `frpc.exe.gz` 或 Linux/macOS 的 `frpc-v0.72.1-<goos>-<goarch>.gz` 生成 |
| `shared/dsh-proc.mjs` | 用真实 Node 启动 DSH CLI、JSON-RPC initialize/session/resume/session/prompt/session/wait、事件解析、超时与工具锁定 patch；v1.3.0 先加载已启用插件的 patch，再加载最终安全 patch，追加可选提示词技能并建立插件 `node_modules` junction |
| `shared/ai-host.mjs` | Electron 设备 AI 主机：登记信息、连接 `/api/ai/hosts/ws`、串行执行 host:run、上报结果、重连；员工任务只派给绑定的主机 |
| `tests/v15.test.mjs` / `tests/frp.test.mjs` | v1.5.0 注册审核、员工绑定/群协作/接力，以及 FRP 配置与 frpc.toml/状态测试 |
| `shared/platform.mjs` / `tests/v17.test.mjs` | v1.7.0 跨平台目标表/产物名/CLI 映射；目标 DSH 归档、Linux/macOS 服务端 ELF/Mach-O 头与 LLDSH001 尾标及哈希检查 |
| `server/src/embedded-web.mjs` | 生成的嵌入资源表（base64 + size + sha256），不要手改 |

测试时 `createLanLinkServer({ port: 0, hostname: "127.0.0.1", dataDir, webDir, quiet: true })` 返回 `{ server, db, port, dataDir, uploadDir, stop, pluginService, aiService, remoteService, frpService, ... }`，用 `server.stop` 停止。HTTP 响应是 Bun 的 `Response`；路由通过 `add(method, pattern, handler, options)` 注册，处理函数拿到 `{ user, session, body, params, url, req }`。

**API 改动清单**：

1. 路由中用 `HttpError` 抛可读错误，返回带 `error.code`；保持 `docs/API.md` 的 DTO 表与接口一致。
2. 需要实时更新时，用 `sendToUser / sendToConversation / broadcast` 发送事件；客户端 `store/index.js` 的 `handleWsMessage` 要处理新事件。
3. 在有权限语义的地方同时加服务端校验（前端隐藏按钮不是安全边界）；补 `tests/api.test.mjs` 或用临时服务端口写测试。
4. 更新 `docs/API.md`、`docs/FEATURES.md`（若用户可见），必要时 `docs/ARCHITECTURE.md` 与 `docs/VERIFICATION.md`。

## 测试

~~~powershell
bun run test:all          # bun test tests（62 个测试）+ 26 步 UI 冒烟
bun run test:ai-host      # 只跑 3 个设备 AI 主机测试
bun run test:client       # first 与 saved 两个 Electron main mock 场景
bun run runtime:verify    # 真实内置 DSH + mock Messages API，含团队时钟与会议纪要插件
bun run build:server      # 验证打包（先确保已经 web:embed）
~~~

- `tests/api.test.mjs`：Bun test；每个测试使用临时目录和随机端口，覆盖认证、注册开关、部门、资料、会话、敏感词、群权限、撤回、搜索、文件 Range、好友、封禁、WebSocket、通话信令、群主转让等。新增 API 时优先在这里加一个独立测试。
- `tests/ui-smoke.mjs`：用 happy-dom 提供 DOM、用真实服务中心和生产 `web/dist/assets/app.js` 跑完整流程。它不是像素级渲染测试；布局 API 与 `confirm` 做了最小 stub。它捕获 `console.error` 并在失败时打印状态简表。修改 UI 后必须重新 `web:build` 再跑。
- `tests/ai.test.mjs`：4 个后端 AI 用例（管理员 AI 设置/Agent 人格、公司 Key、个人 BYOK、模拟设备主机 WS 的任务派发/结果/历史、换主机续作、运行失败、偏好等）。不连接真实 LLM；主机结果由测试通过 WebSocket 回传。
- `tests/plugins.test.mjs`（v1.3.0，7 个后端用例）：空市场与权限、内置 DSH 工具安装与 `plugins:update`、成员启用是否触发服务器主机约束、卸载清空启用/删除冲突/重装、上传提示词技能与运行上下文、重装与删除归档、归档/manifest/越界路径校验和拒绝原生 DSH bundle、自定义 DSH patch 绝对路径改写与依赖链接、缺失插件文件时启动前报 `DSH_PLUGIN_MISSING`、内置标识删除后仍禁止上传占用。上传夹具用 `Bun.Archive.write` 临时生成 `.tgz`，不依赖网络或真实 LLM；真实内置 DSH 的插件加载、工具注册与执行另由 `runtime:verify` 覆盖。
- `tests/remote.test.mjs`（v1.4.0，9 个后端用例）：`/api/remote/sessions` 与 `/ws/remote` 需要登录；设备注册、capable、跨用户设备 ID 占用与共享偏好门禁；拒绝 / 取消 / 过期与陈旧响应；仅查看会阻断输入但仍转发主机 JPEG 帧；控制模式转发清洗后的鼠标 / 键 / 文本输入并支持两个控制设备同时查看 / 控制同一主机；断线 / 登出清理会话与历史仅参与者可见。测试只使用 WebSocket 与 JPEG 文件头夹具，不启动真实 Electron 窗口或 Windows 输入注入。
- `tests/v15.test.mjs`（v1.5.0，4 个后端用例）：管理员切换 closed/approval/open 注册方式、审核通过后登录；管理员绑定主机为员工 Agent 并设置人格/技能，任务只发给绑定主机；管理员把员工加入群后 @ 触发、员工回复按 @ 接力；自动接力 8 条上限与新的真人消息重置。
 - `tests/frp.test.mjs`（v1.5.0，3 个后端用例）：FRP 配置校验、认证令牌只写不读且不回显、`frpc.toml` 生成与状态接口。真实 frps/frpc 公网连通性不在自动化范围内。
- `tests/v17.test.mjs`（v1.7.0，11 个用例，后 8 个仅在构建产物存在时运行）：目标名解析/产物与 frpc 命名；四个目标 DSH 归档的 sha256/大小、Node v26.13.1、DSH 0.3.0-rc.4 与 293 包清单；四个 Linux/macOS 服务端二进制头以及 LLDSH001 尾标偏移/长度/归档哈希。当前 Windows 主机未实际执行 Linux/macOS 产物。
- `tests/v18.test.mjs`（v1.8.0，4 个用例）：管理员定义职位、rank 与 canManage 的上下级权限；员工 thinking/text/tool 事件对上级可见并可随时派发；上级 @ 下级生效、同级/上级 @ 不触发；管理员通过模拟 npm 完成 DSH 检查、安装、激活与回滚。真实 npm 下载与真实升级运行时不在此自动化范围内。
- `tests/moli-update.test.mjs`（v1.11.0，7 个用例、212 条断言）：mock 官方 Release 验证解析/摘要/大小校验与固定官方下载 URL；仅管理员可检查/升级/回退；版本冲突、篡改失败不改状态；升级后服务器运行时、DB/插件版本与新主机按清单下载/校验并物化，重复任务复用缓存，旧主机缺能力明确失败；回退和回退文件损坏保护。真实公网升级未做（官方最新仍为 1.1.38）。
- `tests/moli.test.mjs`（v1.10.0，5 个用例）：管理员安装 `ll-moli` 后市场/源文件检查与用户启用前无主机功能；员工专用主机收到 `hostFeatures:["moli"]`/Moli 提示词但不收到服务器本地路径，停用后消失；AiHostManager 将随包 gzip 校验物化到用户数据目录并注入 patch；5 个目标哈希/平台白名单/篡改 gzip 拒绝。设置了 `LANLINK_MOLI_LIVE=1` 且本地有 Windows gzip 时，最后一个用例还会加载真实 @deepseek-ai/dsh-tools 工具并调用真实 Moli 抓取 example.com。
- `tests/ai-host.test.mjs`：3 个 Electron 端 AiHostManager 测试（凭据不泄漏、WebSocket 协议与串行任务、运行错误脱敏、4002 暂停/恢复、持久化等），用注入的 FakeWebSocket 与 runJob，不需要 Electron 窗口或真实 DSH。
- `scripts/verify-dsh-runtime.mjs`（v1.3.0）：用真实打包的 DSH 0.3.0-rc.4 安装并启用团队时钟（DSH 工具）与会议纪要（提示词技能），对本地 mock Messages API 检查 `lanlink_server_time` 工具声明、技能已在 system 中，并直接用绑定后的 `@deepseek-ai/dsh-tools` 执行有效/无效 IANA 时区输入；它不连接真实 LLM，也不声称模型会自动决定调用工具。
- UI 冒烟共 26 步（v1.11.0 在第 15 步增加 Moli 更新面板检查官方更新与「发现新版本」状态）：1–18 覆盖登录 / 改密 / IM / 群聊 / AI / 插件；19–20 用 mock Windows 桌面 bridge 验证远程页设备注册、屏幕来源选择、共享偏好、控制请求 / 同意 / 仅查看降级 / 拒绝、overlay 输入门禁、收起与结束、历史和 capture_failed；21 验证审核注册待审提示、管理员审核队列与通过后登录；22 验证管理员绑定员工 Agent 的名称、人格与技能；23 验证 FRP 配置保存、令牌不回显、公网地址与 frps 指南；24–25 验证职位等级分配、管理者查看员工 thinking/工作事件并在工作台派发任务；26 验证管理员在 DSH 升级面板检查、安装并回滚版本。v1.10.0 把内置目录断言改为 4 个并检查 Moli 卡片文案、市场未安装时不显示；仍不启动真实 Electron 窗口或屏幕采集。
- `scripts/verify-client-main.cjs`：将 `electron` 模块替换成 mock，检查首次连接局域网 HTTP 地址会保存服务器并 `app.relaunch`，再次启动时会带 `unsafely-treat-insecure-origin-as-secure` 并直接加载。它不启动真实 Electron 窗口。
- 受限的 CI / 沙箱无法启动 Chromium/Electron 时，不要把 happy-dom 结果表述为“真实浏览器测试”。真实窗口启动、录音/摄像头/WebRTC 与双机网络验证仍需在有桌面会话的 Windows 机器手动执行，并把结果补充到 [VERIFICATION.md](VERIFICATION.md)。

### 手工烟雾流程（建议版本发布前）

1. 用本地源码或 `LANLink-Server.exe` 启动服务端，然后用桌面浏览器访问 `http://127.0.0.1:3210`，管理员改初始密码。
2. 后台切换社区模式/开放注册和站点名，新建部门与 Alice、Bob 两个员工账号，确认第一次登录改密。
3. 在通讯录点击 Alice → 发消息，发送文本、表情、图片、文件、语音；在第二个浏览器会话用 Alice 登录验证实时消息、未读数、回复、撤回、搜索、置顶/免打扰。
4. 建三人群、修改群名与公告、全员禁言、单人禁言、设置群管理员、邀请/踢出/退出、查看成员在线状态与 @ 提及。
5. 验证好友申请/接受/拒绝/删除和“仅同群成员可加好友”；验证管理员封禁与解封。
6. 用 `LANLink-Client.exe` 连接 LAN IP（第一次自动重启）、发送文字，授予麦克风/摄像头/通知权限后打通一次语音/视频、录一条语音并收到桌面通知。浏览器 H5 仅验证可信 HTTPS 或 localhost 场景。
7. AI 助手：按 [AI.md](AI.md) 安装 DSH 并填写真实 API Key，管理后台创建两个不同人格的 Agent；普通成员在 AI 工作台输入问题并收到回复，确认管理员停用/启用、删除个人 Key、切换错的主机等错误路径；在两台设备登录确认对话记录存在；登记设备工作主机后选择它完成一次运行，再换主机测试 fallback。
8. 服务端插件：管理员在“服务端插件”安装团队时钟 / 会议纪要 / 文字润色，成员在“插件”标签只看得到这些已安装插件并可独立启停；上传一个 manifest 合规的提示词技能 `.tgz`，确认成员立即可见、管理员卸载后成员不可见、重装后需成员重新启用、卸载后才能彻底删除。检查普通成员没有任何上传或安装任意包的入口。真实 LLM 下若已配置 Key，可试用团队时钟工具；未执行真实模型调用时应在验证记录明确写“未验证”。
9. 远程桌面：在两台 Windows 桌面客户端（或同一台机器两个登录用户）打开“远程”，确认彼此设备在线；关闭 / 开启本机共享偏好，选择屏幕，发送请求协助与控制，验证拒绝、仅查看、允许控制、输入、结束、60 秒超时、断线和历史。确认浏览器 / 手机只能看到设备列表；检查只向可信的人授权，共享整块屏幕可能暴露隐私。
10. v1.5.0：管理后台把注册改为“管理员审核”，提交一条申请确认不会立刻有账号，审核通过后能登录；用桌面客户端登录确认自动登记主机，管理员在“电脑员工 Agent”绑定名称/人格/技能，群里 @ 员工确认只派到该电脑、离线时有提示、两名员工可按 @ 接力且不会超过 8 条；在“公网接入”填 frps 地址/token/remotePort 启动 frpc，并用公网地址从另一网络登录。无真实公网 frps 时只记录未验证。
 11. v1.6.0：在 Windows 上用源码或构建的客户端分别连接 LAN 的 `http://<ip>:3210` 与 FRP/HTTPS 公网地址；安装 Android APK、HarmonyOS HAP（先自行签名）、macOS zip（先解除 quarantine）与 Xcode 自签名的 iOS app，在原生连接页填地址并确认加载同一 Web UI。核对连接失败提示、重试/更换服务器、手机横竖屏、相机/麦克风权限、文件选择与通知；在真实设备上做 1:1 语音/视频、后台与弱网测试。没有 Mac、Xcode 或相应设备时如实记录未验证，不能把编译成功当成真机验证。
 12. v1.7.0：在有图形桌面的 Linux x64/arm64 解压客户端 tar.gz（保留权限与 chrome-sandbox 4755），运行 `./LANLink` 连接 LAN 与公网服务器并做登录/发消息/AI 主机登记；在 Linux（amd64/arm64）与 macOS（Intel/Apple Silicon）运行对应单文件服务端，核对 `--version`、`/api/health`、数据目录持久化、FRP 隧道和浏览器访问；在 HarmonyOS PC 的 Linux 兼容环境中解压 HarmonyOS PC arm64 包并运行 `start-lanlink.sh`。当前无这些系统/硬件，实际未验证；只在 Windows 上做结构、哈希、Windows 回归与版本检查，不能把它们写成实机通过。
 13. v1.8.0：管理员在「职位等级」建职位并分配给真人与员工，验证上级可查看/派发下级员工、同级和上级 @ 不触发；打开「员工工作」确认 thinking/工具事件实时出现并能派发新任务；在「DSH 升级」检查 npm latest、安装一个版本、观察运行中切换并回滚。所有客户端都能进入远程页请求查看，手机/平板只读且无控制入口；Linux 桌面主机只共享屏幕，Windows 主机才可授予控制并实际注入输入。未连接真实 npm/LLM 或未在目标系统实测的项必须标注未验证。
 14. 在 `docs/VERIFICATION.md` 记录日期、系统、通过的步骤和未通过的项。

## Electron 客户端

- `client/main.cjs`：BrowserWindow 创建（1400×900，最小 980×640）、菜单、IPC、权限、服务器地址 JSON；`client/preload.cjs` 用 contextBridge 暴露 `window.lanlinkDesktop`；`client/connect.html` 是首次连接表单（纯 HTML/CSS/JS，无 Node 依赖）。修改这些文件后运行 `bun run build:client`（Windows）；Linux 客户端用 `python scripts/build-linux-portable.py --arch both` 重新生成。两平台共用同一主进程/页面与 AI 主机管理器，远程桌面的 capability 仍仅 `win32`。
- 直接跑源码壳：设置好 Node/Electron 后运行 `node_modules/electron/dist/electron.exe .`（在当前目录）。若终端环境误设了 `ELECTRON_RUN_AS_NODE=1`，先清除它；否则 Electron 会把 `main.cjs` 当 Node 脚本执行。
- Electron 默认沙箱/上下文隔离开启，不要在前端页面引入 `require`。要调用系统能力，新增最小 IPC 并只在 `preload.cjs` 暴露所需方法。
- 客户端连接规则：`probeServer` 至少要求 `/api/health` 返回 `ok:true` 且 `name === "LANLink"`；HTTP/HTTPS 都可以，拒绝带用户名密码或非根路径的 URL；保存的是 origin。首次连接非 loopback 的 `http://` 地址会加入 Chromium 安全来源列表并 `app.relaunch` 一次，重启后生效。相关逻辑有 `bun run test:client` 的 Node mock 覆盖。
- 客户端安装包：Windows 是 electron-builder portable 目标，构建输出 `build-out`，脚本最后复制到 `release/LANLink-Client.exe`，`extraResources` 把 `runtime/dsh-runtime.tar.gz` 放到 `resources/dsh-runtime.tar.gz`（构建脚本会验证）；Linux 由 `scripts/build-linux-portable.py` 以 `client/`+`shared/` 的 app.asar、官方 Electron Linux zip 与 `runtime/v17/linux-<arch>/dsh-runtime.tar.gz` 合成的 tar.gz（内保留 chrome-sandbox setuid 4755、启动器与 .desktop）。v1.10.0 起 Windows extraResources、Linux tar 与 macOS zip 还必须在 `resources/moli/moli-runtime.gz` 放入与目标平台匹配的 Moli gzip，打包脚本会验证存在和字节一致。Windows 未签名会有 SmartScreen 提示；Linux/macOS 产物也未签名，公开前按 [SECURITY.md](../SECURITY.md) 说明签名边界。
- **AI 设备主机（v1.1.0）**：`main.cjs` 保持一个 `AiHostManager`，配置写入 userData/ai-hosts.json（token 不返回渲染进程），通过 `lanlink:ai-host-*` IPC 与 preload 暴露的 `window.lanlinkDesktop.aiHost*` 方法操作；`package.json` 的 `build.files` 包含 `shared/**/*`，打包后 `app.asar` 内可见 `shared/ai-host.mjs`、`shared/dsh-proc.mjs`。主机在 Electron 后台运行；v1.5.0 登录后自动登记本机，管理员可把它绑定为员工 Agent（员工任务只会派给绑定的那台电脑）；用户可选择让该设备承担普通 AI 任务；不要把它与会执行命令的 shell 工具混为一谈——我们的 `makeDshPatch` 已显式禁用所有终端/文件工具。
- **内置 DSH 运行时（v1.2.0）**：`shared/dsh-bundle.mjs` 实现归档查找/校验/解压/尾部追加，`shared/dsh-proc.mjs` 在 `runtime.command` 为空时调用它；服务端缓存 `dataDir/ai/homes/runtime/dsh-<sha12>`，客户端 `userData/ai-host/homes/runtime/`。`--patch` 除禁用 shell/文件/日志上传外，还插入联网搜索/网页读取插件。可手工以 `node node_modules/@deepseek-ai/dsh/lib/bin.js --profile sdk-minimal --patch <patch>` 试验；开发时也可用 `LANLINK_DSH_RUNTIME_DIR` 指向已解压运行时。发布构建必须先生成 runtime 归档；`runtime/build/` 是本地临时目录，不要提交。
- **远程桌面（v1.4.0）**：`client/remote-input.ps1` 是随客户端打包的 Windows PowerShell 输入辅助脚本；`main.cjs` 通过受信任来源 IPC 启动 / 控制它，使用 `desktopCapturer` / `setDisplayMediaRequestHandler` 只提供屏幕来源；`preload.cjs` 仅暴露受限的 `remoteDesktop` API。渲染进程的 `store.remote` 负责 `/ws/remote`、屏幕采集与 JPEG 帧、逐次授权 UI。修改后需运行 `bun run test:ui` / `test:client` 并重新 `build:client`。真实屏幕采集 / 输入注入 / 双机未由自动化覆盖，发布前按手工流程确认；v1.7.0 的 Linux 客户端不启用该能力，不能作为远程桌面控制端或被控端。

## 原生客户端（v1.6.0 引入，v1.12.1 重建）

- `mobile/android`：Gradle 工程（AGP 8.9.1、Gradle 8.11.1、applicationId/namespace `com.lanlink.mobile`，Java 源码 `MainActivity.java`，资源与 `assets/connect.html`）；命令 `gradle -p mobile/android --no-daemon --console=plain assembleDebug`，产物 `mobile/android/app/build/outputs/apk/debug/app-debug.apk`。
- `mobile/harmony`：ArkUI 工程（bundleName `com.lanlink.harmony`，versionCode 2000003、versionName 1.12.1，`entry/src/main/ets/`，连接页在 `resources/rawfile/connect.html`），用 DevEco/hvigor 构建；当前发布的是未签名 HAP。Android v1.12.1 的 versionCode 为 203 / versionName 1.12.1，HarmonyOS 为 2000003 / 1.12.1，macOS 与 iOS 工程版本也为 1.12.1。
- `mobile/ios`：`LANLink.xcodeproj` + `LanLink/` 三个 Swift 源文件/Info.plist；只有源码 zip，不含 IPA、证书、Asset Catalog。需在 Mac 的 Xcode 打开、选 Team（个人团队也可）与唯一 Bundle ID 后构建；Swift 工程在当前 Windows 环境未编译。
- `mobile/macos`：`main.cjs` / `preload.cjs` / `connect.html` / `package.json` 是精简 Electron 连接壳，不含 Windows 专用的 AI 主机与远程桌面 bridge；`build-macos.sh` 走原生 Mac 构建与 ad-hoc 签名路径。发布 zip 实际由 `scripts/build-macos-portable.py --arch both` 生成（重写 plist/ASAR 完整性、不加签名）。
- 四端都只负责连接页 → 保存 origin → 探测 `/api/health` → 加载同一 Web UI；页面交互与业务仍在 `web/src`。没有新增服务端路由，修改 Web UI 只需重新构建内嵌前端。移动/macOS 壳不会自动登记 AI 工作主机，也没有远程桌面的屏幕采集/输入注入能力。
- 统一构建/签名/真机检查表与失败恢复见 [MOBILE.md](MOBILE.md)。`docs/mobile-ci.yml` 只是工作流模板，未放入 `.github/workflows`，v1.6.0/v1.7.0 发布均未运行该 CI。v1.7.0 新增 Linux 完整 Electron 客户端以及 Linux/macOS/HarmonyOS PC 服务端，构建与平台边界见 [LINUX.md](LINUX.md)。

## 版本与发布

1. 同步版本号：`package.json` 的 `version` 和 `server/src/app.mjs` 的 `VERSION`（当前 1.12.1）；`scripts/build-server.mjs` 会读取 package.json 并自动生成 Windows 四段式文件版本，无需手改。原生端同步 Android `versionCode` 203 / `versionName` 1.12.1、HarmonyOS `versionCode` 2000003 / `versionName` 1.12.1、iOS `MARKETING_VERSION` 1.12.1 与 macOS 工程版本。文档里的版本/哈希按需更新。
2. 运行 `bun run test:all`、`bun run test:client` 与 `bun run runtime:verify`；先确保 `runtime/dsh-runtime.tar.gz`（Windows）与 `runtime/v17/<id>/dsh-runtime.tar.gz`（四个 Linux/macOS 目标）存在；`tests/v17.test.mjs` 会校验已构建产物。缺失目标依赖时按 [LINUX.md](LINUX.md) 第 6 节重建。跨平台构建会改写 gitignored 的 `server/src/embedded-frp.mjs`；在 Windows 重跑测试前先执行 `bun scripts/embed-frp.mjs`（默认 win32-x64）恢复默认嵌入目标，否则内嵌 frpc 测试会读到上一个交叉目标。
3. 构建 Windows：`bun run build`（v1.9.0 起需要设置 `LANLINK_UPDATE_SIGNING_KEY` 以生成内嵌更新公钥/helper；不设时创建者需先 `bun scripts/embed-update-config.mjs`），核对 `release/LANLink-Server.exe`、`release/LANLink-Client.exe` 的时间与 SHA-256；`bun run build` 会重新生成 `web/dist` 和 `embedded-web.mjs`。确认服务端尾部有 `LLDSH001` 归档、客户端资源有 `dsh-runtime.tar.gz` 与 `moli/moli-runtime.gz`（前先运行 `bun run fetch:moli`，各目标构建前 `scripts/embed-moli.mjs` 会嵌入对应 gzip）。构建跨平台：按 [LINUX.md](LINUX.md) 生成四个服务端（`--target` 与 `--bun-runtime`）、两个 Linux 客户端 tar.gz、HarmonyOS PC arm64 包；运行 `python scripts/build-macos-portable.py --arch both` 生成两个 macOS zip，重建 Android/HarmonyOS，并确认 `LANLink-iOS-1.12.1-source.zip`。先用 `bun scripts/build-update-feed.mjs` 生成签名 `release/update-manifest.json`，再把 14 个平台产物 + manifest 共 15 个文件写入 `release/SHA256SUMS.txt`（6 个服务端/兼容包、3 个桌面客户端（Windows + Linux x64/arm64）、2 个 macOS zip、Android APK、HarmonyOS HAP、iOS 源码 zip、update-manifest.json；按实际 release 文件）。跨平台构建后若需在 Windows 运行测试，先执行 `bun scripts/embed-frp.mjs --target=win32-x64` 与 `bun scripts/embed-moli.mjs --target=win32-x64` 恢复 Windows 嵌入目标。
4. 提交源码（不要提交生成物、.cache/.tools 或 lanlink-data），推送 `main` 和 tag（当前为 `v1.12.1`）。用 GitHub CLI 或带认证的 API 创建 Release，上传 `release` 下四个平台服务端与 HarmonyOS PC 包、`LANLink-Client.exe`、两个 Linux 客户端 tar.gz、`LANLink-macOS-1.12.1-{x64,arm64}.zip`、`LANLink-Android-1.12.1.apk`、`LANLink-HarmonyOS-1.12.1.hap`、`LANLink-iOS-1.12.1-source.zip`、`update-manifest.json` 与 `SHA256SUMS.txt`，例如：`gh release create v1.12.1 release/*.exe release/LANLink-Server-* release/LANLink-Client-Linux-*.tar.gz release/LANLink-macOS-1.12.1-*.zip release/LANLink-Android-1.12.1.apk release/LANLink-HarmonyOS-1.12.1.hap release/LANLink-iOS-1.12.1-source.zip release/update-manifest.json release/SHA256SUMS.txt --title "邻语 LANLink v1.12.1" --notes-file RELEASE_NOTES.md`。仓库当前未启用 GitHub Actions，发布由维护者在本地完成；`docs/mobile-ci.yml` 只是可选模板。**每次更新完成后都要提交并推送到 GitHub 仓库。**
5. 把实际验证结果写入 [VERIFICATION.md](VERIFICATION.md)，并在 Release Notes 写明 Windows/macOS/Linux 未签名、Android 调试签名、HarmonyOS 未签名、iOS 只有自签名源码而不含 IPA、Linux/macOS/HarmonyOS PC 未实机启动、HarmonyOS PC 包依赖 Linux 兼容环境而不是原生 HAP 等边界。

## Moli 智能浏览器构建与验证（v1.10.0；v1.11.0 更新）

- **源码**：`shared/moli-feature.mjs` 是唯一事实源，包含版本、5 个目标的 gzip/二进制 SHA-256、提示词、工具 ESM 源码与 `materializeMoliFeature()`。`scripts/fetch-moli.mjs` 用 Bun.Archive 读官方 zip/tar.gz，校验官方 archive SHA-256、官方解压后二进制和重新 gzip（level 9 确定性）的 SHA-256，写 `assets/moli/moli-<target>.gz`（gitignored，约 44–49 MB/个；许可证保留入库）。`bun run fetch:moli` 可带目标列表；`--from-dir` 可离线从已有官方归档重建。`scripts/embed-moli.mjs` 生成 gitignored `server/src/embedded-moli.mjs`，`build-server.mjs` 每目标编译前调用它；electron-builder extraResources 与 Linux/macOS 打包脚本将对应 gzip 放到客户端 `resources/moli/moli-runtime.gz`。
- **运行时**：服务端 `PluginService.ensureMoliRuntime()` 默认从内嵌 gzip（开发回退本地 assets）校验后写到 `<runtimeDir>/1.1.38/<target>/`；若 `MoliUpdater` 已切换版本，则从 `<runtimeDir>/moli-packages/<version>/` 取校验过的 gzip 并物化到 `<version>/<target>/`。员工主机 `shared/ai-host.mjs` 的 `_moliForJob()` 默认从 `moliGzipPath` 读，首次校验后物化到 `userData/ai-host/features/1.1.38/<target>/`；若服务器版本升级，则按 job 的 `moliRuntime` 清单从已认证服务器下载，校验后缓存于 `features/packages/<version>/<target>/` 并物化。`runDshJob` 只接受已校验存在的 `LANLINK_MOLI_BIN`，并在 `makeDshPatch` 之前加入插件 patch。工具源码通过真实 `@deepseek-ai/dsh-tools` 的 `defineTool` 注册 `moli_search`/`moli_fetch`；所有请求经子进程参数（非 shell 拼接），子进程环境白名单不含模型 Key。
- **验证**：先 `bun run fetch:moli`；`$env:LANLINK_MOLI_LIVE='1'; bun test tests/moli.test.mjs` 会运行真实 Windows Moli：加载物化插件、验证 `moli_fetch` 抓取 example.com 返回非空 markdown，并拒绝 file:// 与不支持的搜索引擎。其他平台只验证压缩包结构/哈希和交叉打包，未在真实 Linux/macOS 运行。`tests/moli-update.test.mjs` 用 mock Release 覆盖检查、官方摘要校验、升级/回退与主机下载，不访问真实更新源；普通测试不依赖外网。`MoliUpdater` 可在 `PluginService` 构造时由 `moliUpdate` 选项注入 mock fetch/校验器等。
- **更新状态与文件**：`<runtimeDir>/moli-update-state.json` 记录 current/previous/latest，`moli-packages/<version>/manifest.json` 与各 `<target>/moli-<target>.gz` 保存已校验包；`plugins.version` 与已安装 `package.json` 同步有效版本，重装不改更新状态。回退只保留一个上一版本；失败不切换。
- **发布注意**：跨目标构建会改写 gitignored `embedded-moli.mjs`（和 embedded-frp 等），在 Windows 重跑本地测试前用 `bun scripts/embed-moli.mjs`（默认 win32-x64）恢复；不要把 245 MB 的大资产强行放入 git，发布前运行 fetch 脚本或用已有 assets 重建。详细行为/安全边界见 [MOLI.md](MOLI.md)。
## 在线更新构建与验证（v1.9.0）

- 生成发布用内嵌公钥：`bun scripts/embed-update-config.mjs`（需要 `LANLINK_UPDATE_SIGNING_KEY` 环境变量指向发布私钥 JSON；写出 gitignored 的 `server/src/embedded-update-keys.mjs`）。
- helper：`LANLINK_UPDATE_SIGNING_KEY=<私钥路径> node scripts/build-update-helpers.mjs --target=win32-x64 --kind=all --embed=server/src/embedded-update-helpers.mjs`。`build:server` 与 `build:client` 会自动调用它；脚本复制 `updater/{go.mod,main.go,platform_windows.go,platform_unix.go}`，用 Go 1.27.5 交叉编译目标 helper 并 gzip 嵌入。Windows server/client helper 与 Linux 服务端 helper 可构建；macOS 不构建自动 helper，Linux 客户端无便携单文件可替换。
- 测试：`bun test tests/update-core.test.mjs tests/update.test.mjs tests/update-api.test.mjs`；真实 Windows helper 的 e2e 在本地 `.cache/v19-helper-test/`（仅开发验证），也可执行 `cd updater; go test ./...`。Linux helper 交叉编译后用 `file`/Go `probe` 确认格式，未在 Linux 运行。
- 发布清单：产物齐备并写好 release notes 后，`LANLINK_UPDATE_SIGNING_KEY=<私钥路径> node scripts/build-update-feed.mjs --key <私钥路径> --notes <notes-file>`。脚本读取 `release/` 下 6 个单文件目标（五个平台服务端 + Windows 便携客户端）与两个 macOS 客户端 zip，生成 `release/update-manifest.json` 并用固定公钥自检。随后把清单与 `SHA256SUMS.txt` 作为同一个 GitHub Release 的资产上传，默认更新 URL 为 `releases/latest/download/update-manifest.json`。
- 发布前必须确认私钥文件不在 git 追踪中（`.cache/` 与生成的 `embedded-update-*.mjs` 已忽略），且 Release 包含每个清单 URL 对应的同名资产；清单签名/版本/摘要不匹配时客户端会拒绝更新。

## 常见问题

- **`bun run start` 用的不是刚改的前端**：它先构建前端再启动，确认 `web:build` 成功；`bun run server` 不会构建；已编译 exe 需要重新 `build:server`。
- **Electron 一启动就退出**：确认未设置 `ELECTRON_RUN_AS_NODE`，并在有桌面会话、可创建窗口的环境中启动；受限 CI 可能因 Chromium 沙箱权限失败。
- **客户端连接地址后一直停在连接页**：先在服务器机访问 `/api/health`；检查服务端控制台监听的 LAN 地址、Windows/macOS/Linux 防火墙 TCP 3210、同一网段与端口。客户端自动重启一次是正常行为。
- **测试服务器残留**：测试各自用临时目录和随机端口；如进程异常退出，清理 `tmp` 或临时 lanlink-data 后重跑。不要杀掉占用的端口而不检查它是否是你自己的服务。
- **AI 提示“尚未配置可用的 AI 密钥”或运行时未找到**：先确认管理后台 AI 已启用且公司/个人 Key 已设置，并检查 DSH 命令/入口（`docs/AI.md` 的安装示例）。设备主机离线会等待或失败，重新上线主机、切换为服务器内置主机或减少并发即可。
- **API Key 改动不生效**：AI 设置通过 `ai:update` WS 或重新拉取 `/api/ai/status` 同步；偏好缺失时按另一类 Key 回退。主密钥 `LANLINK_AI_SECRET` 只在进程启动时读取，更换主密钥后旧密文无法解密，需要重新录入 API Key。
- **敏感词/上传大小改了不生效**：设置写数据库，新请求读取 `adminSettings`；确认管理员保存后 UI 刷新。修改默认值在 `server/src/db.mjs`，只影响新数据库。
- **依赖体积大**：Electron 与打包工具是开发依赖；服务器编译后仅依赖 Bun 的 `--compile` 产物与内嵌 Web。不要把 `node_modules` 提到生产运行。

## 相关文档

- [README](../README.md)：产品说明、安装与使用。
- [AI](AI.md)：AI 助手配置、DSH 运行时安装、设备主机与跨设备续作。
- [PLUGINS](PLUGINS.md)：服务端插件市场、管理员生命周期、上传 manifest 契约与信任边界。
- [REMOTE](REMOTE.md)：远程桌面授权流程、共享设置、协议、输入注入与安全边界。
- [AGENTS](AGENTS.md)：v1.5.0 注册审核、电脑员工 Agent、群内 @ 协作与公网 FRP 接入。
- [V18](V18.md)：v1.8.0 职位等级、员工工作透明、随时派发、DSH 升级与全端远程桌面。
- [UPDATE](UPDATE.md)：v1.9.0 签名在线更新清单、下载校验、独立 helper 替换/回滚、平台边界与发布验证。
- [LINUX](LINUX.md)：v1.7.0 Linux 客户端、Linux/macOS/HarmonyOS PC 服务端、frpc/目标 DSH 归档的跨平台构建与平台边界。
- [MOBILE](MOBILE.md)：macOS、Android、HarmonyOS 与 iOS 轻量原生客户端的连接、构建、签名与验证边界（v1.7.0 已重建）。
- [FEATURES](FEATURES.md)：功能范围与已知边界。
- [ARCHITECTURE](ARCHITECTURE.md)：模块、数据表、权限、实时与安全边界。
- [API](API.md)：HTTP 接口、DTO 与 WebSocket。
- [VERIFICATION](VERIFICATION.md)：本机可复现的验证记录和未验证范围。
- [CONTRIBUTING](../CONTRIBUTING.md)、[SECURITY](../SECURITY.md)。
