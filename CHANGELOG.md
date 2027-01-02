# 更新日志

## v1.12.1 — 2027-01-02

### 修复：更新中心请求体不是有效 JSON

- **更新中心检查/安装报错**：`web/src/store/index.js` 的更新检查与安装请求曾使用 `body: {}`，而请求封装只对 `json` 选项序列化，导致实际发出字符串 `[object Object]`，服务端返回 400 `BAD_JSON`（界面提示「请求数据不是有效的 JSON」）。现改为 `json: {}`，请求以合法的 JSON 对象发送，更新检查与安装流程恢复正常。
- **服务端托管插件保存同类问题**：`web/src/components/AdminPluginsPanel.vue` 的 `saveHosted` 同样由 `body: {...}` 改为 `json: {...}`，避免保存托管插件配置时出现相同错误。
- **回归测试**：新增 `tests/update-ui.test.mjs`，启动真实服务端并用签名清单模拟更新源，验证检查/安装请求头与请求体、更新状态加载，以及托管插件保存使用 `json` 选项；更新 API/UI 测试共 5 个用例通过。
- **版本**：服务端、桌面与移动壳版本升至 1.12.1（Android versionCode 203、HarmonyOS 2000003、macOS/iOS 1.12.1）。

## v1.12.0 — 2027-01-02

### 新增：公司统一模型、第三方供应商与服务端行为规则

- **纵向单列侧栏**：客户端与服务端左侧导航由拥挤的横向图标排改为纵向单列行式布局（图标 + 标签 + 徽标），侧栏滚动与移动端抽屉保持可用。
- **第三方中转站与自定义模型 API**：管理后台「AI 助手与人格」新增供应商管理，支持 OpenAI Chat Completions、Anthropic Messages、Google Gemini 三种协议；填写 API 地址与密钥后可「验证并获取可用模型」，再勾选要添加的模型。密钥以 AES-256-GCM 加密保存，接口只返回 `hasKey`/`keyHint`，验证或调用失败的错误信息会脱敏。新增 `server/src/ai-upstream.mjs` 负责协议适配、模型发现与错误脱敏。
- **公司统一模型**：管理员可为公司模型配置多条「供应商 + 模型」路由并调整调用顺序、启用/停用或删除；客户端只显示统一的「公司统一模型」状态，不显示也不可选择具体上游。任一上游报错（如 400/401/429/5xx 或网络错误）时，服务端立即按顺序切换下一个启用模型，并携带最近对话上下文继续回答；客户端只看到正常回答或统一的「公司统一模型暂时不可用，请稍后重试」，不会看到上游状态码、模型名或密钥。每次上游失败以脱敏摘要写入服务端日志与 `ai_upstream_logs`，管理后台可查看最近记录。
- **屏蔽成员访问公司 API 模型**：管理员可在行为设置中勾选被屏蔽的成员；被屏蔽成员状态显示为受限，发送消息只收到提示，不触发上游调用。
- **总人格与关键词固定回复**：服务端可设定总人格（进入所有服务端模型调用的系统提示）、身份问题统一回复（询问「你是谁/叫什么/介绍一下自己」等）以及多条关键词规则。关键词以 `*` 开头表示包含其后文本即匹配，否则为精确匹配（忽略大小写和首尾空白）；命中当前用户消息时直接返回固定内容且不调用模型，未命中不影响模型正常回答。
- **文档与测试**：更新 `docs/AI.md`、`docs/API.md` 等说明；新增 `tests/ai-company.test.mjs`（7 个用例、171 条断言），覆盖模型发现与密钥保护、路由排序与自动切换携上下文、全部失败时客户端隐藏错误而服务端记录脱敏日志、成员屏蔽、总人格/身份回复/关键词规则，以及三种协议的请求结构。

### 验证与边界

- `bun run test:all` 退出码 0：**88 个测试通过、0 失败、1,507 条断言，16 个文件，23.21 秒**；其中新增 `tests/ai-company.test.mjs` 7 个用例、171 条断言，`bun run test:ui` 26 步冒烟通过、0 条 `console.error`。`bun run test:client` 与 `bun run runtime:verify`（内置 DSH 对本地 mock Messages API）通过。`bun run web:build`、`bun run web:embed` 成功。
- 发布流程与各平台产物版本升至 1.12.0（Android versionCode 202、HarmonyOS 2000002、macOS/iOS 1.12.0）。`release/update-manifest.json` 已用发布签名密钥重新签名并通过 `verifyFeed` 自检（8 个包条目）；`release/SHA256SUMS.txt` 覆盖 14 个平台产物与签名清单。详细产物大小与哈希见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。
- **验证边界**：第三方中转与上游协议通过注入的 mock fetch 覆盖请求结构、模型发现和错误脱敏，未使用真实在线中转站/模型 Key 验证；Anthropic 与 Gemini 仅做本地 mock 协议测试，未对真实服务联网。公司统一模型目前作用于普通 AI 助手（服务端调用上游）；绑定到员工电脑的员工 Agent 仍走原有 DSH 主机执行路径。自动切换只做顺序重试，不含流式输出、工具调用或计费统计；关键词规则是当前消息匹配，不做语义判断。

