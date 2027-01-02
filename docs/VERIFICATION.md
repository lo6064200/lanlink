# 邻语 LANLink 验证记录

## v1.12.1 — 当前版本（2027-01-02）

验证目录：`E:\dsh model\lanlink`；构建/测试主机 Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2。本机没有 Linux、macOS、HarmonyOS PC、手机真机或 Mac/Xcode，也没有可用的真实在线模型 Key 或第三方中转站账号。

### 结论（2027-01-02）

- **修复更新中心「请求数据不是有效的 JSON」**：根因是 `web/src/store/index.js` 的更新检查与安装请求使用 `body: {}`，而 `web/src/utils/http.js` 只对 `json` 选项执行 `JSON.stringify` 并设置 `Content-Type`；`body` 被 fetch 转成字符串 `[object Object]`，服务端 JSON 解析失败返回 400 `BAD_JSON`。三处更新请求已改为 `json: {}`。同时修复 `web/src/components/AdminPluginsPanel.vue` 的 `saveHosted` 同类 `body` → `json` 问题。
- **回归测试**：新增 `tests/update-ui.test.mjs`（3 个用例、14 条断言），导入真实 `web/src/store/index.js`，启动真实 `createLanLinkServer` 并用签名清单模拟更新源，验证检查请求为 `Content-Type: application/json` 且请求体为 `"{}"`、`state.update.status.loaded` 为真、安装请求是合法 JSON（服务端拒绝原因不是 `BAD_JSON`），以及托管插件保存使用 `json` 选项。`bun test tests/update-api.test.mjs tests/update-ui.test.mjs` 5 个用例、36 条断言通过。
- `bun run test:all` 退出码 0：**91 个测试通过、0 失败、1,521 条 `expect()` 断言，17 个文件，22.18 秒**；`bun run test:ui` **26 步冒烟全部通过，0 条 console.error**。`bun run test:client` 两个 Electron 主进程 mock 场景 PASS；`bun run runtime:verify` 退出码 0（内置 DSH 0.3.0-rc.4 对本地 mock Messages API 验证通过）；`bun run web:build`（assets/app.js 663,520 B、assets/app.css 166,849 B）与 `bun run web:embed` 成功。
- **版本与元数据**：Windows Server FileVersion `1.12.1.0`、Client FileVersion `1.12.1`；`release/LANLink-Server.exe --version` 输出 `LANLink Server 1.12.1`；aapt 读取 Android APK 为 versionCode 203 / versionName 1.12.1；HarmonyOS HAP `pack.info` 为 versionCode 2000003 / versionName 1.12.1；macOS package 与 iOS `MARKETING_VERSION` 更新为 1.12.1。Android/HarmonyOS/iOS/macOS 壳已重建，未在设备上运行。
- `release/update-manifest.json` **2,939 B**、SHA-256 `d487c9c773db167737fa8a1951d2c3b29909f4ba3c34c4b20632223e7675163d`，`keyId=lanlink-9f7ed0460774`，含 8 个平台/类型条目，生成时已用对应公钥经 `verifyFeed` 离线验签通过（当前 1.12.0 → 清单 1.12.1，1 行说明）。`release/SHA256SUMS.txt` **1,421 B**、SHA-256 `85d82f84a88a5c371c65648a74d7fac19641bb891af171ba6fc0c5021c0fc6a2`，逐项重算的 15 个附件（14 个平台产物 + manifest）全部匹配；共 16 个发布文件。签名私钥仅在 gitignored 开发缓存，不入库、不进产物。
- **构建**：5 个服务端目标、Windows 便携客户端、Linux 两个完整客户端、macOS 两个连接壳、Android APK、HarmonyOS HAP、iOS 源码 zip 与 HarmonyOS PC 打包全部重建成功。跨目标构建后已用 `bun scripts/embed-update-config.mjs`、`bun scripts/build-update-helpers.mjs --target=win32-x64 --kind=all --embed=server/src/embedded-update-helpers.mjs`、`bun scripts/embed-frp.mjs --target=win32-x64` 与 `bun scripts/embed-moli.mjs --target=win32-x64` 恢复 Windows 内嵌资源，再运行全量测试全部通过。

### v1.12.1 构建与产物（14 个平台产物 + 签名更新清单）

| 发布文件 | 字节数 | SHA-256 | 说明 |
| --- | ---: | --- | --- |
| `LANLink-Android-1.12.1.apk` | 1,277,183 | `dd99b3876022efffc69b2183125c6e12768ba4b4bf71f86085340879b53ee3eb` | WebView 壳，调试签名，versionCode 203 / versionName 1.12.1 |
| `LANLink-Client-Linux-arm64.tar.gz` | 356,799,690 | `e8ba19f4e0df0a473d9e3ea6189cf2d1890bd0f7f403c27e3a6419fc9a997c7d` | Electron 45.8.2 完整客户端，含目标 Moli 资源与 DSH，目录归档 |
| `LANLink-Client-Linux-x64.tar.gz` | 362,131,900 | `2781f279e304411a566d886e36bfd68ede8242fc89a05af3b268ee49ad405159` | Electron 45.8.2 完整客户端，含目标 Moli 资源与 DSH，目录归档 |
| `LANLink-Client.exe` | 309,601,047 | `68d9f3a9f383d0cb9da830e86be36b4e145f747f78c772b77abac37dddd24349` | Windows x64 便携版；FileVersion 1.12.1；含 Moli 资源 |
| `LANLink-HarmonyOS-1.12.1.hap` | 167,194 | `8f906ae20e80b2a72e3e4f7df055b515e4c7c8ba672cbab26c03bd9d3c00a9f9` | ArkUI/ArkWeb，未签名，versionCode 2000003 / versionName 1.12.1 |
| `LANLink-Server-HarmonyOS-PC-arm64.tar.gz` | 317,150,791 | `75faab8dc883842d658510b484be9f6db7f2d88c6a5e6ef51d721824eedf3e6a` | arm64 Linux 服务端 + 启动脚本；仅限 Linux 兼容环境的 HarmonyOS PC |
| `LANLink-Server-Linux-arm64` | 405,737,975 | `bff9a5bd70bf799d86cd22a9153bb609b1b93223a696e2e69bbcb808ed6165fc` | ELF AArch64；目标 Linux arm64，内嵌 DSH、frpc、Moli 与更新 helper |
| `LANLink-Server-Linux-x64` | 430,356,298 | `90579dc327d031ac4d448bbc7fd1cad81ef5d0578865212e6fd23fd2f82094b2` | ELF x86-64；目标 Linux x64，内嵌 DSH、frpc、Moli 与更新 helper |
| `LANLink-Server-macOS-arm64` | 359,816,947 | `0af0d21039a08bf755707d88588eba19b8c413896edc220c463d3abe37f1890b` | Mach-O arm64；未签名/未公证；只提示手动更新 |
| `LANLink-Server-macOS-x64` | 382,435,015 | `d862361770f020dd6e98d4741eaf85e05b8f1e0045e20f9b43ec0713a17d4424` | Mach-O x64；未签名/未公证；只提示手动更新 |
| `LANLink-Server.exe` | 389,965,820 | `991644552c10ff6850027674203b7e476f972c897535a593e5835112aaa70a55` | Windows x64；FileVersion 1.12.1.0；`--version` 输出 `LANLink Server 1.12.1` |
| `LANLink-iOS-1.12.1-source.zip` | 9,499 | `5b5e5b0f885dab894ff0406db8f9c47e43d0110251f0904b270a9f9e0c51b63b` | 仅 Xcode 工程 + Swift/Info.plist，**不是 IPA**；MARKETING_VERSION 1.12.1 |
| `LANLink-macOS-1.12.1-arm64.zip` | 165,016,733 | `7da4b64b7771582bb37e1d866052bf9da5f8beb9e7fa22164b5594e4ba2a5466` | Electron 轻量连接壳；无 Moli 主机资源；未在 Mac 启动 |
| `LANLink-macOS-1.12.1-x64.zip` | 174,107,682 | `fa9d9e814bb6627fe21acb22452dcfb9fdb06167d558f5702396fbb8a1cf02bf` | Electron 轻量连接壳；无 Moli 主机资源；未在 Mac 启动 |
| `update-manifest.json` | 2,939 | `d487c9c773db167737fa8a1951d2c3b29909f4ba3c34c4b20632223e7675163d` | Ed25519 签名清单，keyId=`lanlink-9f7ed0460774`，8 个包条目 |
| `SHA256SUMS.txt` | 1,421 | `85d82f84a88a5c371c65648a74d7fac19641bb891af171ba6fc0c5021c0fc6a2` | 上列 15 个文件；本行哈希为校验文件自身，不包含在文件内 |

### v1.12.1 验证边界

- **更新中心修复验证范围**：通过真实服务端 + 签名更新清单 + 真实 store 请求路径验证请求体与状态加载，并通过静态断言验证托管插件保存请求体；未在真实 Electron 窗口手动点击更新中心或对真实 GitHub Release 做在线安装端到端验证。安装流程的实际文件替换/回滚仍沿用 v1.9.0 的本地 helper 自动化范围。
- **本次未改动范围**：AI 公司统一模型、供应商、总人格/关键词与侧栏功能与 v1.12.0 相同；相关测试在本次全量回归中继续通过。真实在线中转站/模型 Key、Linux/macOS/HarmonyOS/移动端实机运行仍未验证。

---

## v1.12.0 — 历史版本（2027-01-02）

验证目录：`E:\dsh model\lanlink`；构建/测试主机 Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2。与之前版本相同的平台限制：本机没有 Linux、macOS、HarmonyOS PC、手机真机或 Mac/Xcode，也没有可用的真实在线模型 Key 或第三方中转站账号。

### 结论（2027-01-02）

- 左侧导航改为纵向单列行式布局（图标 + 标签 + 徽标），客户端与服务端共用；客户端「AI 助手」页在启用公司统一模型时只展示统一模型状态卡，不再显示上游供应商、模型名、地址或密钥设置。
- 服务端新增第三方供应商与自定义模型 API（`server/src/ai-upstream.mjs` + `server/src/ai-service.mjs` 管理接口）：支持 OpenAI Chat Completions、Anthropic Messages、Google Gemini 三协议；管理员填写协议、API 地址与密钥后验证并发现可用模型，勾选添加为模型路由，可排序、启用/停用、删除。密钥加密保存，响应仅返回 `hasKey`/`keyHint`；上游错误脱敏。新增接口：`POST /api/admin/ai/providers/discover`、`POST/PUT/DELETE /api/admin/ai/providers[/:id]`、`POST /api/admin/ai/providers/:id/models`、`POST /api/admin/ai/models/reorder`、`PUT/DELETE /api/admin/ai/models/:id`。
- 公司统一模型：存在启用模型与启用供应商时进入统一模式，普通 AI 助手由服务端按模型顺序调用上游；某个路由失败（400/401/429/5xx/网络错误等）立即切换下一个并携带最近 24 条上下文继续回答；全部失败时客户端只收到「公司统一模型暂时不可用，请稍后重试」。每次失败写入服务端日志与 `ai_upstream_logs`（管理端可见，密钥脱敏）。管理员可屏蔽指定真人成员访问公司模型；被屏蔽成员不触发上游调用。
- 总人格/身份回复/关键词规则：`PUT /api/admin/ai/settings` 支持 `globalPersona`、`identityReply`、`keywordRules`（`*` 前缀为包含匹配，否则精确匹配、忽略大小写与首尾空白）、`companyBlockedUsers`。命中固定回复时不调用模型；未命中时总人格进入服务端模型系统提示，不影响正常回答。
- `bun run test:all` 退出码 0：**88 个测试通过、0 失败、1,507 条 `expect()` 断言，16 个文件，23.21 秒**。新增 `tests/ai-company.test.mjs`：7 个用例、171 条断言，覆盖模型发现与密钥保护、路由排序与自动切换携上下文、全部失败时客户端隐藏错误而服务端记录脱敏日志、成员屏蔽、总人格/身份回复/关键词规则及三协议请求结构；原有 AI 回归 `tests/ai.test.mjs`、`tests/ai-host.test.mjs`、`tests/ai-v120.test.mjs` 11 个用例、226 条断言继续通过。
- `bun run test:ui`：**26 步冒烟全部通过，0 条 console.error**；`bun run test:client` 两个 Electron 主进程 mock 场景 PASS；`bun run runtime:verify` 退出码 0（内置 DSH 0.3.0-rc.4 对本地 mock Messages API 验证通过）；`bun run web:build`（assets/app.js 663,520 B、assets/app.css 166,849 B）与 `bun run web:embed` 成功。
- 版本与元数据：Windows Server FileVersion `1.12.0.0`、Client FileVersion `1.12.0`；`release/LANLink-Server.exe --version` 输出 `LANLink Server 1.12.0`；aapt 读取 Android APK 为 versionCode 202 / versionName 1.12.0；HarmonyOS HAP `pack.info` 为 versionCode 2000002 / versionName 1.12.0；macOS package 与 iOS `MARKETING_VERSION` 更新为 1.12.0。Android/HarmonyOS/iOS/macOS 壳已重建，未在设备上运行。
- `release/update-manifest.json` **3,628 B**、SHA-256 `349b1aeb32733d7b2ad44c9fcecb97bab22afe87eb20d080bc57dec951c70bac`，`keyId=lanlink-9f7ed0460774`，含 8 个平台/类型条目，已用对应公钥经 `verifyFeed` 离线验签通过（当前 1.11.0 → 清单 1.12.0，7 行说明）。`release/SHA256SUMS.txt` **1,421 B**、SHA-256 `a7b995a2e324cae6d060e3d08a4a2b6f3635b64bf57a0586cfca6e905376492a`，逐项重算的 15 个附件（14 个平台产物 + manifest）全部匹配；共 16 个发布文件。签名私钥仅在 gitignored 开发缓存，不入库、不进产物。
- 构建：5 个服务端目标、Windows 便携客户端、Linux 两个完整客户端、macOS 两个连接壳、Android APK、HarmonyOS HAP、iOS 源码 zip 与 HarmonyOS PC 打包全部重建。Windows 首次统一构建在 macOS 图标步骤因默认 Python 缺 Pillow 停止，已改用工作区自带 Python（Pillow）重跑完成 macOS 壳与 HarmonyOS PC 包。跨目标构建覆盖生成的内嵌模块后，已用 `bun scripts/embed-frp.mjs --target=win32-x64` 与 `bun scripts/embed-moli.mjs --target=win32-x64` 恢复 Windows 内嵌资源，再运行全量测试全部通过。

### v1.12.0 构建与产物（14 个平台产物 + 签名更新清单）