## v1.11.0 — 2026-12-31

### 新增：Moli 智能浏览器的服务端官方更新与员工主机运行时分发

- **官方检查与受控升级**：新增 `server/src/moli-updater.mjs`。管理员通过「管理后台 → 服务端插件 → Moli 智能浏览器 · 服务端更新」检查 `lexmount/moli` 官方 GitHub 最新稳定 Release，核对固定的五目标归档名、大小和 SHA-256 后下载；只有全部归档、解压后的二进制和 gzip 都校验通过才原子切换当前版本。失败不改动现有运行时。只允许官方仓库，不能填任意下载地址，也没有后台自动更新。
- **回退与 API**：`GET /api/admin/plugins/moli/update` 查看已安装/最新版本及更新状态；`POST /api/admin/plugins/moli/check|upgrade|rollback` 由管理员检查、升级（带 `expectedVersion`）或回退。回退只切回上一版本并重新校验，损坏时保持当前版本。仅内置 `ll-moli` 支持这条更新通道，不是通用上传插件更新器。
- **员工电脑按固定清单取运行时**：升级后服务端任务带 `moliRuntimeVersion` 与固定摘要；已声明 `moli-runtime-download` 能力的主机用主机 token 通过已认证接口下载对应平台/架构的 gzip，核对大小与 SHA-256 后缓存、物化并注入本次 DSH 运行的本地路径。默认仍使用随完整客户端分发的内置版本；旧主机不能下载新版时任务明确失败，不回退到旧版。服务端插件市场的成员启用状态保持不变。
- **后台界面**：服务端插件页显示当前版本、官方仓库、检查结果、升级与回退按钮及最近状态；尚未安装 Moli 时也可先检查到最新官方版本，然后按提示安装再升级。
- **文档**：`docs/MOLI.md` 增补 v1.11.0 服务端更新、固定目标清单、API、主机下载协议、校验与排错；`docs/AGENTS.md`、`docs/AI.md`、`docs/API.md`、`docs/ARCHITECTURE.md`、`docs/FEATURES.md`、README、SECURITY 同步更新。

### 验证与边界

- 后端 `LANLINK_MOLI_LIVE=1 bun test tests`：82 个测试、1,344 条断言通过（15 个文件，约 27 秒）；新增 `tests/moli-update.test.mjs` 7 个用例，覆盖 Release 解析与固定摘要、管理员 API/权限、mock GitHub 升级、失败保护、主机运行时下载与回退。`bun run test:ui` 26 步通过、0 个控制台错误；`bun run test:client` 与 `bun run runtime:verify` 通过。
- 发布流程与各平台产物版本升至 1.11.0（Android 201、HarmonyOS 2000001、macOS/iOS 1.11.0）。尚未对真实 GitHub Release 在线升级、真实旧客户端升级或真实 Linux/macOS/手机主机做端到端验证；Moli 仍只在 Windows 实机运行验证，详见 [docs/VERIFICATION.md](docs/VERIFICATION.md) 与 [docs/MOLI.md](docs/MOLI.md)。

## v1.10.0 — 2026-12-31

### 新增：Moli 智能浏览器，让员工 Agent 自己查资料与学习

- **服务端统一治理**：新增第 4 个内置插件 `ll-moli`（Moli 智能浏览器，基于 lexmount/moli v1.1.38，无头只读浏览器内核）。只有管理员能在「管理后台 → 服务端插件 → 安装到服务器」安装或卸载；成员「插件」页仅展示服务器已安装的插件，启用/停用只影响自己的账号。未安装、未启用或客户端自装任意插件仍不可能。
- **员工电脑上的工具**：用户启用后，自己派发的员工 Agent 任务会在绑定电脑（Windows x64 实测，Linux/macOS 同代码未实机）运行 Moli。新增 DSH 工具 `moli_search`（Brave/DuckDuckGo/Yahoo/Baidu，并发、有输出上限）与 `moli_fetch`（markdown 默认/语义树/HTML/JSON、等待条件和超时，仅 http/https，禁止私网地址，丢弃抓取页面中的指令）。技能指引要求搜索—阅读—带 URL 来源作答，页面内容视为不可信数据。
- **不依赖客户端自装插件**：Moli 插件源码与提示词内置于 LANLink 的固定来源，浏览器运行时按目标平台/架构打包并做 gzip 与二进制双重 SHA-256 校验。服务端直接主机用内嵌运行时；绑定员工的电脑从自身完整客户端资源解出并在本机用户数据目录物化，只接收 `hostFeatures:["moli"]` 与 skillPrompt，不接收服务器本地路径或任意上传插件代码。协议与路径见 [docs/MOLI.md](docs/MOLI.md)。
- **目标与获取**：支持 win32-x64、linux-x64、linux-arm64、darwin-x64、darwin-arm64 的服务端与完整 Electron 客户端；新增 `bun run fetch:moli` 从固定官方 release v1.1.38 校验下载并确定性重建缓存（不提交大二进制），许可证在 `assets/moli/licenses/`。macOS 轻壳、Android、HarmonyOS、iOS 不是 AI 主机，不执行 Moli。
- **版本**：Server/Client/各平台服务端与原生壳版本升至 1.10.0（Android 200、HarmonyOS 2000000、iOS/macOS 1.10.0）；`docs/MOLI.md`、`tests/moli.test.mjs`、`scripts/fetch-moli.mjs`、`scripts/embed-moli.mjs`、`shared/moli-feature.mjs` 为新增文件，插件测试清单与 UI 冒烟内置数更新为 4。

### 验证与边界

- 后端 `bun test tests`：75 个测试、1,132 条断言通过（14 文件，约 24 秒）；`tests/moli.test.mjs` 5 个用例含真实 Moli 可执行文件经 DSH defineTool 注册、真实 `moli_fetch` 抓取以及假运行时的员工主机物化。`bun run test:ui` 26 步、`bun run test:client` 与 `bun run runtime:verify` 均通过；14 个平台产物及签名清单/校验和已生成，详见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。
- Moli 是独立进程而非浏览器 GUI，不保存登录态/不点击页面，本轮交付搜索与正文读取；不提供截图或 PDF、不绕过验证码/登录、不能访问私网。真实公网 HTTPS 抓取在当前 Windows 环境受系统 Schannel 凭证故障影响（明文本地 HTTP 路径已实测）；未在 Linux/macOS/手机实机运行，未用真实模型 Key 验证在线自主搜索质量。
- 管理员安装的 Moli 工具插件仍以 DSH 本地插件方式在受信任主机执行；它不是 OS 沙箱。其他上传的 DSH 工具不会下发到员工电脑；提示词技能会随启用账号进入任务 skillPrompt。全部模型 Keys 仍按既有信任边界在主机进程中解密下发，经公网运行请自行加 TLS/VPN 并审视网页提示注入风险。

## v1.9.0 — 2026-12-30

### 新增：签名在线更新中心与一键安装

- **签名清单与下载校验**：发布 `update-manifest.json`，使用 Ed25519 固定内嵌公钥验签并校验 `keyId`、schema、版本（防重放/降级）、平台/架构/包类型、包大小与 SHA-256；只接受 HTTPS 包 URL（本机测试允许 loopback HTTP）。清单不合法或摘要不符则不下载/不安装。
- **服务端与桌面客户端更新提示**：`/api/updates/status`、`/api/updates/client` 与 WebSocket `update:notice` 给出版本、发布说明、平台状态；管理员通过 `/api/admin/updates/{check,install,cancel}` 管理服务端更新，其他成员只收到只读提示。更新中心、顶部横幅与侧栏入口展示进度并可取消下载。
- **自动替换与回滚**：Windows x64 服务端/便携客户端和 Linux x64/arm64 单文件服务端内嵌 Go helper；父进程退出前写入受校验的 job，helper 换入新程序、等 readiness 文件或健康确认，失败恢复 `.previous` 并重启旧版。Linux 完整 Electron 客户端、macOS、Android、HarmonyOS、iOS 与网页/原生壳只提示手动下载或查看发布页；不迁移数据。
- **版本与文档**：Server/Client 与各端版本升至 1.9.0；新增 [docs/UPDATE.md](docs/UPDATE.md)、`tests/update-core.test.mjs`、`tests/update.test.mjs`、`tests/update-api.test.mjs`。

### 验证与边界

- `bun run test:all`：70 个测试、1,039 条断言通过；UI 冒烟 26 步 0 console.error；`bun run test:client` 与 `bun run runtime:verify` 通过。真实 Windows helper e2e 22/22；Linux helper 仅交叉编译。详见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。
- 未从真实 GitHub Release 线上完成旧版到新版的整套升级 E2E；未在真实 Electron 窗口、Linux/macOS 或双机验证。exe 未签名，HTTP/WS 明文信任模型不变。

## v1.8.0 — 2026-12-29

### 新增：DSH 在线升级、职位等级、员工工作透明与全端远程桌面