| 发布文件 | 字节数 | SHA-256 | 说明 |
| --- | ---: | --- | --- |
| `LANLink-Android-1.12.0.apk` | 1,277,187 | `f2f7f004b1d60f4c37ef35d427e7994dfbf5a341b6b48d7b9c2372af6ba65da9` | WebView 壳，调试签名，versionCode 202 / versionName 1.12.0 |
| `LANLink-Client-Linux-arm64.tar.gz` | 356,799,607 | `aad823af282f8a3cb02b60f0b9c60f53af1fa4c24468ac85d2c9eb9125e12b57` | Electron 45.8.2 完整客户端，含目标 Moli 资源与 DSH，目录归档 |
| `LANLink-Client-Linux-x64.tar.gz` | 362,132,035 | `fb64d2d7decfe5e51707fa180f89ddf4915568c5991128208399625287e8a618` | Electron 45.8.2 完整客户端，含目标 Moli 资源与 DSH，目录归档 |
| `LANLink-Client.exe` | 309,603,502 | `f3df8678173675979851497211a763906782aff9ad40fc6eaebf02f3c9584c4a` | Windows x64 便携版；FileVersion 1.12.0；含 Moli 资源 |
| `LANLink-HarmonyOS-1.12.0.hap` | 167,194 | `b5f0ea0d15c9ce8d5e7bd84656c23b7222ca39e67ebdb2f4a08119e7ea3e90be` | ArkUI/ArkWeb，未签名，versionCode 2000002 / versionName 1.12.0 |
| `LANLink-Server-HarmonyOS-PC-arm64.tar.gz` | 317,150,659 | `0d25df15a1207ae397d397377baaad17b79c489e0c17627792a97690b27bac7f` | arm64 Linux 服务端 + 启动脚本；仅限 Linux 兼容环境的 HarmonyOS PC |
| `LANLink-Server-Linux-arm64` | 405,737,975 | `637d2177a606df655cacb394a11adf95865769a1b0398a0581ad514ae954c00f` | ELF AArch64；目标 Linux arm64，内嵌 DSH、frpc、Moli 与更新 helper |
| `LANLink-Server-Linux-x64` | 430,356,298 | `7c668910225c8c58ead6f4e61565f0ee15f143c7ac360c86968c7e0373d9018c` | ELF x86-64；目标 Linux x64，内嵌 DSH、frpc、Moli 与更新 helper |
| `LANLink-Server-macOS-arm64` | 359,816,947 | `c5052051f9f8df02a97d95942b06a2b533cdec7b7f527da7f1bede198c024af1` | Mach-O arm64；未签名/未公证；只提示手动更新 |
| `LANLink-Server-macOS-x64` | 382,435,015 | `7a0827b8d936b157986bad0ccef4c59d489cc62095706c9affb9cd0a95a2ff11` | Mach-O x64；未签名/未公证；只提示手动更新 |
| `LANLink-Server.exe` | 389,965,820 | `3150ec5476425e02c81c1b68acd83208df52b81fdcdcb73be3998940f90f6857` | Windows x64；FileVersion 1.12.0.0；`--version` 输出 `LANLink Server 1.12.0` |
| `LANLink-iOS-1.12.0-source.zip` | 9,498 | `3c7df093c5b0ddb40339204b7a63e15b9664846be3ea75cfe28639341b621e7b` | 仅 Xcode 工程 + Swift/Info.plist，**不是 IPA**；MARKETING_VERSION 1.12.0 |
| `LANLink-macOS-1.12.0-arm64.zip` | 165,016,730 | `fe16da2e3aed3c980f6be3c7125c236ed95407ee89db1028299ed549305c8798` | Electron 轻量连接壳；无 Moli 主机资源；未在 Mac 启动 |
| `LANLink-macOS-1.12.0-x64.zip` | 174,107,679 | `1fc70a671e21f35d772eee27325cd727428903a4f954276458fc1b4a15f95f74` | Electron 轻量连接壳；无 Moli 主机资源；未在 Mac 启动 |
| `update-manifest.json` | 3,628 | `349b1aeb32733d7b2ad44c9fcecb97bab22afe87eb20d080bc57dec951c70bac` | Ed25519 签名清单，keyId=`lanlink-9f7ed0460774`，8 个包条目 |
| `SHA256SUMS.txt` | 1,421 | `a7b995a2e324cae6d060e3d08a4a2b6f3635b64bf57a0586cfca6e905376492a` | 上列 15 个文件；本行哈希为校验文件自身，不包含在文件内 |

### v1.12.0 验证边界

- **真实在线中转未测试**：OpenAI / Anthropic / Gemini 三协议的模型发现、对话请求结构、图片映射与错误脱敏均由本地注入的 mock fetch 验证；未对真实第三方中转站、真实在线模型 Key 或真实 Anthropic/Gemini 服务发起网络调用。管理员密钥填写与验证流程的 UI 在 happy-dom 冒烟中未新增专门步骤，由构建与后端/前端逻辑测试覆盖。
- **统一模型适用范围**：公司统一模型与服务端自动切换作用于普通 AI 助手；绑定到员工电脑的员工 Agent 仍按原有 DSH 主机路径执行（受绑定主机在线状态约束），不使用服务端统一上游路由。
- **故障切换语义**：顺序重试当前启用路由，携带最近 24 条上下文；没有流式输出、工具调用、embedding、按用户计费或跨轮熔断。客户端不暴露上游错误详情，但管理员日志会保留脱敏后的协议状态码、模型与错误摘要。
- **未实机运行**：Linux/macOS 的完整 Electron 客户端、所有 Linux/macOS/HarmonyOS PC 服务端、Android/HarmonyOS/iOS/macOS 轻壳只完成目标构建与包结构/哈希检查，没有真实设备启动、真实 Electron 窗口、真实多机或真实在线模型调用验证。
- 历史版本：v1.11.0 的 Moli 更新记录保留在下节；v1.12.0 未改动 Moli 更新逻辑。

---


## v1.11.0 — 历史版本（2026-12-31）

验证目录：`E:\dsh model\lanlink`；构建/测试主机 Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2。与之前版本相同的平台限制：本机没有 Linux、macOS、HarmonyOS PC、手机真机或 Mac/Xcode，也没有可用的真实在线模型 Key。

### 结论（2026-12-31）

- 新增管理员专用的 Moli 服务端官方更新通道（`server/src/moli-updater.mjs`）：只检查官方 `lexmount/moli` GitHub 稳定 Release，按固定的五目标归档名、大小和 SHA-256 校验，校验全部归档、解压后的二进制与 gzip 后才原子切换当前版本；失败或回退文件损坏不切换，只保留上一版本以便回退，没有后台自动更新或任意 URL 下载。相关 API：`GET /api/admin/plugins/moli/update`、`POST /api/admin/plugins/moli/check|upgrade|rollback`。
- 服务端派发升级任务时携带 `moliRuntimeVersion` 与固定 `moliRuntime` 清单；完整客户端主机须在 `host:hello` 声明 `moli-runtime-download`，用主机 token 向已认证服务器 GET `/api/ai/hosts/moli-runtime?version=&target=`，核对大小与 SHA-256 后缓存并物化对应的经校验运行时；旧主机没有该能力会明确失败，不静默回退到旧版。管理后台「Moli 智能浏览器 · 服务端更新」可先检查版本，再安装或升级。
- `LANLINK_MOLI_LIVE=1 bun test tests` 退出码 0：**82 个测试通过、0 失败、1,344 条 `expect()` 断言，15 个文件，27.25 秒**。新增 `tests/moli-update.test.mjs` 7 个用例，覆盖签名/清单解析、管理员权限、检查、升级、失败不切换保护、主机运行时下载与回退；`tests/moli.test.mjs` 真实 Moli CLI 经 DSH 工具抓取 `http://example.com` 继续通过。
- `bun run test:ui`：**26 步冒烟全部通过，0 条 console.error**；Moli 更新检查先显示已发现官方新版本的提示，再走安装与后续状态。`bun run test:client` 两个 Electron 主进程 mock 场景 PASS；`bun run runtime:verify` 退出码 0，真实内置 DSH 0.3.0-rc.4 对本地 mock Messages API 的工具/图片/推理断言继续通过。
- 版本与元数据：`release/LANLink-Server.exe --version` 输出 `LANLink Server 1.11.0`，Windows Server/Client FileVersion 为 `1.11.0.0` / `1.11.0`；aapt 读取 Android APK 为 versionCode 201 / versionName 1.11.0；HarmonyOS HAP `module.json` 为 versionCode 2000001 / versionName 1.11.0；macOS package 与 iOS `MARKETING_VERSION` 更新为 1.11.0。Android/HarmonyOS/iOS/macOS 壳已重建；未在设备上运行。
- `release/update-manifest.json` **4,028 B**、SHA-256 `55c44ef2b922b67202f6efcc880f77cd5430b8a5f7dc198810a2d8e313453eab`，`keyId=lanlink-9f7ed0460774`，含 8 个平台/类型条目并以对应公钥自检。`release/SHA256SUMS.txt` **1,406 B**、SHA-256 `5eb9c2566e66ba0b4e1e6f5045bafa5f10b7457612fe8cdea856676767765daf`，逐项重算的 15 个附件（14 个平台产物 + manifest）全部匹配；共 16 个发布文件。签名私钥仅在 gitignored 开发缓存，不入库、不进产物。
- 构建：5 个服务端目标、Windows 便携客户端、Linux 两个完整客户端、macOS 两个连接壳、Android APK、HarmonyOS HAP、iOS 源码 zip 与 HarmonyOS PC 打包全部重建。Windows 首次统一构建在 macOS 图标步骤因默认 Python 缺 Pillow 停止，已改用工作区自带 Python（Pillow）重跑完成 macOS 壳与 HarmonyOS PC 包；全部产物结构与哈希已复核。

### v1.11.0 构建与产物（14 个平台产物 + 签名更新清单）

| 发布文件 | 字节数 | SHA-256 | 说明 |
| --- | ---: | --- | --- |
| `LANLink-Android-1.11.0.apk` | 1,277,187 | `1375041a0e16e3cb89c3ddc33c8f9f10d3c33abc4d5921cc3957c7676548974c` | WebView 壳，调试签名，versionCode 201 / versionName 1.11.0 |
| `LANLink-Client-Linux-arm64.tar.gz` | 356,799,693 | `3dbaa12edb2a213bc10c89e3e9fb2ca2bb6aa4e171860a7bee09e522e0dc07bb` | Electron 45.8.2 完整客户端，含目标 Moli 资源与 DSH，目录归档 |
| `LANLink-Client-Linux-x64.tar.gz` | 362,132,035 | `1f114f9ea4110c86c7b76c10b33203afbe9c91c3e1784a7de6722892f5761ed8` | Electron 45.8.2 完整客户端，含目标 Moli 资源与 DSH，目录归档（71 个条目） |
| `LANLink-Client.exe` | 309,599,391 | `082a4b998c594169e9962fc4680e8cd4d8655ff7aafd74d534b92a6ec8fb2002` | Windows x64 便携版；FileVersion 1.11.0；含 Moli 资源 |
| `LANLink-HarmonyOS-1.11.0.hap` | 167,194 | `efcc6365e6e049ba2988f8dc5d1b0efade38b633fa7e3cc29865cae83e27e0ba` | ArkUI/ArkWeb，未签名，versionCode 2000001 / versionName 1.11.0 |
| `LANLink-Server-HarmonyOS-PC-arm64.tar.gz` | 317,124,128 | `3020e98345305b4096a1a9204368fc19143f763686281be4fb0017c4689108e9` | arm64 Linux 服务端 + 启动脚本；仅限 Linux 兼容环境的 HarmonyOS PC |
| `LANLink-Server-Linux-arm64` | 405,606,903 | `1f424cc74f1edba4c2d5c5c86b2b6c81404f29f9b99e4cbe2a8ea60ebebc558c` | ELF AArch64；目标 Linux arm64，内嵌 DSH、frpc、Moli 与更新 helper |
| `LANLink-Server-Linux-x64` | 430,262,090 | `721b793b7dfa27a086a87a77a3383eff522bafec353b1a8aadfa6d0380b98235` | ELF x86-64；目标 Linux x64，内嵌 DSH、frpc、Moli 与更新 helper |
| `LANLink-Server-macOS-arm64` | 359,717,875 | `b43a01a23ab5860ae224e013b299e815d889980a90dd9f1b391375ad82cace20` | Mach-O arm64；未签名/未公证；只提示手动更新 |
| `LANLink-Server-macOS-x64` | 382,336,711 | `73504e0ff65e63c4970ec15a42d994d7505d2c026e8a0a777c2f4df3390b94f2` | Mach-O x64；未签名/未公证；只提示手动更新 |
| `LANLink-Server.exe` | 389,870,588 | `aa36efcf8756bf007f0f3afd6a8c91c942f315e3956ecc1add327c62e0090dcb` | Windows x64；FileVersion 1.11.0.0；`--version` 输出 `LANLink Server 1.11.0` |
| `LANLink-iOS-1.11.0-source.zip` | 9,498 | `ff2d5aa5b16380018196a645f32d73726edc2233dfaf40b17e8ffdf5593c800c` | 仅 Xcode 工程 + Swift/Info.plist，**不是 IPA**；MARKETING_VERSION 1.11.0 |
| `LANLink-macOS-1.11.0-arm64.zip` | 165,016,731 | `e2b79216a6344e97179d287d585a30a73a6dd28ce1a9679919aa20ad7195bfe2` | Electron 轻量连接壳；无 Moli 主机资源；未在 Mac 启动 |
| `LANLink-macOS-1.11.0-x64.zip` | 174,107,680 | `8e6ffc6c5424021c21d77929d68a3ad54f2c3a44ff249cd197c7c31eb78af2d8` | Electron 轻量连接壳；无 Moli 主机资源；未在 Mac 启动 |
| `update-manifest.json` | 4,028 | `55c44ef2b922b67202f6efcc880f77cd5430b8a5f7dc198810a2d8e313453eab` | Ed25519 签名清单，keyId=`lanlink-9f7ed0460774`，8 个包条目 |
| `SHA256SUMS.txt` | 1,406 | `5eb9c2566e66ba0b4e1e6f5045bafa5f10b7457612fe8cdea856676767765daf` | 上列 15 个文件；本行哈希为校验文件自身，不包含在文件内 |

### v1.11.0 验证边界

- **真实测试范围**：Windows 主机上的真实 Moli 1.1.38 可执行文件通过实际 DSH 工具定义抓取明文 HTTP `example.com` 的测试继续通过；当前 Windows 环境的系统 Schannel 报 `SEC_E_NO_CREDENTIALS`，HTTPS 抓取未在本地验证。
- **更新通道未线上验收**：官方更新检查、升级、回退及员工主机固定版本下载由 mock GitHub/本地 HTTP 与临时目录自动化覆盖；没有对真实 `github.com`/`lexmount/moli` 在线发起版本检查或下载，也没有用新旧真实发布客户端执行跨版本升级或回滚。首次新版本须手工安装；回退仅支持上一版本。
- **未实机运行**：Linux/macOS 的完整 Electron 客户端、所有 Linux/macOS/HarmonyOS PC 服务端、Android/HarmonyOS/iOS/macOS 轻壳只完成目标构建与包结构/哈希检查，没有真实设备启动、真实 Electron 窗口、真实模型 Key 自主搜索学习、GUI 登录/点击或跨机测试。Moli 是只读无 GUI 浏览器，不能保存登录态、点击或绕过验证码；页面内容按不可信数据处理。
- **资源与覆盖**：Moli 大二进制按 `.gitignore` 留作可重建缓存，仓库只提交哈希、固定下载脚本与许可证；各资源内嵌由构建脚本和测试的清单/篡改校验覆盖。发布前没有从线上 GitHub Release 下载安装 v1.11.0。

---

## v1.10.0 — 历史版本（2026-12-31）

验证目录：`E:\dsh model\lanlink`；构建/测试主机 Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2。与之前版本相同的平台限制：本机没有 Linux、macOS、HarmonyOS PC、手机真机或 Mac/Xcode，也没有可用的真实在线模型 Key。

### 结论（2026-12-31）