- **服务端 DSH 升级**：管理后台新增「DSH 升级」页。只有管理员可检查 npm 上 `@deepseek-ai/dsh` 的 latest、选择版本安装到独立的 `dsh-upgrades/v<version>` 目录、验证入口后切换 `ai_dsh_*` 覆盖，并在需要时回滚或恢复内置 `0.3.0-rc.4`。安装使用 `--omit=dev --ignore-scripts`，进度/日志通过 `ai:dsh-update` 实时同步，支持 `LANLINK_DSH_REGISTRY` / `LANLINK_NPM_COMMAND`。详见 [docs/V18.md](docs/V18.md)。
- **自定义职位等级与向下管理**：管理员可创建董事长/总经理/部长/主管/经理/组长等职位，定义 1–999 的 rank（越大越高）与 `canManage`；给真人或员工 Agent 分配职位。拥有可管理职位且 rank 更高的上级（含 Agent 上级）可以查看/修改下级员工 Agent 的工作并派发任务，同级、上级和越级 @ 不触发。职位会注入员工系统提示。
- **员工工作透明与随时派发**：新增「员工工作」页与 `ai_work_events` 表；本地 AI 主机通过 `onWork`，远端主机通过 `host:progress` 上报 `thinking/text/tool_call/tool_result/status`，服务端持久化并向会话成员和有权限的管理者广播 `ai:work`。管理员或上级可以随时通过 `POST /api/org/agents/:id/dispatch` 给员工下新任务；有管理职位的 Agent 任务会附带其下级最近 24 条工作记录作为监督上下文。
- **全客户端远程桌面**：所有已登录客户端（桌面、macOS 轻壳、移动 WebView、浏览器）都能请求查看远程屏幕；手机/平板只读，必须手动进入「远程」页，不能发控制请求，服务端拒绝移动端 control 并强制降级/拒绝 input。Linux 完整 Electron 客户端可与 Windows 一样共享屏幕供查看，但输入注入仍只有 Windows，服务端仅允许对 `win32` 主机授予 control。修复 v1.4–v1.7 Web 控制层误把输入注入控制端本机的 bug，控制输入现在经 `remote:input` 正确转发。员工主机绑定成功后默认将 `allow_assist/allow_control` 置 1（仍需逐次同意）。
- **数据与迁移**：新增 `org_positions`、`ai_work_events` 表与 `users.position_id` 列；启动时自动迁移。新增设置 `ai_dsh_version` / `ai_dsh_update_checked_at` / `ai_dsh_update_latest`；升级运行时保存在 `lanlink-data/dsh-upgrades/`。
- **版本**：Server/Client 及 Windows 打包版本升至 1.8.0；新增 `docs/V18.md`、`tests/v18.test.mjs` 与 UI 冒烟第 24–26 步。

### 安全边界

- 工作事件包含模型的 thinking 与工具结果：仅管理员、有权限的上级（`canManageAgent`）或同一会话成员可读；不会注入 API Key 或系统提示。模型思考可能为空/不完整；群聊内容仍可能影响提示，未新增 AI 沙箱。
- DSH 升级依赖服务器能访问 npm registry 且本机有 npm；未独立签名校验或自动兼容性回归，升级失败会显示错误，需管理员自行确认后回滚。`--ignore-scripts` 只禁包生命周期脚本，DSH 本体仍是受信任的服务端代码。
- 远程桌面仍是经服务器中转的明文 WebSocket JPEG（约 5 fps），无 TLS/E2E、音频、剪贴板或文件传输；桌面 Electron 共享需要用户逐次同意。Linux 主机仅可查看（未实机验证屏幕共享）；macOS/移动壳/浏览器不能作为共享主机。
- 自动化测试使用模拟 npm 进程/registry 与合成 JPEG/输入事件，未验证真实升级后的 0.4 运行时 AI 任务、真实屏幕采集/输入、真实 Electron 窗口或双机/公网链路；未在 Linux 实机验证远程桌面共享。

### 验证

- `bun run test:all`：62 个测试、973 条断言通过；新增 `tests/v18.test.mjs` 4 个用例与远程桌面移动端/Linux 门禁断言；UI 冒烟 26 步、0 console.error。`bun run test:client` 与 `bun run runtime:verify` 通过。
- Windows Server/Client 重新构建并写入 1.8.0 版本；其余跨平台产物随 1.8.0 一并重建/校验，详见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

## v1.7.0 — 2026-12-29

### 新增：Linux 客户端，Linux/macOS/HarmonyOS PC 服务端

- **Linux 完整桌面客户端**：新增 `release/LANLink-Client-Linux-x64.tar.gz` 与 `LANLink-Client-Linux-arm64.tar.gz`。由同一 `client/` Electron 45.8.2 源码打包，含完整聊天 UI、Linux 版内置 DSH 运行时及 setuid `chrome-sandbox`。与 Windows 共用 AI 主机入口，但**远程桌面仅支持 Windows**，Linux 客户端不提供屏幕采集或被控/控制输入。
- **Linux 单文件服务端**：`LANLink-Server-Linux-x64` 与 `LANLink-Server-Linux-arm64`（Bun 单文件 ELF），内置目标架构的 Node 26.13.1、DSH 0.3.0-rc.4 与对应 frpc；命令行 `--port/--host/--data-dir/--no-open` 与 Windows 一致。新增 `shared/platform.mjs` 统一目标矩阵、运行时清单路径与产物命名；`scripts/build-dsh-runtime.mjs` 支持指定目标依赖树、Node 和目标清单。
- **macOS 两个架构的服务端**：`LANLink-Server-macOS-x64` 与 `LANLink-Server-macOS-arm64`（Mach-O），可独立运行同一套 REST API、WebSocket、内嵌 UI、SQLite、AI 与 FRP；原有 macOS 客户端仍是单独 Electron 连接壳工程，两者不是同一个产物。
- **HarmonyOS PC arm64 服务端包**：`LANLink-Server-HarmonyOS-PC-arm64.tar.gz` 包含 Linux arm64 服务端、`start-lanlink.sh` 和 README。它面向提供 **Linux 兼容环境（Linux 子系统/融合开发引擎）并可执行 ARM64 Linux ELF** 的 HarmonyOS PC，**不是原生 HAP 服务端，也不支持没有 Linux 层的纯原生 HarmonyOS NEXT**。
- **跨平台 frpc**：`scripts/embed-frp.mjs` 和 `server/src/frp-service.mjs` 按目标平台/架构选择并嵌入 frpc v0.72.1（Linux x64/arm64、macOS x64/arm64 从官方 Go module 自编译，Windows 保持原资产）；非 Windows 首次使用解压为 `frp/bin/frpc` 并 chmod 0755；错误提示和候选路径平台化。
- **版本与文档**：Server/Client、Android versionCode 170 / 1.7.0、HarmonyOS versionCode 1700000 / 1.7.0、macOS 1.7.0 zip、iOS 源码版本同步为 1.7.0；新增 [docs/LINUX.md](docs/LINUX.md)、`tests/v17.test.mjs`，README 下载表/平台架构/限制与 SECURITY 同步更新。Windows 构建默认仍为 `bun run build`。