- 新增管理员治理的第 4 个内置插件 `ll-moli`（Moli v1.1.38）：服务端/完整桌面端按平台携带经双重 SHA-256 校验的运行时；成员启用后，由该成员派发的服务器/绑定主机员工任务获得 `hostFeatures:['moli']` 与技能提示，远程员工主机只从自己的客户端资源物化 Moli，不接收服务器本地插件路径。提供 `moli_search` / `moli_fetch` 两个 DSH defineTool 工具。
- `LANLINK_MOLI_LIVE=1 bun test tests` 退出码 0：**75 个测试通过、0 失败、1,132 条 `expect()` 断言，14 个文件，25.20 秒**。新增 `tests/moli.test.mjs` 5 个用例/93 条断言，覆盖管理员安装与市场门禁、主机功能下发与停用、AiHostManager 物化缓存/缺失报错、目标清单和篡改 gzip 拒绝、真实 Moli CLI 与 DSH 工具。真实用例加载物化后的工具插件，注册 `moli_fetch` / `moli_search`，通过 Moli 真实可执行文件抓取 `http://example.com` 得到非空 markdown，并拒绝 `file:///C:/Windows/win.ini` 与不支持的搜索引擎。
- `bun run test:ui`：**26 步冒烟全部通过，0 条 console.error**；第 14–18 步断言服务端内置目录为 4 个且显示 Moli 卡片、未安装时成员市场没有 Moli、未安装或客户端自装仍不可用。`bun run test:client` 两个 Electron 主进程 mock 场景 PASS；`bun run runtime:verify` 退出码 0（15,853 ms），真实内置 DSH 0.3.0-rc.4 对本地 mock Messages API 的工具/图片/推理断言继续通过。
- `release/LANLink-Server.exe --version` 输出 `LANLink Server 1.10.0`；Windows Server/Client FileVersion 为 `1.10.0.0` / `1.10.0`。Android/HarmonyOS/iOS/macOS 配置更新为 1.10.0（Android versionCode 200、HarmonyOS 2000000），并重建了对应产物；未在设备上运行。
- `release/update-manifest.json` **4,015 B**、SHA-256 `438feb7d35cedb451813cc8261981b53dbcb640ce927190352bfcdc2a91e6d1d`，`keyId=lanlink-9f7ed0460774`，含 8 个平台/类型条目并以对应公钥自检。`release/SHA256SUMS.txt` **1,406 B**、SHA-256 `0a3f13d673b9c8cf83217f932858dfde795bab8ec6713690f9ecd5664bc9a1a2`，逐项重算的 15 个附件（14 个平台产物 + manifest）全部匹配；共 16 个发布文件。签名私钥仅在 gitignored 开发缓存，不入库、不进产物。
- 构建：`scripts/fetch-moli.mjs` 从官方 v1.1.38 归档校验后确定性重建 5 个目标的 gzip（约 44–49 MB/个，gitignored）；各服务端 `embed-moli` 嵌入对应二进制，Windows electron-builder 与 Linux/macOS 打包脚本携带匹配资源。首次总构建在 macOS 图标步骤因默认 Python 缺 Pillow 失败；改用工作区自带 Python（Pillow 12.3.0）续跑两个 macOS zip 与 HarmonyOS PC 包，所有产物生成完成。

### v1.10.0 构建与产物（14 个平台产物 + 签名更新清单）

| 发布文件 | 字节数 | SHA-256 | 说明 |
| --- | ---: | --- | --- |
| `LANLink-Android-1.10.0.apk` | 1,277,187 | `296d9f63bdee31167c7ebcfe2e294d42be529728cf61adb94f46ddf5e5354311` | WebView 壳，调试签名，versionCode 200 / versionName 1.10.0 |
| `LANLink-Client-Linux-arm64.tar.gz` | 356,798,455 | `ccef47935369cc2ffc604fc4cfaa5ff258302805d26c396bdf15daac1443e57d` | Electron 45.8.2 完整客户端，含目标 Moli 资源，目录归档 |
| `LANLink-Client-Linux-x64.tar.gz` | 362,130,496 | `53b58c5df6549d0721a89f5d988d99fd64108878119f8d002aab732d49fe11ec` | Electron 45.8.2 完整客户端，含目标 Moli 资源，目录归档 |
| `LANLink-Client.exe` | 309,602,877 | `db754ddaa34098ed9556ad6c117d56b3815d2d18a7472467350820a214e4d334` | Windows x64 便携版；FileVersion 1.10.0；含 Moli gzip 资源 |
| `LANLink-HarmonyOS-1.10.0.hap` | 167,194 | `c91ea8dce96ee67c2085b3cd2366d84b9b6a3ff024c8ffb8927ddca93f7f272b` | ArkUI/ArkWeb，未签名，versionCode 2000000 / versionName 1.10.0 |
| `LANLink-Server-HarmonyOS-PC-arm64.tar.gz` | 317,117,137 | `a64696a801384180d7ed0401bfed8ad271aa98b57d97853c7a7a1f8a52175f78` | arm64 Linux 服务端 + 启动脚本；仅限 Linux 兼容环境的 HarmonyOS PC |
| `LANLink-Server-Linux-arm64` | 405,606,903 | `5d99c2835378718ff86b8a1c2bd914ae39a5ad81356bd461f59e7f51f896f27b` | ELF AArch64；目标 Linux arm64，内嵌 DSH、frpc、Moli 与更新 helper |
| `LANLink-Server-Linux-x64` | 430,233,418 | `99bffb54f2ab1ca55f5255ab79e586be9a7445015b45aa35f245fc1c14478066` | ELF x86-64；目标 Linux x64，内嵌 DSH、frpc、Moli 与更新 helper |
| `LANLink-Server-macOS-arm64` | 359,684,851 | `27e9590e9e70f465cbd0b84854ab4868331faae89bcbcd1fb69cd8afaf919e4d` | Mach-O arm64；未签名/未公证；只提示手动更新 |
| `LANLink-Server-macOS-x64` | 382,303,943 | `36555dfc220c6f0c02ab5fd6f039ee78e17e9a558d36072bfd708e3d705ae478` | Mach-O x64；未签名/未公证；只提示手动更新 |
| `LANLink-Server.exe` | 389,840,892 | `b5bb1c1e4662c125565ff475eeca369fc28d21f9e8c860ce6b0eaf5786368fd2` | Windows x64；FileVersion 1.10.0.0；`--version` 输出 `LANLink Server 1.10.0` |
| `LANLink-iOS-1.10.0-source.zip` | 9,498 | `167c15db747066cee5e4cab7472ca5909f4696b02b60ae98e1ff366754be3564` | 仅 Xcode 工程 + Swift/Info.plist，**不是 IPA**；MARKETING_VERSION 1.10.0 |
| `LANLink-macOS-1.10.0-arm64.zip` | 165,016,728 | `5e2202f4a70bf858393513bfbfb5b8ec0caa54f4b9cc4cdebfc21b9591cf2215` | Electron 轻量连接壳；无 Moli 主机资源；未在 Mac 启动 |
| `LANLink-macOS-1.10.0-x64.zip` | 174,107,677 | `92874a5beb238a634dc2bb974f2b7b6d40a168bcdbe07e1caf75f1d4c76dcee9` | Electron 轻量连接壳；无 Moli 主机资源；未在 Mac 启动 |
| `update-manifest.json` | 4,015 | `438feb7d35cedb451813cc8261981b53dbcb640ce927190352bfcdc2a91e6d1d` | Ed25519 签名清单，keyId=`lanlink-9f7ed0460774`，8 个包条目 |
| `SHA256SUMS.txt` | 1,406 | `0a3f13d673b9c8cf83217f932858dfde795bab8ec6713690f9ecd5664bc9a1a2` | 上列 15 个文件；本行哈希为校验文件自身，不包含在文件内 |

### v1.10.0 验证边界

- **真实测试范围**：Windows 主机上的真实 Moli 1.1.38 可执行文件通过实际 DSH 工具定义抓取本地/公网可达的明文 HTTP `example.com`。当前 Windows 环境的系统 Schannel 报 `SEC_E_NO_CREDENTIALS`，HTTPS 抓取未验证；工具默认不关闭 TLS 校验。搜索引擎与任意第三方页面质量未做在线验收，使用固定查询 URL 的 `moli_search` 仅在测试中校验输入/错误路径。
- **未实机运行**：Linux/macOS 的完整 Electron 客户端、所有 Linux/macOS/HarmonyOS PC 服务端、Android/HarmonyOS/iOS/macOS 轻壳只完成目标构建与包结构/哈希检查，没有真实设备启动、真实 Electron 窗口、真实模型 Key 自主搜索学习、GUI 登录/点击或跨机测试。Moli 是只读无 GUI 浏览器，不能保存登录态、点击或绕过验证码；页面内容按不可信数据处理。
- **资源与覆盖**：Moli 大二进制按 `.gitignore` 留作可重建缓存，仓库只提交哈希、固定下载脚本与许可证；未在 mac/Linux 重新下载/运行 Moli CLI。各资源内嵌由构建脚本和 `tests/moli.test.mjs` 的清单/篡改校验覆盖。发布前没有从线上 GitHub Release 下载安装 v1.10.0 或执行跨版本升级 E2E。

---

## v1.9.0 — 历史版本（2026-12-30）

验证目录：`E:\dsh model\lanlink`；构建/测试主机：Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2、Go 1.27.5。与之前版本相同的平台限制：本机没有 Linux、macOS 或 HarmonyOS PC 运行环境，没有手机真机或 Mac/Xcode。

### 结论（2026-12-30）

- 新增签名在线更新中心：Ed25519 签名清单、固定内嵌发布公钥、版本/平台/包类型约束，下载按清单校验字节数和 SHA-256，随后由独立 helper 替换、确认健康并在失败时回滚。新增 [UPDATE.md](UPDATE.md)，更新服务端管理 API、公开状态/客户端查询 API、WebSocket `update:notice` 与管理员检查/安装/取消入口。
- `bun run test:all` 退出码 0：`bun test tests` **70 个测试通过、0 失败、1,039 条 `expect()` 断言**（13 个文件，22.68 秒；新增 `tests/update-core.test.mjs`、`tests/update.test.mjs`、`tests/update-api.test.mjs`）；`bun run test:ui` **26 步冒烟全部通过，0 条 console.error**。`bun run test:client` 两个 Electron 主进程 mock 场景 PASS；`bun run runtime:verify` 退出 0（14,793 ms），真实内置 DSH 0.3.0-rc.4 对本地 mock Messages API 返回 `MOCK_VISION_OK`，工具/图片/推理参数断言保持通过。没有真实在线 LLM Key 验证。
- 真实 Windows x64 Go helper e2e **22/22**：进程/file/http/无健康检查成功路径、便携客户端、哈希不符、健康失败回滚与不重启、等待旧进程退出超时、已存在备份、未知字段、锁、错误 helper/平台/kind、非法 job id、父进程等待期间固定摘要、回滚失败报告。两份 Windows helper `--lanlink-update-version` 都输出 `1.9.0`。Linux x64/arm64 helper 只交叉编译与结构检查，**没有在 Linux 实机运行**。
- `release/LANLink-Server.exe --version` 输出 `LANLink Server 1.9.0`；Windows 两个 exe 的 FileVersion 分别为 `1.9.0.0` / `1.9.0`。Android versionCode 190 / versionName 1.9.0，HarmonyOS 1900000 / 1.9.0，macOS package 与 iOS `MARKETING_VERSION` 均为 1.9.0。
- `release/update-manifest.json` 3,096 B、SHA-256 `f70e5962a09f31942291adba85099e92de088800797bfece1c27f47a25225c5f`，`keyId=lanlink-9f7ed0460774`，含 8 个平台/类型包条目并由构建脚本用对应公钥自检；`release/SHA256SUMS.txt` 1,401 B、SHA-256 `6b11a39c461417a4e5c699005e87cdb788486f653450e4b5f5cb170dd780d65f`，逐项重算的 15 个附件（14 个平台产物 + manifest）全部匹配。签名私钥仅在 gitignored 的开发缓存，不进入产物或提交。

### v1.9.0 构建与产物（14 个平台产物 + 签名更新清单）

| 发布文件 | 字节数 | SHA-256 | 说明 |
| --- | ---: | --- | --- |
| `LANLink-Server.exe` | 325,996,028 | `7205dea2a09725ada4c56cfd6f1837dd324137092a66af61d0799fa94ccb5869` | Windows x64，1.9.0.0；内置更新公钥与 helper |
| `LANLink-Client.exe` | 261,849,725 | `b790dee2b6294620935ff12c8a527e4b8abbdaf6dfade5362d7e2d5e69dac2dd` | Windows x64 便携版，1.9.0；内置更新公钥与 helper |
| `LANLink-Server-Linux-x64` | 365,143,882 | `7f3cc060f68d079238596447f61597152f140e8ce0c6a911529d1a2442442ec8` | ELF x86-64；内嵌运行时/frpc/更新公钥与 Linux x64 helper |
| `LANLink-Server-Linux-arm64` | 342,430,199 | `fe45aac0efe14d10d477fa672363226c388a04d2a8e00c1a08fa97516fa5eab6` | ELF AArch64；内嵌运行时/frpc/更新公钥与 Linux arm64 helper |
| `LANLink-Server-macOS-x64` | 316,751,559 | `0f71b6450135142f2f5db1b6ff15e2a47147c515e11a759c3f50a7fd6eb363bb` | Mach-O x64，未签名/未公证；只提示手动更新 |
| `LANLink-Server-macOS-arm64` | 300,076,531 | `86e2378dddfea4944abd692981719d48783f4d1f056486e78e133bd7c00698b8` | Mach-O arm64，未签名/未公证；只提示手动更新 |
| `LANLink-Server-HarmonyOS-PC-arm64.tar.gz` | 269,419,840 | `416f248fc7b8d0f0ab2d5db570efa3abefb3a3c8cf68c2c3cabeaa58d7b3942f` | arm64 Linux 服务端 + 启动脚本；仅限 Linux 兼容环境的 HarmonyOS PC |
| `LANLink-Client-Linux-x64.tar.gz` | 313,394,142 | `3914ce9dd3af93cb18f123e9b957c7d9c3e396fa033917318ac4c3b4299e188a` | Electron 45.8.2 完整客户端，目录归档，手动下载更新 |
| `LANLink-Client-Linux-arm64.tar.gz` | 309,565,723 | `82e387dcdfd9bdb7ee14ff041bcad937bd4bf8140fae37b4968cea56868ff422` | Electron 45.8.2 完整客户端，目录归档，手动下载更新 |
| `LANLink-macOS-1.9.0-x64.zip` | 125,043,347 | `f7918e415e117af6178570faa0e71e3682c272bb59fd463c2dcbd443385e8bab` | Electron 轻量连接壳，未在 Mac 启动 |
| `LANLink-macOS-1.9.0-arm64.zip` | 120,730,674 | `12051274241b29977eaba63f307ebe08eeaa8ec43e2b55f4beef30e0a3cfeba2` | Electron 轻量连接壳，未在 Mac 启动 |
| `LANLink-Android-1.9.0.apk` | 1,277,167 | `fe1722533b0d0e71fb6ab9a2c061f4dd9b0a0fd41d663ee04be8190c77fcc6dc` | WebView 壳，调试签名，versionCode 190 / 1.9.0 |
| `LANLink-HarmonyOS-1.9.0.hap` | 167,181 | `20a8dc1cde8b381be6194027139c92b9f5bcbf7eb01c811f11577debefce0361` | ArkUI/ArkWeb，未签名，versionCode 1900000 / 1.9.0 |
| `LANLink-iOS-1.9.0-source.zip` | 9,470 | `2a157bf9c7347c7e30970d1bd5e3bc9ab569ecebf1486d5d3351e18359a4fc7a` | 仅 Xcode 工程 + Swift/Info.plist，**不是 IPA** |
| `update-manifest.json` | 3,096 | `f70e5962a09f31942291adba85099e92de088800797bfece1c27f47a25225c5f` | Ed25519 签名清单，keyId=`lanlink-9f7ed0460774`，8 个包条目 |
| `SHA256SUMS.txt` | 1,401 | `6b11a39c461417a4e5c699005e87cdb788486f653450e4b5f5cb170dd780d65f` | 上列 15 个文件的 SHA-256，LF 换行、每行两空格 |

### v1.9.0 验证边界

- 更新单元测试使用临时目录、真实 Ed25519 测试密钥、真实哈希与内存 fetch；覆盖合法签名、重放/降级/篡改/换钥/包字节不符、下载取消、job 写入与 helper 重启调用、管理员/成员权限和 WebSocket 提示。它们没有从真实 GitHub Release 线上跨版本执行下载-安装。
- 真实 Go helper 的 22 个 Windows e2e 用例在本地临时目录完成实际文件替换/回滚；Linux helper 仅交叉编译和结构检查。没有在真实旧/新发布版 exe 的完整重启链路、真实 Electron 窗口、手机真机或两台机器之间验收；客户端主进程仍为 Node mock 检查，UI 为 happy-dom 冒烟。
- macOS、Android、HarmonyOS 与 iOS 只显示版本提示/发布链接，不调用安装，未在目标平台实机验证；Linux 完整 Electron 客户端不自动替换目录归档。未签名/公证边界与 v1.8 相同。未做真实在线 LLM Key 调用。

---

## v1.8.0 — 历史版本（2026-12-29）

验证目录：`E:\dsh model\lanlink`；构建/测试主机：Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2。本机仍没有 Linux、macOS 或 HarmonyOS PC 运行环境，没有手机真机或 Mac/Xcode。

### 结论（2026-12-29）

- 新增：管理员 DSH 在线升级/回滚、可管理职位等级与向下派发、员工工作事件与「员工工作」页、全端远程桌面查看（移动只读、Linux 仅共享画面、Windows 才可注入控制输入）及控制输入转发修复。源码与文档见 [V18.md](V18.md)、[API.md](API.md)、[AGENTS.md](AGENTS.md)、[REMOTE.md](REMOTE.md)。
- `bun run test:all` 退出码 0：`bun test tests` **62 个测试通过、0 失败、973 条 `expect()` 断言**（10 个文件，14.41 秒；新增 `tests/v18.test.mjs` 4 个用例）；`bun run test:ui` **26 步冒烟全部通过，0 条 console.error**（新增第 24–26 步：职位等级、员工工作/派发、DSH 升级面板）。`bun run test:client` 两个 Electron 主进程 mock 场景 PASS；`bun run runtime:verify` 退出 0（15,026 ms），真实内置 DSH 0.3.0-rc.4 对本地 mock Messages API 通过，工具/图片/推理强度断言保持不变。没有真实在线 LLM Key 验证。
- `LANLink-Server.exe --version` 输出 `LANLink Server 1.8.0`；两个 exe 的 FileVersion 为 `1.8.0.0` / `1.8.0`。Android versionCode 180 / versionName 1.8.0，HarmonyOS 1800000 / 1.8.0，macOS package 与 iOS `MARKETING_VERSION` 均为 1.8.0。`release/SHA256SUMS.txt` 的 14 个文件全部重新计算并匹配（清单自身 1,328 B，SHA-256 `fb859c382ed40a2bfb78985792bc33cc046a6da332a6ec6947bca121553c9cc3`）。
- 一次测试过程记录：交叉平台构建后 gitignored 的 `server/src/embedded-frp.mjs` 留在最后一个 darwin-arm64 目标，`test:all` 的 embedded frpc 用例因此失败；执行 `bun scripts/embed-frp.mjs` 恢复默认 win32-x64 后重跑，全部 62 个测试通过。发布前最终结果以此次通过为准，开发与发布步骤已补充该注意事项。

### v1.8.0 构建与产物（14 个附件 + 清单）

| 发布文件 | 字节数 | SHA-256 | 说明 |
| --- | ---: | --- | --- |
| `LANLink-Server.exe` | 322,418,172 | `40c6f7e5fd9381b9e7d72b52c0077c575b3e574e12fed14ae76185cf3d3ba8a9` | Windows x64，FileVersion 1.8.0.0 |
| `LANLink-Client.exe` | 259,145,225 | `145a47f3de4dcf268d6ea72a2c6e14302f49820d719b54e3c6f603fa2b62f513` | Windows x64，FileVersion 1.8.0 |
| `LANLink-Server-Linux-x64` | 361,641,802 | `e47166c76df67d8d6e33d27b774817addf34f22386c013744a1ea27b8efe7e34` | ELF x86-64，内嵌 linux-x64 DSH + frpc |
| `LANLink-Server-Linux-arm64` | 339,218,935 | `4b8c1447723527e78550388a3c85bba415f4f72ce7a22cbd07e5d724a972abde` | ELF AArch64，内嵌 linux-arm64 DSH + frpc |
| `LANLink-Server-macOS-x64` | 316,702,407 | `8035c19509d1d9fd71cd5fa7c7d2c05b567b51e70a96c93011e7f65cd31b1b4a` | Mach-O x86-64，未签名/未公证 |
| `LANLink-Server-macOS-arm64` | 300,026,995 | `8263dd43b40b4cde021a317fc1959ad54990d5f152a5aae070936a64aaf99a1c` | Mach-O arm64，未签名/未公证 |
| `LANLink-Server-HarmonyOS-PC-arm64.tar.gz` | 267,026,777 | `f2e0022758377e7ee8dab7db5556b7ac35b306d911482d933d550dba9c294aad` | arm64 Linux 服务端 + 启动脚本；仅限有 Linux 兼容环境的 HarmonyOS PC |
| `LANLink-Client-Linux-x64.tar.gz` | 313,383,859 | `721886e5eaf02281eda42fb96259e92539bda477d59331b95a46dd07c9d60b43` | Electron 45.8.2 完整客户端，含 linux-x64 DSH 与 setuid chrome-sandbox |
| `LANLink-Client-Linux-arm64.tar.gz` | 309,555,487 | `cd3c29e6471265117231bb8351783e9ca56884c30416067730f1e4faf539bfdb` | Electron 45.8.2 完整客户端，含 linux-arm64 DSH |
| `LANLink-macOS-1.8.0-x64.zip` | 125,043,329 | `a3b4438c123e9769a1973465d40ba5414101f5e232c88820b570577b16ef88be` | Electron 轻量连接壳，未在 Mac 启动 |
| `LANLink-macOS-1.8.0-arm64.zip` | 120,730,656 | `416b48afcce48667afccde162299fd04ae0e7da0520bbb0ff7cc3de6281a4a1a` | Electron 轻量连接壳，未在 Mac 启动 |
| `LANLink-Android-1.8.0.apk` | 1,277,167 | `f4d4e4f6f6f35d2369e70d5940d1dc218a282921f0ed31ab48d65300d5267eb3` | WebView 壳，调试签名，versionCode 180 / 1.8.0 |
| `LANLink-HarmonyOS-1.8.0.hap` | 167,181 | `d9dedf3513e4250e276f9cf7c3dbabfe90a5dc60e442e0ac97bfcfc3d42825ed` | ArkUI/ArkWeb，未签名，versionCode 1800000 / 1.8.0 |
| `LANLink-iOS-1.8.0-source.zip` | 9,497 | `813bbf1181dede6479dbdd3a73e58fe40da748571beba42889c6b8b0f893021f` | 仅 Xcode 工程 + Swift/Info.plist，**不是 IPA** |

### v1.8.0 验证边界

- 职位权限、上级 @ 约束、员工 thinking/工具事件、随时派发及 DSH 检查/安装/回滚均由本地临时数据库、模拟主机/事件和模拟 npm 覆盖；**未连接真实 npm registry 下载或安装新版本，也未验证升级后新版本 DSH 的真实 AI 任务**。真实升级需管理员按 [V18.md](V18.md) 自行验证并准备回滚。
- 远程桌面 v1.8 的移动端只读、Linux 仅查看、Windows 控制授权与控制输入转发由 WebSocket/协议/前端 store 自动化覆盖；**未启动真实 Chromium/Electron 窗口、屏幕采集或 SendInput，未做双机/公网测试，也未在 Linux 实机验证共享画面**。
- 跨平台服务端/客户端、Android/HarmonyOS 壳、macOS zip 与 iOS 源码仍是交叉构建和元数据/结构/哈希检查；没有在目标系统实际启动，iOS 未在 Xcode 编译。全部产物未签名/公证（Android 为调试签名，HarmonyOS 未签名，iOS 仅自签名源码）。
- 既有边界继续适用：无真实在线 LLM Key 调用，无真实移动设备/摄像头/麦克风/通知/WebRTC 测试，无真实公网 frps/frpc 与云安全组测试；DSH 升级包与插件以服务端用户权限执行，详见 [SECURITY.md](../SECURITY.md)。

---

## v1.7.0 — 历史版本（2026-12-29）

验证目录：`E:\dsh model\lanlink`；构建/测试主机：Windows x64、Bun 1.5.0、Node.js 26.13.1、Go 1.27.5（仅交叉编译 frp）、Electron 45.8.2；Android JDK 21 / SDK 35 / Gradle 8.11.1，HarmonyOS SDK 26.0.0.38 / hvigor 6.26.8。**本机没有 Linux、macOS 或 HarmonyOS PC 运行环境；没有手机真机或 Mac/Xcode。**

### 结论（2026-12-29）

- 新增交付：Linux arm64/x64 完整 Electron 客户端（`scripts/build-linux-portable.py`），Linux x64/arm64 与 macOS x64/arm64 单文件服务端（`scripts/build-server.mjs --target=…`，按目标嵌入对应 Node 26.13.1 + DSH 0.3.0-rc.4 运行时和 frpc），以及 HarmonyOS PC Linux 兼容环境 arm64 服务端包（`scripts/build-harmony-pc-server.py`，内含 Linux arm64 服务端和启动脚本）。Windows Server/Client 也重建为 1.7.0。
- `bun run test:all` 退出码 0：`bun test tests` **58 个测试通过、0 失败、862 条断言**（9 个文件，约 20.06 秒；新增 `tests/v17.test.mjs` 11 个用例、78 条断言）；`bun run test:ui` **23 步冒烟全部通过，0 条 console.error**。`bun run test:client` 两个 Electron 主进程 mock 场景 PASS；`bun run runtime:verify` 在 Windows 通过，真实内置 DSH 对本地 mock Messages API 返回 `MOCK_VISION_OK`，工具/图片块/`reasoningEffort=max` 等旧断言保持不变。仍没有真实在线 LLM Key 验证。
- 新平台实际只做了**交叉编译与结构/元数据检查**：ELF 64-bit LSB（x86-64/AArch64）与 Mach-O 64-bit（x86-64/arm64）文件头、内嵌 `LLDSH001` 尾标偏移/长度/SHA-256；Linux/macOS 运行时归档大小、SHA-256、manifest（schema1/version 0.3.0-rc.4/platform/arch/node v26.13.1/packages 293）；Linux 客户端 tar 含 `LANLink`、`chrome-sandbox`（setuid）、`resources/app.asar` 与 Linux 版 `dsh-runtime.tar.gz`，`package.json` 版本为 1.7.0；HarmonyOS PC tar 内 ELF 与 Linux arm64 服务端同 SHA-256。**没有在真实 Linux/macOS 启动任何新 exe、ELF 或 Electron，也没有在 HarmonyOS PC 上运行兼容环境；不能据此声称这些系统运行通过。**
- 既有 Android、HarmonyOS HAP、macOS zip 与 iOS 源码工程同步更新到 1.7.0：Android Gradle `assembleDebug` 成功，aapt 读到 versionCode 170 / versionName 1.7.0；HarmonyOS hvigor 成功，HAP module.json 读到 versionCode 1700000 / versionName 1.7.0；macOS 两个 zip 重新打包并检查 ASAR/条目；iOS 只更新版本字符串和重新压源码 zip，仍未在 Xcode 编译。
- Windows 的 `release/LANLink-Server.exe --version` 输出 `LANLink Server 1.7.0`，两个 exe 的 FileVersion 分别为 1.7.0.0 / 1.7.0；`/api/health` 和 `/api/public/config` 的版本经测试断言为 1.7.0。跨平台构建输入：Node 四个官方 tarball 的 SHA-256 对照官方 `SHASUMS256.txt`；Bun 目标运行时来自 npm `@oven/bun-linux-x64` / `-linux-aarch64` / `-darwin-x64` / `-darwin-aarch64` 1.5.0；Electron 两个 Linux zip 对照镜像 `SHASUMS256.txt`。

### v1.7.0 构建与产物（15 个附件含清单）

| 发布文件 | 字节数 | SHA-256 | 说明 |
| --- | ---: | --- | --- |
| `LANLink-Server.exe` | 322,330,108 | `1df7f4c725ef1507d43c6dfea4c6bb7171df68b922059b22b5fdef15e5f11e49` | Windows x64，FileVersion 1.7.0.0 |
| `LANLink-Client.exe` | 259,142,790 | `1a38a05463e93f5fc3665e59bdf5b770abfeb61aaf866706d798473a8bd23d50` | Windows x64，FileVersion 1.7.0 |
| `LANLink-Server-Linux-x64` | 361,551,690 | `4caa6f6fa910158e11e8221e19b854a7d50c38e1bbe9287bd2086718c68fac29` | ELF x86-64，内嵌 linux-x64 DSH + frpc |
| `LANLink-Server-Linux-arm64` | 339,153,399 | `0a3af29abcdc6340a271c102fdf158621022c888499913db21e2c819efae0e23` | ELF AArch64，内嵌 linux-arm64 DSH + frpc |
| `LANLink-Server-macOS-x64` | 316,620,487 | `e1488e6e95c0cb9c9bf540a5334d2ec7f2fa75a49b4629e475d2ecce46ae3fe0` | Mach-O x86-64，未签名/未公证 |
| `LANLink-Server-macOS-arm64` | 299,944,435 | `3586375b17174ae597fd580a30b6b0670211d809677fd19cb5487be1a3ea26c4` | Mach-O arm64，未签名/未公证 |
| `LANLink-Server-HarmonyOS-PC-arm64.tar.gz` | 267,001,404 | `9665714a208df5e2444c7f4a162b8ba662e6329e9281c4bcdfd8a11c95d854a1` | tar.gz，arm64 Linux 服务端 + `start-lanlink.sh` + README；仅限宿主提供 Linux 兼容环境的 HarmonyOS PC |
| `LANLink-Client-Linux-x64.tar.gz` | 313,383,116 | `f1525d35bd8d0d47474701b3c95f55a9807792e91f52e56c343e2b1a3eedde63` | Electron 45.8.2 便携目录，71 条目，含 linux-x64 DSH 与 setuid chrome-sandbox |
| `LANLink-Client-Linux-arm64.tar.gz` | 309,555,071 | `673ae2ea8a2a8a0e0cbfca3edc5a1bcae2961ad9ce4a3df177a6f5fadce85f7f` | Electron 45.8.2 便携目录，71 条目，含 linux-arm64 DSH |
| `LANLink-macOS-1.7.0-x64.zip` | 125,043,331 | `0a8fc645952f17f0d2a51ad36e5b73efc68c46c7c34d1a62640f067974b3d7ec` | Electron 45.8.2 连接壳，未在 Mac 启动 |
| `LANLink-macOS-1.7.0-arm64.zip` | 120,730,658 | `fa1bb490b00a706a088c2457188fa8055f3e85646b7199ff980a65e6636785fe` | Electron 45.8.2 连接壳，未在 Mac 启动 |
| `LANLink-Android-1.7.0.apk` | 1,277,171 | `f03a80315e70f9277e3912f20653267097cc2c63d0381e9d6cd3f6bc646aee5b` | WebView 壳，调试签名，versionCode 170 / 1.7.0 |
| `LANLink-HarmonyOS-1.7.0.hap` | 167,181 | `37292c50508635b9accda09a64d5f8e053264017f5d855ecc6be5ca6b2533f61` | ArkUI/ArkWeb，未签名，versionCode 1700000 / 1.7.0 |
| `LANLink-iOS-1.7.0-source.zip` | 9,497 | `4a4a14a7ea56862031cf85424cd2e838466e1cc767b5b24dd8b60eee00078a9b` | 仅 Xcode 工程 + Swift/Info.plist，**不是 IPA** |
| `SHA256SUMS.txt` | 1,314 | `7f31a93cb37b120b2d200bcf4edf39f56f22e8589714fa1f6934acfb088c1955` | 上列 14 个产物的 SHA-256，LF 换行、每行两空格 |