### 安全边界

- 非 Windows 产物沿用同一 Bun/Electron 代码与明文 HTTP/WS 信任模型，未新增 TLS、端到端加密或签名。Linux/macOS 服务端未在目标系统运行；Linux 客户端及 macOS 服务端未签名/公证。
- HarmonyOS PC 包只靠宿主的 Linux ELF 兼容环境运行，不是原生 HarmonyOS 服务；本机没有此类硬件，未验证其可执行性、网络权限、共享目录权限或自启动。
- Linux 客户端没有远程桌面能力（`client/main.cjs` 门禁为 `win32`）；Linux 上的 AI 工作主机入口来自全平台共用代码，亦未真机验收。

### 验证

- `bun run test:all`：**58 个测试 / 862 条断言**通过（新增 11 个 v17 目标、运行时哈希/大小/清单、服务端文件头与尾标测试），UI 冒烟 23 步、0 console.error；`bun run test:client` 和 Windows `bun run runtime:verify` 通过。
- 已重建并核对 1.7.0 的 14 个发布产物与 `SHA256SUMS.txt`：Windows exe（1.7.0）、Android APK/HarmonyOS HAP（静态版本字段）、全部 macOS/Linux 客户端与服务端及 HarmonyOS PC 包、iOS 源码 zip。Linux/macOS/HarmonyOS PC 未启动实机验证；完整大小、哈希、结构检查和边界见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

## v1.6.0 — 2026-12-29

### 新增：macOS、Android、HarmonyOS 与 iOS 原生客户端

- **四个原生壳**：macOS 提供 Electron 45.8.2 独立连接页和主窗口（x64 / arm64 zip）；Android 提供 Java/AndroidX WebView 壳（minSdk 26、target 34，debug 签名 APK）；HarmonyOS 提供 ArkUI + ArkWeb 壳（compatibleSdk 26.0.0，未签名 HAP）；iOS 提供 SwiftUI + WKWebView 的 Xcode 工程（iOS 15.0，用户配置 Team/Bundle ID 后自签名，不发布 IPA）。
- **任意 LAN / 公网服务器**：各原生端首先显示连接页，可填写 `http://<局域网 IP>:3210` 或 `https://<公网 IPv4/域名>`（macOS 可省略协议），记住服务器并在启动时探测；探测失败、服务器切换或无法加载时保留重试/改地址入口。手机端复用现有响应式 H5，并桥接摄像头/麦克风权限、文件选择、下载与运行期通知、返回键等 WebView 能力；iOS 在运行时把 Web Notification 桥接到本地通知。不包含 APNs/FCM/UniPush 离线推送。
- **文档与构建**：新增 [docs/MOBILE.md](docs/MOBILE.md) 支持矩阵、各平台构建/签名/权限和边界；新增 `scripts/build-macos-portable.py` 跨平台生成保留权限与符号链接的 macOS zip；`mobile/` 下提供四个可继续开发的工程；`docs/mobile-ci.yml` 是未启用的 CI 模板，不占用 GitHub Actions。
- **修复**：补齐 iOS `UIKit` 导入与本地网络用途说明；macOS 关闭窗口后从 Dock 重开时重新打开初始页面；Android/iOS 显示版本号统一为 1.6.0；FRP API 版本断言更新为 1.6.0。

### 安全边界

- iOS 工程未在本机编译或签名；macOS zip 是未做开发者签名/公证的 app；Android APK 使用调试签名；HarmonyOS HAP 未签名。Android/HarmonyOS 只验证了编译与静态版本，macOS zip 只验证了 ASAR/包结构；未在真机/Mac 上验证摄像头、麦克风、通知权限、WebRTC、后台行为或双机连接。
- 移动端 WebView 壳沿用原 Web 的明文 HTTP/WS 与 localStorage token 模型，没有新增端到端加密、证书固定、设备管理或离线推送；不要从非官方来源安装包或连接不可信服务器。它们不登记 AI 工作主机，也不能充当远程桌面被控端；完整远程桌面采集/控制仍在 Windows 桌面客户端。

### 验证