### v1.7.0 运行与验证边界

- **Linux 客户端**由 `client/` 完整 Electron 源码打包，并非手机 WebView 壳；`client/main.cjs` 未对 Linux 禁用 AI 工作主机管理入口，但未在 Linux 实际验收；`remoteDesktop.supported` 与 `ensureRemoteInputProc()` 仅对 `win32` 生效，Linux **不能**作为远程桌面控制端或被控端。
- **HarmonyOS PC arm64 包**不是原生 HAP，也不提供 HarmonyOS 原生 Node 服务。它的前提是 HarmonyOS PC 的 Linux 兼容环境/融合开发引擎能直接执行 ARM64 Linux ELF；兼容层是否可用、网络/防火墙、共享目录权限与自启动取决于华为系统配置，本机未验证。`mobile/harmony` 现有 HAP 仅为手机/平板客户端（无 2in1 声明）。
- 四个非 Windows DSH 运行时由每目标隔离的 npm 依赖树（293 包）和目标 Node 二进制生成；manifest 中 version 固定为 0.3.0-rc.4、node 为 v26.13.1，测试核对归档大小与 SHA-256。Windows 运行时 150,161,868 B / `04cf6f8bfe9f2606febef4f53a8a76811b428419d179233474ee4ec816d02841`（299 包）；目标平台库如 `node-addon-require-builtin`、`@img/sharp-*`、`@koromix/koffi` 等仅供参考，未运行验证。
- **FRP 跨平台资产**从官方 frp v0.72.1 Go module 以 Go 1.27.5、`-tags noweb -trimpath -ldflags "-s -w"`、`CGO_ENABLED=0` 交叉编译后 gzip，不是官方预编译二进制，不能宣称与官方 release 资产哈希相同。gzip 资产 SHA-256：linux-amd64 `7e5d941223fbc0a262295c8dfd76e7324c8f25f2a73c90bd3650c3ddb2feefe0`（6,748,323 B）、linux-arm64 `d2ff288e8a828af8f7430d3e07fb1b9d8407a6507fec0f4a0a5468ed34c02ce7`（5,955,481 B）、darwin-amd64 `a978184d81575f646af975ee89c93a717ccef91114f28a23de7e65cc81292258`（6,751,393 B）、darwin-arm64 `4a9ca4e78d02ba19c8a1b52824dd5899ac138293620557667509993f8963837f`（6,085,303 B）。Windows 原 `assets/frp/frpc.exe.gz` 保留为 Windows 官方 0.72.1。非 Windows frpc 只能做元数据/归档检查，**未在目标机运行**，不能声称跨平台 FRP 隧道已实测。
- 所有新服务端仍以同一源码的 Bun 单文件编译，监听/安全边界不变（明文 HTTP/WS、无 TLS、默认可信网络）；frpc 首次启用解压到 `<dataDir>/frp/bin/frpc` 并设置 0755。发布包未签名；Linux 客户端 tar 中 `chrome-sandbox` 置 4755，经不理解权限的介质复制后需重新解压，可信内网可用 `./LANLink --no-sandbox` 兜底但隔离更弱。安装、命令行、系统依赖与 systemd 示例见 [LINUX.md](LINUX.md)。
- 旧的 v1.6.0 及以下未验证项继续适用：真实 Chromium/Electron 窗口和屏幕采集/输入注入、真实在线 LLM Key、跨公网 frps、真实双机 WebRTC/摄像头/通知等均未验证。以下保留 v1.6.0 当时的历史记录，其产物已被 v1.7.0 替换，不应再作为下载清单。

---

## v1.6.0 — 历史版本（2026-12-29）

验证目录：`E:\dsh model\lanlink`；环境：Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2、electron-builder 26.18.0、JDK 21、Android SDK 35 / Build Tools 35、Gradle 8.11.1、hvigor 6.26.8、HarmonyOS SDK 26.0.0.38 Beta。**没有 Mac / Xcode，也没有 Android/HarmonyOS/iOS 真机**。

### 结论（2026-12-29）

- `bun run test:all` 退出码 0：`bun test tests` **47 个测试通过、0 失败、784 条断言**；`bun run test:ui` **23 步冒烟全部通过，0 条 console.error**。`tests/frp.test.mjs` 中版本断言已更新为 1.6.0，服务端/Web/插件/AI/远程桌面/v1.5 的原有覆盖没有回归。UI 仍由 happy-dom + 生产 bundle 执行，不是真实 Chromium/Electron 窗口。
- `bun run test:client` 两个 Electron 主进程 mock 场景 PASS：首次连接 LAN HTTP 地址会保存服务器并重启，重启后按保存的 LAN 服务器设置安全来源并直接加载。`bun run runtime:verify` 退出 0：真实内置 DSH 0.3.0-rc.4 对本地 mock Messages API 完成回复（15,407 ms），模型 deepseek-flash、thinking 启用且 `effort=max`，`toolNames` 为 `lanlink_server_time`、`web_search`、`web_fetch`，请求含人格与 19,872 字节 PNG 图片块，返回 `MOCK_VISION_OK`；团队时钟工具对有效/无效 IANA 时区分别返回有效时间与中文错误。两次运行日志在 `.tools/test-client-v160.log` 与 `.tools/runtime-verify-v160.log`。仍只用本地 mock，未验证真实在线 LLM。
- Windows 的 `LANLink-Server.exe` 与 `LANLink-Client.exe` 已重建为 v1.6.0（FileVersion 1.6.0.0 / 1.6.0，`--version` 输出 `LANLink Server 1.6.0`）。Android Gradle `assembleDebug` 成功，aapt 读到 versionCode 160 / versionName 1.6.0；HarmonyOS hvigor 构建成功，HAP 的 module.json 读到 versionCode 1600000 / versionName 1.6.0、min/targetAPIVersion 26、compileSdkVersion 26.0.0.38。macOS 两个 zip 由 `scripts/build-macos-portable.py` 生成并通过结构/ASAR 完整性检查；iOS 只生成源码 zip。产物见下表。
- **未验证**：iOS 工程没有在 Mac/Xcode 上编译或签名，也没有 IPA；macOS app 没有在真实 Mac 启动；Android APK 和 HarmonyOS HAP 没有安装到真机，未测试系统通知/通知点击、摄像头/麦克风权限、文件选择/下载、WebRTC 音视频通话、后台切换、弱网、旋转或多端同步。真机/真 Mac 的结论必须由用户按 [MOBILE.md](MOBILE.md) 的手工清单补做；当前仅能确认构建与静态元数据，不能承诺 iOS 工程可无改动编译。
- 签名边界：Windows exe 未签名；macOS zip 未做开发者签名/公证；Android APK 是调试签名；HarmonyOS HAP 未签名；iOS 只有需用户自配 Team/Bundle ID 的 Xcode 源码。`docs/mobile-ci.yml` 只是模板，仓库没有启用 GitHub Actions，本次未运行模板。

### v1.6.0 构建与产物

| 发布文件 | 字节数 | SHA-256 | 说明 |
| --- | ---: | --- | --- |
| `release/LANLink-Server.exe` | 322,329,084 | `0df5a375fca664ee8c70147309b4d5c94ebc2f46361f733b49981fdc4fc29318` | Windows x64，FileVersion 1.6.0.0 |
| `release/LANLink-Client.exe` | 259,142,520 | `bfda7b1713f7292dd54d338dc2ef4f9669789bb53d225013abc5e13f46ffde72` | Windows x64，FileVersion 1.6.0 |
| `release/LANLink-macOS-1.6.0-x64.zip` | 125,043,329 | `00f21b1169cea546634fbdbc583d5719eb82e5a56cbf55cfa8766c5f9f0a5e7b` | Electron 45.8.2，未签名/未公证，未在 Mac 启动 |
| `release/LANLink-macOS-1.6.0-arm64.zip` | 120,730,656 | `d0b9e3b2fc9e9f6e5b4946add35e0d62f2205c2e61d31474c63db8d95d8c506f` | Electron 45.8.2，未签名/未公证，未在 Mac 启动 |
| `release/LANLink-Android-1.6.0.apk` | 1,277,171 | `a83ae3490fbb5856036882777fdd77d2777f4adf83a4590f665292c9af600d26` | WebView 壳，调试签名，versionCode 160 / 1.6.0 |
| `release/LANLink-HarmonyOS-1.6.0.hap` | 167,181 | `062ba56022a4e75676352913b31b2182ec919aef95e0d9a341cd02b6c6168190` | ArkUI/ArkWeb，未签名，versionCode 1600000 / 1.6.0 |
| `release/LANLink-iOS-1.6.0-source.zip` | 9,497 | `1e624d5f1046c5dd84078885955c2a79974284f89996b4600dc472234915bf02` | 仅 Xcode 工程 + Swift 源文件/Info.plist，**不是 IPA** |
| `release/SHA256SUMS.txt` | 641 | `40af407f4f92f427491fe4c8f5fe5b8197e5d89ba85decd26bcfea7d73555add` | 上方 7 个产物的综合校验清单，LF 换行 |

- Android 用 JDK 21、仓库本地 Android SDK 35、Gradle 8.11.1 构建；先前失败是默认用户目录 `debug.keystore.lock` 不可写，把 `ANDROID_USER_HOME` 指到可写本地目录后 `BUILD SUCCESSFUL`。APK 的 minSdk 26、targetSdk 34、compileSdk 35、label LANLink。
- HarmonyOS 用仓库本地 SDK 26.0.0.38 Beta 与 hvigor 6.26.8 构建；需正确设置 `OHOS_BASE_SDK_HOME` 根目录与 `NODE_PATH`（见 [MOBILE.md](MOBILE.md)），最终生成未签名 HAP。HAP 内容含 module.json、ArkTS 资产与 rawfile 连接页。
- iOS 源码 zip 包含 `LanLink.xcodeproj/project.pbxproj`、共享 scheme 以及 `ContentView.swift`、`WebViewContainer.swift`、`LanLinkApp.swift`、`Info.plist` 共 6 个条目；只做了 ZIP 清单与 XML/plist 静态检查。Swift 源码未编译，没有签名证书。
- 构建日志在 `.tools/build-v160.log`、`.tools/android-gradle-build-v160.log`、`.tools/harmony-build-v160.log`；macOS 检查记录在 `.cache/verify_macos_outputs.py`。`.tools/` 是本地工具链缓存，不进入仓库。

### v1.6 新增范围与边界

- 实现四个原生连接壳：macOS 精简 Electron 壳、Android WebView 壳、HarmonyOS ArkWeb 壳与 SwiftUI/WKWebView iOS Xcode 工程；它们先在本地连接页填写任意 LAN/公网 http(s) 服务器地址并探测 `/api/health`，随后加载同一套响应式 Web UI。手机端桥接系统相机/麦克风权限、文件选择、下载（Android）和运行期通知；iOS 桥接 Web Notification 到本地通知、外部链接交系统。
- 原生壳复用 Web UI 与既有 API/WS，不新增 IM 协议、离线推送、端到端加密或消息同步机制；macOS 精简壳不含 Windows 的 AI 工作主机、远程桌面屏幕采集/输入注入 bridge。手机/macOS 端不自动登记为 AI 工作主机，不能作为远程桌面被控端或执行控制输入。
- 旧的 v1.5.0 及以下未验证项继续适用：真实 Chromium/Electron 窗口和屏幕采集/输入注入、真实可用的在线 LLM Key、跨公网 frps、真实双机 WebRTC/摄像头/通知等尚未在本机验证。v1.6 只增加构建、元数据和静态检查，未声称真机通过。

---

## v1.5.0 — 历史验证记录（2026-12-28）

验证目录：`E:\dsh model\lanlink`；环境：Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2、electron-builder 26.18.0、happy-dom 21.0.4。

### 结论

- `bun test tests` 退出码 0：**47 个测试通过、0 失败、784 条断言**（13 API/WS + 4 AI + 3 AI 主机 + 4 v1.2 内置 DSH 能力 + 7 服务端插件 + 9 远程桌面 + 4 v1.5 注册/员工/群协作 + 3 FRP）。随后 `bun run test:ui` 退出 0：**23 步 UI 冒烟全部通过，0 条 console.error**；第 21–23 步新增注册审核队列与通过后登录、管理员把在线电脑绑定为带人格和技能的员工 Agent、公网接入面板保存配置且不回显令牌。`bun run test:client` 的 first/saved 两个分支通过。
- `bun run runtime:verify` 退出 0：真实内置 DSH 0.3.0-rc.4 对本地 mock Messages API 发出请求并完成回复（约 13.98 秒），`toolNames` 为 `lanlink_server_time`、`web_search`、`web_fetch`，`thinking` 启用且 `effort=max`，请求包含人格与图片块，最终返回 `MOCK_VISION_OK`。该验证仍使用本地 mock，不代表真实在线模型会主动调用工具。
- FRP：`tests/frp.test.mjs` 3 个用例 / 55 条断言通过（8.73 秒）。除配置校验/令牌只写不读/内置 frpc 解压外，还用本机 `.cache/frp/frps.exe` 与随包协议一致的 frpc 启动**真实 loopback frps + frpc TCP 隧道**：经远端端口访问 `/api/health` 得到 1.5.0，修改端口会重启 frpc 并切换隧道，停止后旧端口关闭（该用例 8.10 秒）。这是回环地址的真实进程互通，不是公网 IPv4、云安全组或防火墙验证。
- v1.5.0 两个 exe 已重建并核对版本/哈希/嵌入资源；客户端 asar package version 为 1.5.0，`resources/dsh-runtime.tar.gz` 与 `runtime/dsh-runtime.tar.gz` 同为 150,161,868 字节、SHA-256 `04CF6F8BFE9F2606FEBEF4F53A8A76811B428419D179233474EE4EC816D02841`；服务端 `--version` 输出 `LANLink Server 1.5.0`，`/api/health` 与 `/api/public/config` 返回 1.5.0。
- 用构建后的 `LANLink-Server.exe` 在 `127.0.0.1:3239` 隔离运行（`.tools/verify-v150-data`，结果 `.tools/verify-v150-result.json`）：首页/JS 哈希与 dist 一致且包含 v1.5 界面文案；未登录访问 `/api/admin/frp` 返回 401；管理员登录改密后，`/api/admin/frp` 报告内嵌 frpc 0.72.1 可用并解出 17,434,624 字节的 `MZ` 可执行文件；保存 frps 地址、端口、令牌和公网端口后，返回推导出的 `http://203.0.113.10:3210`，令牌不回显，重新读取仍只有 `hasToken:true`。切换为审核模式后，dave 提交申请得到 `pending` 且不能登录；管理员在队列中看到并通过后，dave 才能登录。创建 bob、登记主机并通过主机 WebSocket 连接后，管理员把主机绑定为“交付员工·小博”（含人格与技能），`/api/org` 显示员工在线；管理员创建群并 @ 该员工，主机 WebSocket 收到包含员工名、技能、人格与指令的 `host:run`（`job.userId` 为主机所属用户），回传 `host:result` 后管理员实时收到员工回复且历史可查。临时进程与数据目录已清理。
- **仍未验证**：真实公网 IPv4 的 frps、云服务器/安全组/防火墙、跨 NAT 连通、真实域名与 HTTPS 反代；真实可用 LLM Key 的在线回答或模型自主工具调用；真实 Chromium/Electron 窗口、真实桌面屏幕采集与 Windows 输入注入、真实第二台设备/双机协同、真实麦克风/摄像头、WebRTC 或系统通知。v1.5 的编译后 exe 冒烟使用真实 HTTP/WS 与脚本模拟的设备主机（不是真实 Electron 员工电脑执行 DSH），FRP 公网链路只做了本机回环真实进程验证；两个 exe 均未签名。