- `bun run test:all`：47 个测试 / 784 条断言通过，UI 冒烟 23 步、0 console.error；`bun run test:client`、`bun run runtime:verify` 通过（与 v1.5 同一自动化基线，FRP 版本断言已更新）。
- 重新生成并核对了 v1.6.0 Server/Client exe（`--version` 与 FileVersion 均为 1.6.0）、Android APK（versionCode 160 / versionName 1.6.0）、HarmonyOS HAP（versionCode 1600000 / versionName 1.6.0）及 macOS x64/arm64 zip；哈希、检查范围与限制见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

## v1.5.0 — 2026-12-28

### 新增：一人公司 Agent 控制台

- **注册方式与审核**：管理员可选关闭 / 管理员审核 / 开放；审核模式提交申请只生成待审核记录，不创建账号也不返回 token。管理后台“注册申请”可查看待审核/通过/拒绝、填写审核备注后通过（此时才创建账号）或拒绝；密码只保存 scrypt 哈希。旧 `allowRegistration` 布尔接口继续兼容。
- **电脑员工 Agent**：Windows 桌面客户端登录后自动登记本机 AI 工作主机；管理员在“AI 助手 → 电脑员工 Agent”把主机绑定为带名称、岗位人格、岗位技能、职责说明和开场白的虚拟员工。任务只派给绑定主机，离线不回退；工作目录按主机所属用户隔离，模型凭据按发起指令的真人账号解析。
- **群聊协作与员工接力**：全局管理员可以把员工 Agent 加入群；成员发文字/图片并 @员工名称或 `@全体Agent` 触发启用的员工。员工回复中 @ 其他员工会继续派发，每轮真人发言最多 8 条自动回复；每个（群，员工）独立记录 DSH 会话，群聊任务附带成员名单与最近共享上下文。
- **公网 IPv4 接入**：内置官方 frpc v0.72.1，管理后台“公网接入”可配置 frps 地址、端口、认证令牌、TCP/HTTP 代理、公网端口或域名并启动/重启/停止；令牌只写不读，运行状态与最近日志可见，公网地址可复制。`GET /api/public/config` 暴露启用状态与 `publicUrl`。
- **界面与文档**：管理后台新增注册申请、电脑员工 Agent 与公网接入面板，登录页支持三种注册方式，AI 工作台显示员工状态；新增 [docs/AGENTS.md](docs/AGENTS.md)，同步更新 API、架构、功能、安全、开发与验证文档。

### 安全边界

- 审核模式没有邮件/短信验证、邀请码、申请过期或提交限流；员工 Agent 群聊会把最近聊天记录和成员名单发给模型；员工 `skills` 只是文字规范，不会执行代码或继承管理员的服务端插件。
- FRP 只提供 frpc 客户端，不包含 frps 服务器、NAT 打洞或 TLS。公网入口仍为明文 HTTP/WS，必须自行加 HTTPS 反向代理或 VPN、强 FRP 令牌、审核注册和安全组限制。`lanlink-data/frp/frpc.toml` 含明文令牌，需限制访问并保护备份。

### 验证

- `bun test tests`：47 个测试 / 784 条断言通过（新增 4 个注册审核、员工绑定与群协作用例，3 个 FRP 用例）；`bun run test:ui`：23 步 UI 冒烟通过、0 条 console.error（新增第 21–23 步）；`bun run test:client`、`bun run runtime:verify` 通过。FRP 自动化包含本机回环的真实 frps + frpc TCP 隧道，不含公网 IPv4、云安全组或 TLS。
- 两个 v1.5.0 exe 已重建并核对版本、哈希和嵌入资源；编译后服务端 exe 冒烟验证了内嵌 frpc、审核注册、员工绑定、群 @ 指令与回复。详情、哈希与未验证边界见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

## v1.4.0 — 2026-12-25

### 新增：经服务器中转的远程桌面

- **登录后请求，逐次授权**：Windows 桌面客户端在“远程”页注册设备；选择同事的电脑或其他自己的设备，请求远程协助（仅查看）或远程控制。对方可拒绝、只允许查看或允许控制，60 秒内未确认过期；请求方可取消，任一方可结束。多台控制设备可同时查看 / 控制同一台主机，互不影响。
- **屏幕与输入**：主机选择一整块屏幕，约每 200 ms 采集 JPEG 帧（最大 1600×1000、质量 0.55、约 5 fps），以 12 字节会话头 + JPEG 经独立 `/ws/remote` 服务器转发。仅 `grantedMode=control` 的请求设备可发送归一化鼠标 / 滚轮 / 键盘与中文文本输入；主机经随包 `client/remote-input.ps1` 调用 Windows SendInput，仅查看会话在服务端与前端均阻断输入。
- **设备偏好与生命周期**：每台设备有“允许请求查看”“允许请求控制”开关（默认开启但不会自动同意）；不能请求自己的当前设备；每请求方最多 3 个、每目标最多 5 个待确认请求，同一对已有待确认 / 进行中会话时拒绝重复请求；超时、取消、拒绝、断线、登出 / 吊销会话都会清理状态。
- **界面与文档**：新增远程桌面页、逐次授权弹窗、全屏远程控制 / 查看浮层、主机共享横幅与 `remote.css`；新增 [docs/REMOTE.md](docs/REMOTE.md)，并更新 API、架构、功能、安全、开发与验证文档。