### v1.5 新增自动化覆盖

- `tests/v15.test.mjs`（4 个用例）：管理员选择关闭/审核/开放注册，审核通过后才能登录；管理员把电脑绑定为带名称、人格与技能的员工，任务只发送到绑定主机；管理员把员工加入群，@ 触发对应电脑执行，员工回复可 @ 同事接力；员工间自动接力到 8 条后停止，新的真人消息重置计数。
- `tests/frp.test.mjs`（3 个用例）：管理员 API 的配置校验、令牌只写不读与推导公网地址；没有外部二进制时从服务器模块解压内嵌 frpc（17,434,624 字节、`MZ`、版本 0.72.1）；真实回环 frps + frpc 的 TCP 代理、远端端口修改重启和停止关闭端口。
- `tests/ui-smoke.mjs` 第 21–23 步：申请注册后等待审核、管理员在界面通过；管理员通过界面把在线电脑设为带人格和技能的员工 Agent；管理员保存 FRP 配置、查看推导地址且界面/响应不泄露令牌。

### v1.5.0 构建与产物

最终构建：`bun run build`（web:build → web:embed → build:server → build:client），退出 0。前端：`web/dist/assets/app.js` 567,993 字节（SHA-256 `93F7B36B7457B94C1C95B194CAE5F50CAE4FCBB62022151C937FC65940533837`）、`web/dist/assets/app.css` 139,228 字节（`ED8A1E5907C661A97018946545E575E6107EE74F950845A364DAE90243E0B839`）、`index.html` 519 字节（`9D820D61EA77205E3080BC97CF947E751FA8AC9D8DB4B840DE3C947653726930`）；嵌入 3 个文件、707,740 字节（`embedded-web.mjs` 944,103 字节，SHA-256 `9C3CA392D41C251D9236E55C8E0B80AA313B14D66995CA2D1049A065039A3859`）。`embedded-frp.mjs` 8,712,232 字节（SHA-256 `FEA559718B52D2CBB3C56315627B1354D0412EE13CF5EE2FAA89C21E19D74E56`）。`runtime/dsh-runtime.tar.gz` 150,161,868 字节，SHA-256 `04CF6F8BFE9F2606FEBEF4F53A8A76811B428419D179233474EE4EC816D02841`。

| 产物 | 字节数 | SHA-256 | FileVersion |
| --- | ---: | --- | --- |
| `release\LANLink-Server.exe` | 322,329,084 | `D590DC391A714F4F89769CAD66112B98B1015976D3A406E5FD7103F10A602FFE` | 1.5.0.0 |
| `release\LANLink-Client.exe` | 259,140,981 | `C33B3741A47297A5582DA0991C7BA4CBCED5B97CD592A15B9F43264125E4B10E` | 1.5.0 |
| `release\SHA256SUMS.txt` | 170 | `8F61D18BDF6C0E990338C649E77E60430830E2A379BAB6BEB8D3E5ECF0DC2BBF` | — |

- 客户端 `build-out/win-unpacked/resources/app.asar` 91,131 字节（SHA-256 `9EC19F1480C09F021606A3A689A1955B3332C900B1513CFFE17AB092C59AA329`），10 个条目，package.json version 1.5.0；含 `client/remote-input.ps1`、`client/main.cjs`、`client/preload.cjs`、共享 AI 主机与 DSH 适配模块。客户端资源中的 DSH 归档与服务端/仓库归档同哈希。
- 编译后服务端冒烟结果保存在 `.tools/verify-v150-result.json`：实际返回的 `/assets/app.js` 为 567,993 字节、SHA-256 `93f7b36b7457b94c1c95b194cae5f50cae4fcbb62022151c937fc65940533837`，与 dist 一致且包含 v1.5 界面字符串；内嵌 frpc 解压、审核注册、员工绑定、群 @ 指令、员工回复与历史链路均成功。`SHA256SUMS.txt` 已按新 exe 哈希重建（170 字节，LF）。

### 边界

- FRP 仅提供 frpc 客户端；frps 需在拥有公网 IPv4 的服务器另行部署，且未自动配置云安全组、NAT 或 TLS。公网入口默认明文 HTTP/WS，必须自行加 HTTPS 反代或 VPN、强 FRP 令牌、审核注册和安全组限制；`publicUrl` 是配置显示值，不是服务器探测结果。真实公网连通性尚未验证。
- 审核模式没有邮件/短信验证、邀请码、申请过期或提交限流；员工 Agent 群聊会把最近聊天记录和成员名单发给模型；`skills` 是文字规范，不执行代码也不继承管理员的服务端插件。员工绑定主机离线时任务不会回退到其他电脑；自动接力上限 8 条，没有 token/费用预算；没有任务重试或跨主机转移。
- v1.4.0 及更早版本的边界仍适用：远程桌面/实际屏幕采集与输入注入、真实 Chromium/Electron 窗口、真实双机网络、真实音视频/摄像头、系统通知与签名验证仍属手工验证范围；所有 UI 结论来自 happy-dom + 生产 bundle，exe 未签名。

---

## v1.4.0 — 历史验证记录（2026-12-25）

验证目录：`E:\dsh model\lanlink`；环境：Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2、electron-builder 26.18.0、happy-dom 21.0.4。

### 结论

- `bun test tests` 退出码 0：**40 个测试通过、0 失败、608 条断言**（13 API/WS + 4 AI + 3 AI 主机 + 4 v1.2 内置 DSH 能力 + 7 服务端插件 + 9 远程桌面）。随后 `bun run test:ui` 退出 0：**20 步 UI 冒烟全部通过，0 条 console.error**。`bun run test:client` 的 first/saved 两个分支通过（仍为既有首次连接保存与已保存服务器检查）。
- `bun run runtime:verify` 退出 0：真实内置 DSH 0.3.0-rc.4 加载管理员启用的团队时钟与会议纪要插件，向本地 mock Messages API 声明 `lanlink_server_time`、`web_search`、`web_fetch`，`thinking` 启用且 `effort=max`；收到 19,872 字节 PNG 图片块并完成回复，约 15.5 秒。该验证仍用本地 mock，不代表真实在线模型会主动调用工具。
- v1.4.0 两个 exe 已构建。服务端尾部 `LLDSH001` 归档 150,161,868 字节、SHA-256 `04CF6F8BFE9F2606FEBEF4F53A8A76811B428419D179233474EE4EC816D02841`，与 `runtime/dsh-runtime.tar.gz` 及客户端资源中的归档一致；客户端 `app.asar` 的 package version 为 1.4.0，包含 `client/remote-input.ps1`。
- 用构建后的 `LANLink-Server.exe` 单独启动在 `127.0.0.1:3238`（隔离目录 `.tools/verify-v140-data`）：`/api/health` 与 `/api/public/config` 返回 1.4.0；内嵌首页与 `/assets/app.js` 可访问且 JS 哈希与 dist 相同；未登录访问 `/api/remote/sessions` 返回 401。登录、改密并创建 bob 后，两台 capable Windows 设备分别通过 `/ws/remote` 注册，管理员请求控制 Bob PC，Bob 同意后会话 active/control，管理员发送文本“你好”并由 Bob 收到转发，结束会话后双方收到 ended、历史含该会话。临时进程与数据目录已清理。
- **仍未验证**：真实 Chromium/Electron 窗口、真实桌面屏幕采集与 Windows 输入注入、真实第二台设备/双机网络、真实可用 LLM Key 的在线回答或模型自主工具调用、真实麦克风/摄像头、WebRTC 或系统通知。远程桌面 UI 结论来自 happy-dom + mock 桌面 bridge + 生产 bundle；后端测试只使用 WebSocket 与 JPEG 文件头夹具；两个 exe 均未签名。

### v1.4 新增自动化覆盖

- `tests/remote.test.mjs`（9 个用例）：`/api/remote/sessions` 与 `/ws/remote` 需要登录；设备注册、capable、跨用户设备 ID 占用与共享偏好门禁；拒绝 / 取消 / 过期 / 陈旧响应；仅查看会阻断输入但仍转发主机 JPEG 帧；控制模式转发清洗后的鼠标 / 滚轮 / 键 / 中文文本输入，并允许两台控制设备同时查看 / 控制同一主机；待确认 60 秒超时；历史只返回参与者且不包含 pending/active；登出 / 断线结束会话并把设备标为离线。
- `tests/ui-smoke.mjs` 第 19–20 步：mock Windows 桌面 bridge 下打开远程页，设备注册、两块 mock 屏幕来源与主屏选择、共享偏好保存；Bob 以独立账号登录后出现 Alice 的设备卡，发起控制请求并带备注，Alice 的逐次授权弹窗显示请求 / 备注并支持拒绝、仅允许查看、允许控制；同意后 overlay 显示模式与 peer，输入仅在 control 放行，收起不结束会话，结束后清理 active/pending 并显示历史。还验证拒绝、仅查看降级、`capture_failed` 结束与 0 条 console.error。
- 现有 `bun run test:client` 覆盖 Electron 主进程安全来源 / 连接分支；本轮未新增真实 Electron 窗口、屏幕采集、`remote-input.ps1` 注入或双机自动化。远程桌面流程由上面的真实 HTTP/WS 集成测试和编译后 exe 冒烟覆盖。

### v1.4.0 构建与产物

最终构建：`bun run build`（web:build → web:embed → build:server → build:client），退出 0。前端：`web/dist/assets/app.js` 539,616 字节（SHA-256 `5F79C58DF6D239FA46F42EF159BC6780A080A9EB7E1C064C29BF8DBEE09A829A`）、`web/dist/assets/app.css` 134,373 字节（`8C5953191F9EA8DB6588DD29E3903662C2959D0D0678AEFC2C1BED5414B90E74`）、`index.html` 519 字节（`9D820D61EA77205E3080BC97CF947E751FA8AC9D8DB4B840DE3C947653726930`）；嵌入 3 个文件、674,508 字节（`embedded-web.mjs` 899,791 字节，SHA-256 `A35324D9AA23C4D118F22417ECA666549D5E736503E5CE2EF46355106CF4974A`）。`runtime/dsh-runtime.tar.gz` 150,161,868 字节，SHA-256 `04CF6F8BFE9F2606FEBEF4F53A8A76811B428419D179233474EE4EC816D02841`。

| 产物 | 字节数 | SHA-256 | FileVersion |
| --- | ---: | --- | --- |
| `release\LANLink-Server.exe` | 313,542,140 | `26B6620B7C99BED7F44B05BE3C6EB8AE20CD05C19AAE7E4F432734D09CA269D9` | 1.4.0.0 |
| `release\LANLink-Client.exe` | 259,144,168 | `B9CF099E9EB6C39A22BF55FAA6FECE8147AE777F2E7FE5B06D2AD339A760F2E6` | 1.4.0 |
| `release\SHA256SUMS.txt` | 170 | `76578190DF0930D3816ADEA82C37665CE4FF9841DD06A29FAA70857C5FB0B6D0` | — |

- 服务端 `--version` 输出 `LANLink Server 1.4.0`；`/api/health` 与 `/api/public/config` 均返回 version 1.4.0。最终构建服务端尾部归档边界：offset 163,380,224 + length 150,161,868 + 48 = 313,542,140；`inspectBundledRuntime` 返回 `kind:"appended"` 且哈希一致，客户端资源 `dsh-runtime.tar.gz` 哈希相同。
- 客户端 `build-out/win-unpacked/resources/app.asar` 91,131 字节（SHA-256 `86E8FDBB186C51420F7CD2C44476BE07D4BCA541F64B875A148AFABFD0958AE1`），10 个列表条目，package.json version 1.4.0；含 `client/remote-input.ps1`（3387 字节）以及带远程 bridge 的 `client/main.cjs` / `client/preload.cjs`。
- 编译后服务端冒烟结果保存在 `.tools/verify-v140-result.json`：服务端实际返回的 `/assets/app.js` 为 539,616 字节、SHA-256 `5f79c58df6d239fa46f42ef159bc6780a080a9eb7e1c064c29bf8dbee09a829a`，与 dist 一致且包含远程 UI 字符串；远程请求 / 同意 / 文本输入 / 结束 / 历史链路成功。`SHA256SUMS.txt` 已按新 exe 哈希重建（170 字节，LF）。

### 边界

- 远程桌面只要求登录，不按好友或群隔离：所有登录用户可见全部已注册设备；默认 `allowAssist` / `allowControl` 开启仅表示允许别人发请求，每次仍需目标用户同意。设备能力由客户端自报，只有 Windows Electron 客户端支持采集与输入；浏览器 / 手机仅显示设备列表。
- 屏幕与输入都经明文服务器中转，无端到端加密；主机共享整块屏幕，无隐私幕布、窗口限定、水印、音频、剪贴板、文件传输或录制。控制输入经 `client/remote-input.ps1` 以当前 Windows 用户权限调用 SendInput，不绕过 UAC；`capable` 为客户端自报，token 位于 WebSocket 查询参数。
- 远程桌面的自动化只覆盖服务器协议、状态机与 mock 桌面 bridge UI；没有真实屏幕内容、实际鼠标键盘效果、GPU/DPI/输入法、高延迟丢帧、长时间运行或双机 NAT/防火墙验证。管理员或能抓包的人可看到并注入远程会话。
- v1.3.0 及更早版本的边界仍适用：插件为受信任服务端代码、无 OS 沙箱；AI 无真实在线模型工具调用验证；无真实 Chromium/Electron 像素级 UI、真实音视频/摄像头、系统通知或双机 WebRTC 验证；exe 未签名。

---

## v1.3.0 — 历史验证记录（2026-12-24）

验证目录：`E:\dsh model\lanlink`；环境：Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2、electron-builder 26.18.0、happy-dom 21.0.4。

### 结论

- `bun run test:all` 退出码 0：**31 个测试通过、0 失败、523 条断言**（13 API/WS + 4 AI + 3 AI 主机 + 4 v1.2 内置 DSH 能力 + 7 服务端插件）；随后 **18 步 UI 冒烟全部通过**，0 条 console.error。`bun run test:client` 的 first/saved 两个分支通过。
- `bun run runtime:verify` 退出 0：**真实内置 DSH 0.3.0-rc.4** 使用 `PluginService` 中安装并启用的团队时钟 DSH 工具与会议纪要提示词技能，在发往本地 mock Messages API 的请求里声明 `lanlink_server_time`、把会议纪要技能加入 system；随后用真实绑定后的 `@deepseek-ai/dsh-tools` 执行团队时钟：Asia/Shanghai 返回带时区与 ISO 8601 的当前时间，`Not/A_Real_Zone` 得到“无效的 IANA 时区”提示。单次验证约 6.0 秒。
- v1.3.0 两个 exe 已构建。服务端 exe 尾部 `LLDSH001` 归档 150,161,868 字节、SHA-256 `04CF6F8BFE9F2606FEBEF4F53A8A76811B428419D179233474EE4EC816D02841`，与 `runtime/dsh-runtime.tar.gz` 相同；客户端资源中的归档哈希也一致，`app.asar` 的 package version 为 1.3.0 且含插件感知的 `shared/dsh-proc.mjs`。
- 用构建后的 `LANLink-Server.exe` 单独启动在 `127.0.0.1:3237`（隔离目录 `.tools/verify-v130-data`）：内嵌首页与 `/assets/app.js` 可访问且 JS 哈希与 dist 相同；管理员 API 安装团队时钟后，成员市场恰为该 1 项；启用后生成绝对路径的服务器运行时补丁；管理员卸载后市场为空、启用清零，对已卸载插件启用返回 404，之后彻底删除成功。临时进程与数据目录已清理。
- **仍未验证**：真实可用 LLM Key 的在线回答与模型自主工具调用；真实 Chromium/Electron 窗口；真实麦克风/摄像头、WebRTC、系统通知；真实第二台设备/双机网络；真实公网或恶意插件包效果。运行时验证用本地 mock Messages API，UI 结论来自 happy-dom + 生产 bundle；两个 exe 均未签名。

### v1.3 新增自动化覆盖

- `tests/plugins.test.mjs`（7 个用例）：空市场与管理员权限、未安装插件不能启用；管理员安装内置团队时钟触发 `plugins:update`、生成绝对路径 patch、成员逐项启用/停用及启用后被 AI 主机选择强制为服务器；服务器卸载清除工具与全部用户启用、已安装时拒绝删除、重装、上传提示词技能后注入 system prompt；上传包卸载/从归档重装/永久删除；畸形归档、原生 DSH bundle、缺入口、越界 patch 引用被拒绝；自定义 DSH patch 的绝对路径改写与依赖链接；启用插件对应的 patch 或模块目录缺失时在启动 DSH 前抛出 `DSH_PLUGIN_MISSING`（不再静默忽略），以及内置标识卸载并彻底删除后仍拒绝上传包占用。
- `tests/ui-smoke.mjs` 14–18 步：初始市场为空；管理员在“服务端插件”安装内置团队时钟；成员只看到已安装的 1 项并可启停（上下文立即生效）；管理员卸载后全市场隐藏且启用清零、重装不自动恢复个人启用；上传提示词 `.tgz` 后成员立即可见；彻底删除后重新登录仍不存在；成员页没有上传/任意安装入口。
- `scripts/verify-dsh-runtime.mjs` 扩展到真实插件加载：验证 `toolNames` 包含 `lanlink_server_time`、`web_search`、`web_fetch`，system 含会议纪要技能；真实 `Intl.DateTimeFormat('zh-CN', … Asia/Shanghai)` 输出与无效时区提示被记录到 `.tools/dsh-runtime-verify.json`。过程中实际捕获并修复了可选参数字段 `required:false` 触发的 DSH `JsonSchemaError`（该字段已省略），然后重新通过。此检查不代表真实模型一定会调用工具。

### v1.3.0 构建与产物

最终构建：`bun run build`（web:build → web:embed → build:server → build:client），退出 0。前端：`web/dist/assets/app.js` 487,772 字节（SHA-256 `8F4665C92065AE0836A52B7EA75CCC86D4696D449A82C16CF807F189C63BCD71`）、`web/dist/assets/app.css` 113,311 字节（`A527F68C251791E150B4DC5F5F65BB67A256DA60933AACA9974E38607E2334EB`）、`index.html` 519 字节（`9D820D61EA77205E3080BC97CF947E751FA8AC9D8DB4B840DE3C947653726930`）；嵌入 3 个文件、601,602 字节（`embedded-web.mjs` 802,587 字节，SHA-256 `46E97E8B44718302CB094642362C9A69D19BABF0F03143B96D8ACCB91ED3E66C`）。`runtime/dsh-runtime.tar.gz` 150,161,868 字节，SHA-256 `04CF6F8BFE9F2606FEBEF4F53A8A76811B428419D179233474EE4EC816D02841`。

| 产物 | 字节数 | SHA-256 | FileVersion |
| --- | ---: | --- | --- |
| `release\LANLink-Server.exe` | 313,423,868 | `A4BAECBAE9DD9C55D9E2870C59B6A6AA4B547B5754D40FE416026F622537A232` | 1.3.0.0 |
| `release\LANLink-Client.exe` | 259,137,248 | `9D57924420DB32974A1BCCE77A1581F82E8558A10E2ACDEF968A03D07393FDF3` | 1.3.0 |
| `release\SHA256SUMS.txt` | 170 | `5172F60049E097F00D4B138ED55733809D16D16A54AE1D7F499DDFFEF1C22E57` | — |

- 服务端 `--version` 输出 `LANLink Server 1.3.0`；`/api/health` 与 `/api/public/config` 均返回 version 1.3.0。最终构建服务端的尾部归档边界：offset 163,261,952 + length 150,161,868 + 48 = 313,423,868；`inspectBundledRuntime` 返回 `kind:"appended"` 且哈希一致。
- 客户端 `build-out/win-unpacked/resources/app.asar` 77,062 字节、9 个条目，package.json version 1.3.0；提取的 `shared/dsh-proc.mjs` 含 `ensurePluginDependencyLink`、`pluginPatchPaths` 与 `job.skillPrompt`。客户端 `resources/dsh-runtime.tar.gz` 哈希与服务端归档相同。插件界面由服务器嵌入并下发，不依赖客户端额外打包。
- 构建后的服务端实测：管理员初始登录→改密→`GET /api/admin/plugins` 看到 3 个内置目录且 installed=0→安装 `ll-clock`→市场恰为已安装 1 项→成员级启用→运行时 patch 首个 insert 的 name 为存在的绝对路径→管理员卸载→市场为空、userInstalls=0→再启用返回 404→删除成功、stats 清零。

### 边界

- 插件是管理员审阅后上传并执行的**受信任服务端代码**，以服务器进程用户权限运行；无签名、无恶意代码扫描、无权限清单、无 OS 沙箱。上传限制 12 MB（压缩后）/32 MB（解压后）/1200 文件；不自动 npm 安装依赖；仅支持 JSON `--patch`，不支持 DSH 原生 YAML `!!js` 包或 `.tgz` 内预编译原生模块的额外检查。
- DSH 插件与提示词技能只在用户主动启用后加入该用户 AI 任务；强制服务器内置主机（忙时排队）；不改变基础安全 patch、模型、Key 或联网权限。插件扩展仅覆盖 AI 任务，不在普通 IM 消息中执行。
- 无真实在线模型工具调用验证：本地 mock API 只验证了 DSH 声明工具、技能注入和直接执行；模型是否按需选用团队时钟取决于模型。无真实 Chromium/Electron 像素级 UI/双机/语音视频/签名验证；v1.2.0 及更早版本的历史边界仍适用。

---

## v1.2.0 — 历史验证记录（2026-12-24）

验证目录：`E:\dsh model\lanlink`；环境：Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2、electron-builder 26.18.0、happy-dom 21.0.4。

### 结论

- `bun run test:all` 退出码 0：**24 个测试通过、0 失败、380 条断言**（`tests/api.test.mjs` 13 + `tests/ai.test.mjs` 4 + `tests/ai-host.test.mjs` 3 + `tests/ai-v120.test.mjs` 4），随后 **13 步 UI 冒烟全部通过**，0 条 console.error。
- `bun run test:client` 通过（首次连接 LAN 地址后保存并重启、重启后带安全来源开关直接加载两个分支）；`bun run runtime:verify` 退出 0：**真实内置 DSH 运行时**对本地 mock DeepSeek Messages API 发出请求并收到回复。
- v1.2.0 两个 exe 已构建。服务端 exe 尾部确实附带 150,161,868 字节 DSH 归档（SHA-256 `04cf6f8bfe9f2606febef4f53a8a76811b428419d179233474ee4ec816d02841`）；从**构建后的服务端 exe 尾标**解压到全新缓存后，`node.exe` 与 DSH 入口均存在。客户端 `resources/dsh-runtime.tar.gz` 与之同哈希，`app.asar` 含共享适配模块。
- **仍未验证**：真实可用模型 API Key 的在线回答、联网搜索/网页抓取质量；真实 Chromium/Electron 窗口；真实麦克风/摄像头、WebRTC/系统通知；真实第二台设备或双机网络。UI 冒烟中的设备主机回传由脚本通过真实 `/api/ai/hosts/ws` 模拟，不是真实 Electron 窗口；DSH 真实成功路径使用本地 mock Messages API，不是 DeepSeek 在线服务。

### v1.2 新增自动化覆盖

- `tests/ai-v120.test.mjs`（4 个用例）：推理强度/能力旗标与旧默认值迁移（`dsh` → 内置空值、旧默认模型 → `deepseek-flash`）；DSH patch 启用 `web_search`/`web_fetch` 同时 shell/文件工具仍禁用；服务器 exe 尾部归档追加/长度/SHA-256 往返；图片消息以 base64（PNG）、`reasoningEffort=max` 和当前用户 Key 进入设备主机 job。
- `tests/ai.test.mjs`、`tests/ai-host.test.mjs` 同步保留并更新默认模型断言，覆盖管理员人格、公司/个人 Key 加密与尾号、设备主机连接/串行排队/登录失效暂停、失败脱敏与吊销。
- `tests/ui-smoke.mjs` 第 11 步管理后台选择 `reasoningEffort=max`、保存后 `dshCommand=""`；第 12 步确认聊天横幅显示“图片理解 / 联网搜索 / 网页读取 / 深度思考 · max / 内置 DSH”，并断言测试设备主机收到的 `host:run.job` 包含 `reasoningEffort: max`、空 runtime 命令与 profile `sdk-minimal`；第 13 步换设备恢复同一 AI 会话。
- `bun run runtime:verify`（`scripts/verify-dsh-runtime.mjs`）：用真实打包的 DSH 0.3.0-rc.4 + sdk-minimal（`runtime/dsh-runtime.tar.gz`）对本地 SSE mock Messages API 发送一次任务。捕获到 1 次 `POST /v1/messages`，`model: "deepseek-flash"`、`stream:true`、`thinking:{type:"enabled"}`、`output_config.effort:"max"`、工具名 `["web_fetch","web_search"]`、包含人格文案的 system、图片块 `type:"base64"` / `media_type:"image/png"` 且解码 19,872 字节（与 `assets/icon.png` 相同）。返回 `MOCK_VISION_OK：这是邻语 LANLink 的应用图标。`，`finishReason:"completed"`、`dshSessionId:"mock-v120-session-1"`，耗时约 6.3 秒。这验证真实 DSH 的协议、图片块、工具声明、推理参数与成功收集路径；不验证在线服务质量。
- 另用无效 Key 运行真实内置 DSH 曾得到模型侧 401 错误（`Authentication Fails ... status:401`），并确认新增联网插件可加载、无模块缺失；**没有真实成功 Key 的在线调用**。

### v1.2.0 构建与产物

最终构建：`bun run build`（web:build → web:embed → build:server → build:client），退出 0。前端：`web/dist/assets/app.js` 468,260 字节（SHA-256 `313B879AE2AC66A6309D8032791819180A1C21EA80AC5C65C881DD7C7E71CAB9`）、`web/dist/assets/app.css` 102,956 字节（`D2E478D46534C9E5E5898160CB25EF23EDA19C91BB901253DF9C8FB6A4C6199B`）、`index.html` 519 字节（`9D820D61EA77205E3080BC97CF947E751FA8AC9D8DB4B840DE3C947653726930`）；嵌入 3 个文件、571,735 字节（`embedded-web.mjs` 762,763 字节）。`runtime/dsh-runtime.tar.gz` 150,161,868 字节（SHA-256 `04cf6f8bfe9f2606febef4f53a8a76811b428419d179233474ee4ec816d02841`；生成清单 299 个包 + node.exe，压缩前约 348 MB）。

| 产物 | 字节数 | SHA-256 | FileVersion |
| --- | ---: | --- | --- |
| `release\LANLink-Server.exe` | 313,358,844 | `032F241ED2A432BF734349A34D62EADE2116E6BB48830B54BAC9CC30BF952256` | 1.2.0.0 |
| `release\LANLink-Client.exe` | 259,134,815 | `C2495B00FDECEE95B2BA58C091FF74A3F81B9706F227B36D21A8C65010205FA7` | 1.2.0 |
| `release\SHA256SUMS.txt` | 170 | `9690925D44059715DAFA83E5B8AA7FDFBEE78E4E7FF98EEAF45F8FD8F1664747` | — |

- 文件信息：Server ProductName `LANLink Server`；Client ProductName `LANLink-Client`。`release\LANLink-Server.exe --version` 输出 `LANLink Server 1.2.0`。两个 exe 均未签名。
- 服务端尾部归档检查：`inspectBundledRuntime({executablePath})` 返回 `kind:"appended"`、`offset:163196928`、`length:150161868`、上述 SHA-256；`163196928 + 150161868 + 48 = 313358844`。用 `ensureBundledDshRuntime` 只给构建后的 exe 与全新 `.tools/footer-cache-v120` 缓存目录，成功解出 `dsh-04cf6f8bfe9f/node.exe` 与 `node_modules/@deepseek-ai/dsh/lib/bin.js`。
- 客户端资源 `build-out/win-unpacked/resources/dsh-runtime.tar.gz` 150,161,868 字节、哈希一致；`resources/app.asar` 74,017 字节，含 `client/main.cjs`、`client/preload.cjs`、`client/connect.html`、`shared/ai-host.mjs`、`shared/dsh-bundle.mjs`、`shared/dsh-proc.mjs`、`package.json`。
- 编译后的服务端 exe 临时运行在 `127.0.0.1:3231`（隔离数据目录 `.tools/verify-v120-data`，`--no-open --quiet`）：`GET /api/health` → `{ok:true,name:"LANLink",version:"1.2.0"}`；`GET /api/public/config` 返回 `version:"1.2.0"`、`ai:{enabled:true,allowPersonalKeys:true,model:"deepseek-flash"}`；首页引用 `/assets/app.js` 与 `/assets/app.css`，实际返回的 `/assets/app.js` SHA-256 与 web/dist 一致（`313B…`）。验证临时进程已停止、端口已关闭。

### 边界

- DSH 内置归档包含 Windows x64 node.exe 与 299 个包（含联网插件依赖），仅验证过此平台；首次解压需要约 348 MB 空闲空间和数秒到数十秒时间。模型仍需联网和有效 API Key；内置 DSH 版本固定 0.3.0-rc.4，不随 npm 锁文件自动升级。
- 默认 `deepseek-flash` 是 DSH 0.3.0-rc.4 目录中支持图片的模型；换成不在目录内或纯文本的模型可能忽略图片。联网搜索由 DSH 的 DeepSeek 搜索插件使用任务 API Key 发起；`web_fetch` 允许 http/https 同源重定向，但不是完整 SSRF 防护，网页内容属于不可信输入（可能提示注入）。详见 SECURITY.md。
- AI 仍仅支持与单个 Agent 的私聊；当前每次模型请求只取**当前提示**的图片（服务端 job 最多允许 4 张），没有把历史图片全部重发；不支持群 AI、语音/视频/文件理解、流式、运行中取消、自定义工具/MCP、逐用户配额/计费。
- 设备主机会收到解密后的 Key 与本次图片（明文 WebSocket），只应登记可信设备。DSH 的 shell、终端、本地文件工具与日志上传已被 patch 禁用，仅开放 web_search/web_fetch；这仍不是操作系统级强隔离。
- 真实 Chromium/Electron 窗口在本沙箱未能启动成功；没有像素截图或真实点击/浏览器兼容性验证。Vue 结论只来自 happy-dom + 生产构建；真实 Electron 设备主机运行内置 DSH 未端到端验证，设备主机协议由真实 WS 的模拟主机覆盖。
- v1.1.0 及 v1.0.0 的历史边界仍适用，见下。真实自动重启/系统通知、音视频通话、双机局域网、签名验证仍待在有图形桌面与两台设备的环境补测。