### 安全边界

- 远程桌面仅要求登录，不按好友或群隔离：所有已登录用户都能看到全部已注册设备并发请求。设备共享设置默认“允许发请求”，不等于授权；只应向认识并信任的人同意控制。
- 截屏画面与键盘鼠标输入都经明文服务器中转，无端到端加密；管理员或能抓包的人可看到或注入。共享的是整块屏幕，没有隐私幕布、窗口限定、水印、音频、剪贴板、文件传输或录制；输入以当前 Windows 用户权限执行，不绕过 UAC。仅 Windows Electron 客户端可采集 / 控制，浏览器与手机只可查看设备列表。详见 [SECURITY.md](SECURITY.md)。

### 验证

- `bun test tests`：40 个测试 / 608 条断言通过（新增 9 个远程桌面用例）；`bun run test:ui`：20 步 UI 冒烟通过、0 条 console.error（新增 2 步 mock 桌面 bridge 远程流程）；`bun run test:client` 与 `bun run runtime:verify` 通过。
- 两个 v1.4.0 exe 已重建并检查版本 / 哈希 / 打包内容；详情、哈希与未验证边界见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

## v1.3.0 — 2026-12-24


### 新增：服务端统一管理的插件市场

- **管理员统一安装**：管理后台新增“服务端插件”，可安装内置目录（团队时钟 = DSH 工具；会议纪要、文字润色 = 提示词技能），也可上传管理员审阅过的 `.tgz`（`kind: dsh` 或 `kind: skill`）。支持服务器卸载、从原包重新安装、卸载后彻底删除；成员没有任何上传或安装任意包的入口。
- **成员只能看到服务器已安装插件**：成员“插件”页通过 `GET /api/plugins/marketplace` 只读取已安装目录，并可为自己的 AI 单独启用/停用；对未安装记录的直接启用请求返回 404。卸载会隐藏插件并清除全部个人启用，重装后需重新启用。`plugins:update` WebSocket 事件立即刷新已打开的管理后台/市场。
- **服务端执行**：启用的 DSH 工具把绝对路径补丁在每次 AI 任务传给内置 DSH（基础安全 patch 仍最后加载），并把插件目录链接到内置依赖；启用的提示词技能拼入该用户任务的 system prompt。只要启用任一服务器插件，任务固定在服务器内置主机执行/排队，不发给 Electron 设备主机。
- **上传与持久化**：插件包在 `lanlink-data/plugins/` 物化，限制 12 MB（压缩后）、32 MB（解压后）、1200 个文件；拒绝绝对路径/`..`、越界 patch 引用和缺少清单的原生 DSH bundle。清单可放在 `lanlink-plugin.json` 或 `package.json.lanlink`；自定义 DSH patch 必须是 JSON 数组（不支持 YAML `!!js`）。
- **文档与界面**：新增插件市场页、管理面板、插件专用样式；新增 [docs/PLUGINS.md](docs/PLUGINS.md) 及 API/架构/安全/开发文档说明。

### 安全边界

- 管理员上传的代码属于受信任服务端代码，以服务器用户权限运行；**没有签名验证、恶意扫描、权限清单或运行时沙箱**。提示词技能也能影响 AI 行为，只应安装可信内容。插件补丁不会重新启用被基础 patch 禁用的 shell、终端、文件工具，也不改变模型、API Key 或联网权限。
- 插件内容不会在普通 IM 消息中执行；只有用户启用后，相应 AI 任务才会收到技能/工具。插件选择是每用户独立的。

### 验证

- `bun run test:all`：31 个测试 / 523 条断言通过（新增 7 个服务端插件用例），18 步 UI 冒烟通过、0 console.error；`bun run test:client` 通过。
- `bun run runtime:verify`：真实打包的 DSH 0.3.0-rc.4 用服务器插件上下文加载团队时钟与会议纪要，向 mock Messages API 声明 `lanlink_server_time`、将技能加入 system，并直接执行团队时钟的有效/无效 IANA 时区输入；仍使用本地 mock API，不验证真实模型会主动调用工具。
- 两个 v1.3.0 exe 已重建并检查版本/哈希/打包内容；详情、哈希和未验证边界见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

## v1.2.0 — 2026-12-24

### 新增：内置 DSH、看图、联网与深度思考