---

## v1.1.0 — 历史验证记录（2026-12-24）

验证目录：`E:\dsh model\lanlink`；环境：Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2、electron-builder 26.18.0、happy-dom 21.0.4。

### 结论

- `bun run test:all` 退出码 0：**20 通过、0 失败、311 条断言**（`tests/api.test.mjs` 13 + `tests/ai.test.mjs` 4 + `tests/ai-host.test.mjs` 3）；随后 **13 个 UI 冒烟流程全部通过**，0 条 console.error。
- `bun run test:ai-host`：3 通过、0 失败、49 条断言。`bun run test:client`：首次连接 LAN 地址后保存并重启、重启后带安全来源开关直接加载这两个分支均 PASS。
- v1.1.0 exe 已构建，并通过版本、哈希、内嵌前端、asar 内容和编译后服务端 HTTP 验证（见下）。
- **仍未验证**：真实 Chromium/Electron 窗口、真实麦克风/摄像头、WebRTC/通知、真实双机网络、真实模型调用成功。AI 的端到端 UI 测试使用真实 API/WS 和模拟设备主机结果；DSH 适配用**无效测试 key**只验证到 `initialize`，没有发出成功的模型调用。详见下文“边界”。

### AI 自动化覆盖

- `tests/ai.test.mjs`（4 个用例）：管理员 AI 设置、加密公司 Key、个人 BYOK；创建人格代理且为隐藏影子用户；设备主机带人格/用户 Key 执行任务、会话恢复与离线队列；吊销主机、清除个人 Key 和停用代理。
- `tests/ai-host.test.mjs`（3 个用例）：令牌仅保存磁盘不回传列表、连接/串行任务/单设备运行时路径覆盖；失败脱敏、登出暂停、恢复与移除吊销；加载持久化主机、拒绝畸形 URL/token。
- `tests/ui-smoke.mjs` 新增第 11–13 步：管理员配置 AI 设置、公司 Key 尾号不回显、创建人格代理；Alice 保存个人 Key、选用设备主机、发送文字并看到模拟主机返回的回复；退出后在第二设备登录恢复同一会话、提示与 AI 回复。UI 冒烟的第 12 步使用脚本控制的测试主机通过真实 `/api/ai/hosts/ws` 接收 `host:run` 并回发 `host:result`，**未启动真实 DSH 或真实模型**。
- DSH 适配探针：用真实 Node.js + `@deepseek-ai/dsh@0.3.0-rc.4`（外部测试依赖，不在锁文件）和无效测试 Key 成功完成 `initialize`；对 `sdk-minimal` 使用生成的 `--patch` 后，shell/terminal/文件工具与日志上传行被禁用（`initialize` 仍成功）。这不能证明真实提供商返回、多轮模型质量或长会话。
- DSH 成功路径、错误脱敏和主机管理只由注入的假 `runJob`/测试主机验证；自动重启与安全来源白名单仅由 Electron 主进程 mock 验证。

### v1.1.0 构建与产物

最终构建：`bun run web:build` → `bun run web:embed` → `bun run build:server` → `bun run build:client`。前端：`web/dist/assets/app.js` 466381 字节（SHA-256 `261853A0B6F5388E4B15AC9DA322066BF6D0C2E46440F302DB8A79149D6DBD2C`）、`web/dist/assets/app.css` 102723 字节（`9F3461FFCD72F4362BB9EC46788C0D65505E50DCD3A5924A89330EC08B3FE316`）、index.html 519 字节；嵌入 3 个文件、569623 字节。

| 产物 | 字节数 | SHA-256 | FileVersion |
| --- | ---: | --- | --- |
| `release\LANLink-Server.exe` | 163,185,152 | `B8493D850B4E8C5AF238259D99AA9C47EA76C23257C5B8B3C009CCEDA1C59CB4` | 1.1.0.0 |
| `release\LANLink-Client.exe` | 110,636,972 | `C3A894FD948DE91AD9C7D3BB110AF97F425203CC03D9EFFA58433151C38A6FDB` | 1.1.0 |
| `release\SHA256SUMS.txt` | 170 | 与上面两个 exe 哈希一致 | — |

- `release\LANLink-Server.exe --version` 输出 `LANLink Server 1.1.0`。以它临时运行在 `127.0.0.1:3227`（随机临时的隔离数据目录）时，`/api/health` 返回 `{ok:true,name:"LANLink",version:"1.1.0"}`；`/api/public/config` 的 `version` 为 `1.1.0` 且包含 `ai:{enabled:true,allowPersonalKeys:true,model:"deepseek-v4-flash"}`；服务端实际返回的 `/assets/app.js` 与 dist/嵌入资源的 SHA-256 一致（466381 字节）。
- `build-out\win-unpacked\resources\app.asar` 含 `client/main.cjs`、`preload.cjs`、`connect.html`、`shared/ai-host.mjs`、`shared/dsh-proc.mjs`、`package.json`；内嵌 package version 为 1.1.0、main 为 client/main.cjs。解包检查的 main.cjs 含 `ensureAiHostManager` 与 `ai-host-status`，preload 含 `aiHostsList`，ai-host.mjs 12115 字节。`node --check client/main.cjs` 通过。两个 exe 均未签名。
- 验证临时服务端已停止，3227 端口已关闭；临时数据目录位于忽略的 `.tools`。

### 边界

- 本版本的 DSH 运行时**不是** npm 锁文件或 exe 内置依赖；管理员需安装兼容的 Node 与官方 `@deepseek-ai/dsh`（README/docs/AI.md 提供步骤）。AI 只接受文字消息、仅单聊；不支持群 AI、文件/图片理解、流式、取消、逐用户配额或真实搜索。DSH 工具在生成的 patch 中被禁用（只做对话型人格），不是多租户 OS 级沙箱；选择设备主机时该次解密的 Key 会随明文 ws 发送给该设备（可信设备约束见 SECURITY.md）。
- 真实 Chromium/Electron 窗口仍未在本沙箱启动成功，因此没有像素截图、真实点击、浏览器兼容性或真实设备主机 Electron UI 的验证。Vue 结论仅来自 happy-dom + 生产构建。
- 真实模型 API Key 成功调用、长对话、供应商错误、设备主机实际运行 DSH 子进程与模型成功回复、真实自动重启/系统通知/音视频均未端到端验证。
- 未做双机局域网、防火墙实机、长时间稳定性或签名验证。v1.0.0 的所有历史边界仍适用（见下）。

---

## v1.0.0 — 历史验证记录（2026-12-23）

验证日期：2026-12-23（UTC+8）
验证目录：`E:\dsh model\lanlink`
环境：Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2、electron-builder 26.18.0、happy-dom 21.0.4。

## 结论

- 服务端 API / WebSocket 自动化测试：**13 通过、0 失败、154 条断言**。
- Vue 3 生产 bundle + 真实 HTTP/WebSocket 服务端的无浏览器 UI 冒烟：**10 个流程全部通过**，期间捕获到 **0 条** `console.error`。
- 两个最终 exe 已生成并通过基础检查：`release\LANLink-Server.exe` 能报告版本，能启动服务并返回内嵌的最新前端资源；`release\LANLink-Client.exe` 的 app.asar 包含最新 `client/main.cjs`、`preload.cjs`、`connect.html`。
- **尚未验证**：真实 Chromium / Electron 窗口的像素级界面、真实麦克风/摄像头录音、WebRTC 音视频通话、系统通知与多机局域网连接。当前执行沙箱阻止了 Chromium/Electron 窗口启动；相关结论与边界见下文。

## 1. API / WebSocket 测试

命令（在 `E:\dsh model\lanlink` 下，Bun 1.5.0）：

```powershell
bun test tests
```

结果：`13 pass / 0 fail / 154 expect() calls / Ran 13 tests across 1 file. [831.00ms]`，退出码 0。
测试启动真实 `createLanLinkServer`（临时数据目录、端口 0），用 `fetch` 与真实 WebSocket 客户端走 HTTP API 和 `/ws`。

`tests/api.test.mjs` 的 13 个用例：

1. health and public config — 健康检查、公开配置不泄露敏感词、鉴权。
2. admin builds departments and users — 部门树、管理员创建员工、通讯录返回部门名。
3. registration gated, then community registration works — 注册受后台开关控制、社区注册、重名 409。
4. passwords, profile, preferences and session logout — 多设备会话、改密、资料、通知偏好、退出其他设备/全部设备。
5. direct conversation, text, censor, reply, read receipts — 单聊、文字、敏感词掩码、回复、已读回执。
6. group creation, members, mentions, permissions, mute and roles — 建群、成员、@提及、权限、禁言、群管理员角色。
7. search, history pagination, admin group overview — 历史分页、搜索、管理员群总览。
8. file upload, inline preview headers, range, media message — 上传、内联预览响应头、Range 请求、媒体消息。
9. friendships and friend-only-group restriction — 好友申请/接受/删除、仅同群成员可加好友限制。
10. ban blocks login and existing tokens; unban restores login — 封禁使 token 失效并禁止登录，解封恢复。
11. websocket presence, message events, read receipts, calls — WebSocket 在线状态、消息事件、已读、通话信令。
12. owner leaving transfers ownership; group disband and create-group setting — 群主退出转让、解散、普通成员建群开关。
13. departments cycle protection and cleanup — 部门循环父子保护与删除约束。

## 2. Vue UI 冒烟测试（happy-dom）

命令：`bun run test:ui`（即 `bun tests/ui-smoke.mjs`）。
方式：启动真实服务端（临时数据目录、随机端口），在 happy-dom 窗口加载**生产构建** `web/dist/assets/app.js`，使用真实 HTTP API 和真实 WebSocket，再通过 DOM 事件驱动界面。仅对 happy-dom 缺少的布局 API（如 `scrollIntoView`、`getBoundingClientRect`）提供最小 stub，并 stub 了 `confirm` 为同意。**它不是真实浏览器渲染测试**。

最终一次结果：`UI SMOKE PASSED: 10 steps`，退出码 0，`no Vue/app console.error calls during UI flow (got 0)`。

覆盖的 10 个流程：

1. 首次启动、登录页、admin 登录；验证标题、设备名输入、首次登录强制改密提示、账号安全页签自动打开、WebSocket 已连接。
2. 在 ProfileDialog 中修改初始管理员密码；验证校验与 `mustChangePassword` 清零。
3. 在 AdminView 保存站点名称、社区模式、开放注册；验证 `state.config` 与文档标题同步更新。
4. 通过管理员 API 创建部门与 Alice/Bob 两名员工；目录状态实时更新。
5. DirectoryView 搜索 Alice，点“发消息”进入单聊，发送文字，DOM 显示消息；发送含敏感词内容后自动掩码。
6. NewChatDialog 选择两名成员创建群聊，发送带 `@Alice 陈` 的消息，验证 mention id、群成员 3 人、群出现在会话列表。
7. 管理员群聊管理页显示新群及成员详情。
8. 退出管理员，登录 Alice，强制首次改密；验证可见群聊、与管理员单聊、未读数。
9. Alice 打开与管理员单聊，看到历史及被掩码消息，通过 Composer 回复。
10. 退出 Alice，在开放注册后由登录页自助注册 Charlie；验证社区模式与 member 角色。

`bun run test:all` 在 2026-12-23 15:42:38 合并运行了以上两套测试，退出码 0。

## 3. 构建与产物检查

| 产物 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `release\LANLink-Server.exe` | 163,063,808 | `CA08F460A372AE31F8A71AFC9BE3B73C8A19DDF1269493E356E83C796125FBFE` |
| `release\LANLink-Client.exe` | 110,626,125 | `84C0133F4B3F4138E955D7B83666C31C6E0B88FF89D330CF107C9B62F85B5F60` |

- `release\LANLink-Server.exe --version` 输出 `LANLink Server 1.0.0`，退出码 0。
- 以 `release\LANLink-Server.exe` 在 `127.0.0.1:3210` 运行后，`GET /api/health` 返回 `{ok:true,name:'LANLink',version:'1.0.0'}`；服务端实际返回的 `/assets/app.js` SHA-256 为 `D4FB09BA2628593E7DD0CE34DBE6E36E60FFEEF47B09F06FAAED188836A346FD`，与 `web/dist/assets/app.js` 及 `server/src/embedded-web.mjs` 中内嵌资源完全一致。
- `LANLink-Client.exe` 的 `app.asar` 已确认包含更新后的 `client/main.cjs`（含安全来源白名单逻辑 `needsLanMediaFlag`）、`preload.cjs`、`connect.html`；exe 文件版本 1.0.0，ProductName 为 LANLink-Client。
- `node --check client/main.cjs` 通过。
- Electron 主进程的局域网安全上下文逻辑用 Electron mock 验证了两个分支（`bun run test:client`，即分别执行 `node scripts\verify-client-main.cjs first` 与 `node scripts\verify-client-main.cjs saved`）：
  - 首次连接 `http://192.168.50.20:3210`：保存地址，`connect` 返回 `{ok:true,url,restarting:true}`，调用 `app.relaunch({execPath: PORTABLE_EXECUTABLE_FILE})` 后 `app.exit(0)`；
  - 已保存该地址后启动：启动阶段为 `unsafely-treat-insecure-origin-as-secure` 加入该来源，并直接 `loadURL('http://192.168.50.20:3210/')`，不重启。

## 4. 未能验证的部分（重要）

1. **真实 Chromium / Electron 窗口没有启动成功。** 当前沙箱下 Electron 启动后出现 `FATAL:mojo\public\cpp\platform\platform_channel.cc:112 Check failed: . : 拒绝访问 (0x5)` 等沙箱访问错误（含 `--no-sandbox` 尝试），Edge 的自动化访问也未获授权。因此没有做真实像素级截图检查、实际点击遍历或浏览器兼容性验证。UI 结论仅来自 happy-dom + 生产 bundle 的冒烟测试。
2. **真实媒体与系统能力未做端到端测试。** 麦克风/摄像头采集、MediaRecorder 语音、WebRTC SDP/ICE 建链与实际音视频、Electron 的系统通知、提示音、通知权限弹窗均未在真实设备上验证；仅 API 层覆盖了通话信令与文件 Range。
3. **客户端自动重启与安全来源白名单只经过 mock 验证**，尚未在真实便携版 exe 上完成首次连接 → 重启 → 登录的实测。首次在真机运行 `LANLink-Client.exe` 时建议确认这一点。
4. **没有做真实双机局域网连接、Windows 防火墙放行或长时间稳定性测试**；HTTP/WS 测试都在 `127.0.0.1` 的临时端口完成。
5. 两个 exe 均**未做代码签名**（electron-builder 日志显示 signing skipped），Windows SmartScreen 可能提示；文件哈希见上表。
6. 其他范围边界见 `README.md` 的“安全边界与已知限制”：仅 Windows x64 exe、无移动推送、无 HTTPS 配置、WebRTC 无 TURN、通话 1 对 1 等。

## 5. 复现

```powershell
cd 'E:\dsh model\lanlink'
bun run test:all
node scripts\verify-client-main.cjs first
node scripts\verify-client-main.cjs saved
Get-FileHash .\release\LANLink-Server.exe, .\release\LANLink-Client.exe -Algorithm SHA256
```

测试使用临时目录与随机端口，不会改动 `release\` 下的交付文件。