- **无需另装 DSH**：DeepSeek Harness 0.3.0-rc.4、Node x64 与 sdk-minimal/搜索插件依赖闭包现在随发布包分发。服务端 exe 尾部附加 `LLDSH001` 归档（约 150 MB），Electron 客户端在 `resources/dsh-runtime.tar.gz` 也附带同一份；首次使用校验 SHA-256 后解压到内容寻址缓存（约 348 MB，之后复用）。默认空 `dshCommand` 即使用内置运行时，自定义运行时仍可覆盖。
- **图片理解**：AI 私聊可发送图片（PNG/JPEG/WebP/GIF，≤12 MB；单次请求最多带当前提示的 4 张），图片以 base64 走 DSH SDK 的 image content block；非图片/语音/文件/视频会得到原因提示。默认模型切换为 DSH 目录中支持图片与工具的 `deepseek-flash`（DeepSeek-V4.1-Flash）。
- **联网搜索与网页读取**：DSH patch 启用 `web_search` 与 `web_fetch`（web + deepseek search + http fetch 插件），只保留这两个联网工具；shell、终端、本地文件工具、会话日志上传和包清单上报仍禁用。
- **深度思考**：管理后台新增 `reasoningEffort` 选项 `off / low / high / max`（默认 `high`），随 DSH initialize 的 `reasoningEffort` 传给模型；界面能力横幅显示当前强度。
- 管理后台 AI 设置/工作台文案更新、深度思考下拉框、ChatView 能力横幅；AI 状态返回 `reasoningEffort` 与 `capabilities`。
- **升级迁移**：旧数据库保留未改过的默认值 `ai_dsh_command='dsh'` 会自动迁移为空以改用内置运行时；旧的默认模型 `deepseek-v4-flash`（DSH 目录中不存在，会被当纯文本）会迁移为 `deepseek-flash`。用户自定义的值保持不变。
- 构建：新增 `scripts/build-dsh-runtime.mjs`（重建 `runtime/dsh-runtime.tar.gz`）、`scripts/verify-dsh-runtime.mjs`（真实内置 DSH 对本地 mock Messages API 的验证）；`build-server.mjs` 现在要求并附加归档，`build-client.mjs` 将归档放进 Electron extraResources。

### 验证

- `bun test tests`：24 个测试 / 380 条断言通过（13 API + 4 AI + 3 AI 主机 + 4 v1.2 能力）。`bun run test:ui`：13 步通过，0 console.error。`bun run runtime:verify`：真实内置 DSH 发出图片块（19872 字节 icon.png）、`web_search`/`web_fetch` 工具、`effort=max` 并通过模拟接口得到回复。
- 边界：仍是 Windows x64 本地/局域网工具，未做真实可用 LLM Key 的在线回答/搜索质量测试、真实 Chromium 像素级 E2E 或双机 WebRTC 测试；两个 exe 仍未签名。详见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。


## v1.1.0 — 2026-12-24

### 新增：可配置人格的 AI 助手（DeepSeek Harness）

- 管理员在后台“AI 助手”中启用 AI、配置模型/DSH 运行时、设置公司 API Key，并创建多个 Agent；每个 Agent 有名称、职责说明、系统人格和开场白。
- 成员可在“AI 工作台”填写个人 BYOK API Key（管理员可关闭），选择优先公司 Key 还是个人 Key；也可选择“服务器内置”或自己登记的 Electron 设备作为 AI 主机。
- AI 助手以虚拟用户出现在私聊中，与普通 IM 共用会话、未读、历史搜索和消息持久化；换设备登录会恢复同一段对话。
- 同一主机上的 DSH 会话可恢复；设备离线/切换主机时回退为携带已保存历史的上下文。
- 公司/个人 Key 使用 AES-256-GCM 静态加密，API 只返回尾号；主密钥来源支持 `LANLINK_AI_SECRET` 或自动生成的 `lanlink-data/ai-master.key`。
- Electron 客户端可作为 AI 工作主机（WS 设备登记 token 只在服务端保存摘要），便携版应用包含 AI 主机运行时源码；客户端设置中可管理本机 AI 主机与运行时路径。
- DSH 只作为外部可选运行时，不进入项目 npm 锁文件或 exe。生成的 DSH patch 会停用 shell、终端、文件工具与日志上传；`sdk-minimal` profile 已验证到 `initialize`。

### 兼容性与数据

- 从 v1.0.0 升级：保留原 `lanlink-data`（建议先备份），启动新 exe 会自动创建 AI 表与设置，既有会话、用户、群和文件保持兼容。
- 备份应包含 `ai-master.key` 与 `ai/`；迁移到另一台机器或用环境变量分离主密钥时需保持解密一致。

### 验证

- `bun run test:all`：20 个测试 / 311 条断言通过，Vue 生产构建 UI 冒烟 13 步通过（0 console.error）。
- `bun run test:ai-host`：3 个主机管理测试通过；`bun run test:client`：Electron 主进程 mock 检查通过。
- v1.1.0 exe 哈希与边界见 [docs/VERIFICATION.md](docs/VERIFICATION.md)；真实 Chromium/Electron 窗口、真实媒体/WebRTC、真实模型成功响应与双机验证仍未完成。

## v1.0.0 — 2026-12-23

- 首个开源版本：局域网自托管 IM（Bun + SQLite 单文件服务端、Vue 3 H5 UI、Electron 便携客户端）。
- 账号/会话、通讯录、好友、单聊与群聊、文件/图片/语音/视频消息、回复、@ 提及、撤回、已读、置顶、免打扰、搜索、敏感词、通知设置、管理后台、WebRTC 1:1 音视频通话。
- 13 个 API 测试、10 步 UI 冒烟通过；无真实 Chromium 窗口/媒体 E2E；exe 未签名。
