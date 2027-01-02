# 邻语 LANLink

[![License: MIT](https://img.shields.io/badge/License-MIT-0e8a73.svg)](LICENSE)
![Platform: Windows, Linux, macOS, Android, HarmonyOS, iOS](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS%20%7C%20Android%20%7C%20HarmonyOS%20%7C%20iOS-142a24.svg)

**在局域网里，把即时通讯和 AI 同事一起握在自己手里。**

邻语 LANLink 是一套**局域网内自托管**的即时通讯工具：一台电脑运行服务端的“母 exe”，同事用“子 exe”桌面客户端或浏览器连上来，就能单聊、群聊、发文件、语音/视频通话。**从 v1.2.0 起，AI 助手已内置 DeepSeek Harness（DSH）运行时**，无需另装 Node 或 DSH：管理员创建不同职责的 Agent 与人格，公司统一下发 API Key，或让成员使用自己的 Key；Agent 能**识别图片、联网搜索与读取网页、按可调强度深度思考**。对话保存在服务器，换设备或切换工作主机仍可继续。**v1.3.0 新增服务端插件市场**：管理员统一安装/卸载内置 AI 插件或上传审核后的 `.tgz`，成员只看到服务器已安装的目录并逐项启用，客户端没有上传或任意安装入口。**v1.4.0 新增服务器中转的远程桌面**：登录后向同事或其他设备发起请求，对方逐次授权后可以仅查看或控制鼠标键盘，支持多设备控制，不依赖第三方远控软件。**v1.5.0 升级为一人公司 Agent 控制台**：注册可由管理员审核；每台登录的 Windows 电脑可被标注为有岗位人格和技能的员工 Agent，群聊 @ 指令直接派到其绑定电脑，员工之间可以 @ 接力；内置 frpc 可把服务经公网 IPv4 的 FRP 服务器暴露给异地客户端。**v1.6.0 新增 macOS、Android、HarmonyOS 原生壳和可供用户自签名的 iOS Xcode 工程**：渠道覆盖局域网与经 FRP 暴露的公网 IPv4 地址，手机端可选用原生 WebView 壳访问同一套响应式 Web 界面。**v1.7.0 新增 Linux arm64/x64 完整 Electron 客户端与 Linux x64/arm64、macOS x64/arm64 单文件服务端，并提供 HarmonyOS PC 的 Linux 兼容环境 arm64 服务端包**；不同系统的客户端都可连接同一服务端，鸿蒙电脑包仅支持提供 Linux ELF 兼容环境的 HarmonyOS PC（不是原生 HAP 服务）。**v1.8.0 新增服务端 DSH 在线升级与回滚、自定义职位等级和向下管理、员工思考与工具工作流实时可见及随时派发；远程桌面扩展到所有客户端，移动端只读查看并在进入远程页后显示。** **v1.9.0 新增签名清单驱动的在线更新中心**：服务端与完整桌面客户端发现新版本后显示提示，下载后分别校验 Ed25519 签名清单的 SHA-256 与大小，再在 Windows 服务端/便携客户端和 Linux 单文件服务端上交给独立 helper 替换、重启与失败回滚；Linux 客户端归档、macOS、手机与网页端会明确提示并转向手动下载。 **v1.10.0 新增 Moli 智能浏览器**：管理员统一安装后，成员可在插件页为本人启用的 AI 与员工 Agent 开启该能力；员工电脑会用内置 Moli 搜索公开资料、读取网页并附上来源，浏览器运行时随服务端和完整桌面客户端分发。**v1.11.0 为 Moli 增加服务端官方更新通道**：管理员在后台检查官方稳定发布，核对摘要与运行时完整性后升级或回退上一版本；升级后的运行时会按平台校验并分发给员工电脑，无需逐台重装客户端。 **v1.12.0 新增公司统一模型、第三方中转站供应商（OpenAI / Anthropic / Gemini 协议）与总人格/关键词固定回复**：管理员可填写 API 地址与密钥验证并获取可用模型、配置调用顺序与成员屏蔽；客户端只使用统一的公司模型，上游失败自动切换并携带上下文，客户端不暴露上游错误。 **v1.12.1 修复更新中心与服务端托管插件保存的 JSON 请求体问题**：此前内置界面会把 `{}` 误发成 `[object Object]`，导致提示「请求数据不是有效的 JSON」。 不需要云账号，不需要另装数据库或第三方 IM SDK。账号、消息和上传文件全部保存在服务端自己的 `lanlink-data` 目录中。

> **English:** LANLink is a self-hosted LAN instant messenger for Windows, Linux and macOS — chat, files, WebRTC calls, and DeepSeek Harness powered AI agents bundled in the executables. Admins define personas; a company or personal API key unlocks image understanding, web search/fetch and adjustable deep reasoning. Conversations are server-persisted across devices and can run on the server or a chosen Electron device host. Server-managed AI plugins let an admin install or remove built-in skills/tools or reviewed `.tgz` packages; members can only enable plugins from that installed catalog. Version 1.4.0 adds server-relayed remote desktop with per-session approval. Version 1.5.0 adds registration approval, admin-labelled employee agents bound to a specific Windows computer (group @ commands and agent-to-agent handoff), and a built-in frpc client for publishing the server through a public IPv4 FRP server. Version 1.6.0 adds macOS Electron release zips plus Android WebView, HarmonyOS WebView and self-signable iOS Xcode client projects that can connect to any LAN or public IPv4 LANLink server. Version 1.7.0 adds Linux Electron clients (x64/arm64) and standalone Linux/macOS servers (x64/arm64), plus a HarmonyOS PC arm64 server bundle for hosts providing the HarmonyOS Linux compatibility environment. Version 1.8.0 adds admin-managed DSH runtime upgrades and rollback, custom positions/ranks with downward agent supervision, a live employee thinking/tool work feed with anytime dispatch, and all-client remote viewing (mobile is read-only). Version 1.9.0 adds a signed release-feed update center with download/hash verification, a native helper for replace/restart/rollback on supported executables, and clear manual-download boundaries for archive/mobile installs. Version 1.10.0 adds the admin-managed Moli headless browser for Agent employees: once a member opts in, their server-hosted agents and bound computer agents can search the public web, read pages and cite sources using a bundled, hash-verified runtime. Version 1.11.0 adds a server-side official Moli update channel: admins can check releases, verify and switch the runtime atomically, roll back to the previous verified version, and let v1.11+ employee hosts download the pinned runtime over an authenticated, hash-checked channel. Version 1.12.0 adds a company-wide unified model with admin-managed third-party relay providers and custom models (OpenAI Chat Completions, Anthropic Messages and Google Gemini protocols), model discovery from a URL and key, ordered automatic failover with conversation context while hiding upstream errors from clients, per-member blocking, a server-wide persona, identity replies and keyword fixed replies, plus a single-column vertical sidebar. Version 1.12.1 fixes update-center and hosted-plugin save requests that previously sent an invalid JSON body and failed with BAD_JSON. Built with Bun, SQLite, Vue 3 and Electron.

## 下载与启动

仓库只提交源码，不提交二进制。到 **[GitHub Releases](../../releases/latest)** 下载最新发布包：

| Release 附件 | 用途 |
| --- | --- |
| `LANLink-Server.exe` | Windows x64 服务端（母 exe）：HTTP API、WebSocket、SQLite 与内嵌 Web UI 都在一个文件里 |
| `LANLink-Server-Linux-x64` / `LANLink-Server-Linux-arm64` | Linux x86-64 / AArch64 单文件服务端，可执行 ELF |
| `LANLink-Server-macOS-x64` / `LANLink-Server-macOS-arm64` | Intel / Apple Silicon Mac 单文件服务端，可执行 Mach-O |
| `LANLink-Server-HarmonyOS-PC-arm64.tar.gz` | HarmonyOS PC 的 **Linux 兼容环境** arm64 服务端包（Linux 服务端 + 启动脚本 + 说明），不是原生 HAP |
| `LANLink-Client.exe` | Electron 45 完整桌面客户端（子 exe），Windows x64 便携版 |
| `LANLink-Client-Linux-x64.tar.gz` / `LANLink-Client-Linux-arm64.tar.gz` | Linux x86-64 / AArch64 完整 Electron 45 桌面客户端便携目录，含 Linux 版内置 DSH |
| `LANLink-macOS-1.12.1-x64.zip` | macOS 13+ Electron 45 连接壳客户端，Intel x64 |
| `LANLink-macOS-1.12.1-arm64.zip` | macOS 13+ Electron 45 连接壳客户端，Apple Silicon |
| `LANLink-Android-1.12.1.apk` | Android 8.0+ 原生 WebView 壳，调试签名，可直接侧载 |
| `LANLink-HarmonyOS-1.12.1.hap` | HarmonyOS 手机/平板原生 WebView 壳，未签名包，需自行签名后安装 |
| `LANLink-iOS-1.12.1-source.zip` | iOS SwiftUI/WKWebView Xcode 工程源码，不是 IPA，需在 Mac 上用 Xcode 自签名构建 |
| `SHA256SUMS.txt` | 当次发布全部附件的 SHA-256 校验值 |
| `update-manifest.json` | 用 Ed25519 签名的更新清单；v1.9.0 起由更新中心读取，不含私钥 |

Windows exe 与 macOS zip **均未签名**，SmartScreen/Gatekeeper 可能提示；Linux 客户端未签名、服务端未公证，Android 包使用调试签名，HarmonyOS 包未签名，iOS 只分发源码工程。请核对校验值后再运行或签名安装：

```powershell
Get-FileHash LANLink-Server.exe -Algorithm SHA256
Get-FileHash LANLink-Client.exe -Algorithm SHA256
Get-FileHash LANLink-Server-Linux-x64 -Algorithm SHA256
Get-FileHash LANLink-Client-Linux-x64.tar.gz -Algorithm SHA256
Get-FileHash LANLink-macOS-1.12.1-x64.zip -Algorithm SHA256
Get-Content SHA256SUMS.txt
```

### 1. 启动服务端（母 exe）

Windows 把 `LANLink-Server.exe` 放到一个可写目录（例如 `D:/LANLink`），双击运行。Linux/macOS 给对应文件加可执行位后 `--no-open` 启动；HarmonyOS PC 解压 arm64 包运行 `./start-lanlink.sh`。非 Windows 服务端同样包含 API、Web UI、SQLite、DSH 与内置 frpc，详见 [docs/LINUX.md](docs/LINUX.md)。首次启动会：

1. 监听 `0.0.0.0:3210`，并自动在默认浏览器打开 `http://127.0.0.1:3210`；
2. 在控制台打印本机管理后台和“局域网访问 http://192.168.x.x:3210”地址；
3. 在 exe 同目录创建 `lanlink-data` 目录，内含 `lanlink.db` 与 `uploads/`。

**初始管理员：账号 `admin`、密码 `admin123`；首次登录会强制修改密码。** 想换初始密码，可在第一次启动前设置环境变量 `LANLINK_ADMIN_PASSWORD`（只在初始化数据库时生效）。

Windows 防火墙可能弹出提示，请允许“专用网络”通信。若其他电脑打不开，请确认两台电脑处于同一局域网，并在服务器电脑以管理员 PowerShell 执行：

```powershell
New-NetFirewallRule -DisplayName "LANLink Server" -Direction Inbound -Protocol TCP -LocalPort 3210 -Action Allow -Profile Private
```

保持控制台窗口打开；按 `Ctrl+C` 停止服务。改端口或数据目录：

```powershell
./LANLink-Server.exe --port 3211 --data-dir "D:/LANLinkData"
```

### 2. 启动桌面客户端（子 exe）

双击 `LANLink-Client.exe`，第一次启动会出现“连接到 LANLink 服务器”页面：

1. 填入服务器地址，例如 `http://192.168.1.20:3210`（可以省略 `http://`），点“连接”；
2. 如果地址是非 loopback 的局域网 HTTP 地址，客户端校验服务器成功后会保存地址并**自动重启一次**，为这个地址启用 Chromium 的“安全上下文”（麦克风、摄像头、系统通知需要）。重启后自动进入登录页；
3. 以后启动会自动连接上次的服务器。菜单“文件 → 切换服务器…”（`Ctrl+Shift+S`）或 个人设置 → 账号安全 也可换服务器。

客户端只保存服务器地址（Electron `userData/lanlink-desktop.json`），不保存 LANLink 登录密码。

### 3. 浏览器 / 手机 H5

直接打开服务端控制台打印的 `http://<服务器局域网 IP>:3210` 即可使用同一套响应式 Web 界面，无需安装客户端。注意：普通局域网 HTTP 地址不是安全上下文，浏览器会限制录音、摄像头和系统通知；需要这些功能时请使用桌面客户端，或把服务端放到 HTTPS 反向代理之后。

### 4. Linux、macOS、Android、HarmonyOS 与 iOS（v1.7.0 起）

Linux 客户端解压 `LANLink-Client-Linux-x64.tar.gz` 或 `-arm64.tar.gz` 后进入 `LANLink-Linux-*/` 运行 `./LANLink`；它与 Windows 版共用完整 Electron 聊天界面，可在图形桌面下使用，支持 AI 工作主机入口；v1.8.0 起也提供屏幕共享供他人查看（Linux 路径未实机验证，远程输入注入仍仅 Windows，Linux 主机不可被控制）。Linux 与 macOS 服务端运行命令、systemd、沙箱及 HarmonyOS PC 的 Linux 兼容环境限制见 [docs/LINUX.md](docs/LINUX.md)；Linux 新产物尚未在真实 Linux 机器启动验证。

原生壳首先显示“连接到 LANLink 服务器”页面，支持 `http://<局域网 IP>:3210` 或 `http(s)://<公网 IPv4 或域名>`。macOS zip 解压后得到 Electron `LANLink.app`（Intel x64 / Apple Silicon 两种）；Android APK 使用调试签名，需允许安装未知来源应用；HarmonyOS HAP 未签名，需用 DevEco Studio 配置自己的签名后安装；iOS 分发的是 Xcode 工程源码而非 IPA：用 Xcode 打开 `mobile/ios/LANLink.xcodeproj`，设置自己的 Team 和 Bundle ID 后连接设备运行即可自签名安装。macOS 包也未做开发者签名/公证，首次打开需按团队安全策略确认。

手机端复用同一套响应式 Web UI，并带原生壳连接页；Android 与 HarmonyOS 壳处理摄像头/麦克风授权和文件选择（Android 还会把 http(s) 下载交给系统下载服务），iOS 通过 WKWebView 提供相同 Web 界面和运行期通知桥接。三个手机壳都没有离线推送，也不支持在后台持续工作。手机与 macOS 轻壳可请求查看其他设备的远程屏幕（手机端只读，必须手动进入“远程”页）；它们不会自动登记为电脑员工 Agent，也不能作为远程桌面共享主机。Linux 完整 Electron 可登记 AI 主机（未实机验证）并共享屏幕供查看；输入注入仅 Windows 主机。详细说明、构建命令和已知限制见 [docs/MOBILE.md](docs/MOBILE.md)。

### 5. 启用 AI 助手（内置 DSH，无需另装）

**DeepSeek Harness（DSH）0.3.0-rc.4 与 Node 运行时已经随两个 exe 一起分发**，无需 `npm install` 或单独安装 Node / DSH。首次使用时会校验并解压内置归档，之后复用缓存。

1. 管理员登录 → **管理后台 → AI 助手**：启用功能，填写公司 API Key（加密保存），再点“新建 AI 助手”为不同同事创建不同人格（名称、职责说明、系统人格、开场白）。可配置模型（默认视频理解/工具可用的 `deepseek-flash`）、深度思考强度 `off/low/high/max`（默认 `high`）与可选 API Base URL。**修改了模型时才需要确认它支持图片和工具**。
2. 成员在左侧 **AI 工作台** 填写个人 API Key（需管理员允许）、选择使用公司 Key 或个人 Key，并选择 **任务调度主机**：服务器内置主机，或已在“AI 工作台”登记的 Electron 设备主机（客户端内置同一份 DSH）。
3. 在 AI 工作台点击某位助手开始私聊：可发**文字**或**图片**（PNG/JPEG/WebP/GIF，≤12 MB）。Agent 可使用 `web_search` / `web_fetch` 联网搜索与读取网页；深度思考通过 `reasoningEffort` 传给 DSH。回复作为普通文本消息存入会话，换设备登录可见完整历史。

详细说明（DSH 内置路径、图片识别、联网工具、推理强度、密钥优先级、设备主机与安全边界）见 [docs/AI.md](docs/AI.md)。没有配置 API Key 不会影响普通 IM 功能，但仍需要可用的模型 Key 才能让 AI 回复。

### 6. 服务端插件市场（v1.3.0）

1. 管理员 → **管理后台 → 服务端插件**：安装内置的 **团队时钟**、**Moli 智能浏览器**（DSH 工具）与 **会议纪要** / **文字润色**（提示词技能），或用 **上传并安装** 添加按规范制作的 `.tgz`。上传与安装只有管理员能做，服务端需要 AI 助手已启用才能实际调用。
2. 成员 → 左侧 **插件**：这里只显示服务器已安装的插件。点“为我的 AI 启用”后，该账号的 AI 任务才带上对应工具或提示词技能；可随时停用。每个成员的选择独立，跨设备同步。客户端没有上传、从 URL/本地安装或执行任意插件的入口，直接调用管理 API 会得到 403。
3. 管理员 **卸载** 会使插件从所有成员市场消失，并清除大家的个人启用；**重新安装** 不会恢复旧启用。上传插件只在卸载后才能 **彻底删除**。自定义包清单、上传限制、执行路径与信任边界见 [docs/PLUGINS.md](docs/PLUGINS.md)。
4. **v1.10.0 的 Moli 智能浏览器**（内置 `ll-moli`）由管理员先在“服务端插件”安装，然后成员在“插件”页启用。绑定电脑的员工 Agent 会在自己的电脑上使用 Moli 的 `moli_search` / `moli_fetch` 查资料、读网页；普通 AI 助手在服务器主机使用同一能力。**v1.11.0** 起同一后台的「Moli 智能浏览器 · 服务端更新」可检查官方发布、核对大小/SHA-256 后一键升级，校验失败不切换当前版本；也可回退上一版本，升级后的运行时会由支持 `moli-runtime-download` 的员工电脑按版本下载。安装/启用方式、更新/回退、目标平台和安全边界见 [docs/MOLI.md](docs/MOLI.md)。

### 7. 远程桌面（v1.4.0）

1. 在桌面客户端登录（Windows 已实测；Linux 未实机验证），左侧 **远程 → 本机共享设置** 决定是否允许别人“请求查看 / 请求控制”（默认允许，仍须逐次确认），再选择要共享的**屏幕**。只采集屏幕，不采集窗口或音频。Linux Electron 可共享屏幕供查看，但仅 Windows 主机能接受远程控制。
2. 在“请求远程协助”选择在线且允许请求的同事电脑，或“我的其他设备”，发送 **请求协助**（仅查看）或 **请求控制**。被请求端必须在 60 秒内点“允许查看 / 允许控制”；控制请求也可只允许查看。对方拒绝、取消、离线或超时都会结束本次请求。
3. 同意后自动打开远程窗口：仅查看时鼠标键盘被禁用；允许控制后点击画面即可发送鼠标和键盘输入，支持中文输入。可以全屏、收起或结束会话；每次请求都要重新同意，没有无人值守模式。画面由 **LANLink 服务器经 WebSocket 中转**（JPEG 截图约 5 fps，无音频），不要求目标电脑可被直连。v1.8.0 起所有已登录客户端（桌面、macOS 轻壳、手机、浏览器）都能请求查看，移动端只读且需要手动进入“远程”页；Windows/Linux 桌面 Electron 可共享屏幕，控制仍只授予 Windows 主机。

操作步骤、授权规则、协议与安全边界见 [docs/REMOTE.md](docs/REMOTE.md)。

### 8. 一人公司 Agent 控制台（v1.5.0）

1. 管理员 → **管理后台 → 常规设置 → 注册方式**，选择“关闭 / 管理员审核 / 开放”。审核模式下新注册只生成待审核申请，**不会创建账号**；管理员在 **注册申请** 页通过或拒绝，通过后申请人才能用原密码登录。
2. 成员在 Windows 桌面客户端登录后会自动登记为 AI 工作主机。管理员在 **管理后台 → AI 助手 → 电脑员工 Agent** 给主机设置名称、岗位人格和技能，它就成为一个带独立虚拟账号的员工 Agent。该员工的任务只派给绑定的这台电脑，电脑离线时不会改派别处。
3. 全局管理员创建群并加入员工 Agent 用户（或向已有群添加）；成员在群里发送文字或图片并 **@员工名称**，可写 `@全体Agent` 触发全部启用的员工。员工回复中 @ 另一位员工时会自动接力，每轮真人发言最多 8 条自动回复。详细规则见 [docs/AGENTS.md](docs/AGENTS.md)。
4. 需要异地连接时，管理员 → **管理后台 → 公网接入**：填 frps 的公网 IPv4/域名、端口、认证令牌和代理端口，保存后启动内置 frpc；成员在连接页填写面板显示的公网地址即可。**frps 需自行部署在公网 IPv4 服务器上，本包不包含**；LANLink 自身仍是明文 HTTP/WS，经公网使用请自行加 HTTPS 反向代理或 VPN。

## 功能一览

| 模块 | 已实现的能力 |
| --- | --- |
| 账号与安全 | 社区模式自助注册（管理员开启后）；登录/退出；多设备同时登录与会话管理；“退出其他设备”“退出全部设备”；强制首次改密；头像/昵称/签名；修改密码；管理员重置密码；封禁/解封（封禁后强制下线且不能登录） |
| 通讯录与好友 | 部门树；按姓名/用户名/职位/部门搜索；点击员工卡片直接发起单聊；好友申请、同意/拒绝、好友列表、删除好友；可选“仅同群成员可加好友”；在线状态、最后在线时间 |
| 单聊 | 文字、表情面板、图片、文件、语音消息、视频；粘贴截图发送；拖拽文件；回复；撤回（本人及群管理员）；已读回执；未读数；会话置顶、消息免打扰；会话内搜索历史并跳转；分页加载更早消息 |
| 群聊 | 创建群聊（管理员始终可建；普通成员是否可建由后台开关控制）；邀请、踢出、退出；群主退出自动转让；群主解散；设置/取消群管理员；查看群成员及在线状态；群公告；全员禁言；对单个成员禁言（10 分钟 / 1 小时 / 1 天 / 7 天 / 解除）；群主/管理员改群信息、撤回消息、管理成员；@提及；回复 |
| 文件与预览 | 上传图片、视频、音频、PDF、文本及其他文件；图片灯箱；图片/视频/音频/PDF/文本内嵌预览；下载；默认单文件上限 50 MB（后台可调）；上传进度条 |
| 语音与通话 | 点击麦克风按钮录制语音消息（最长 5 分钟），录完点“发送语音”；一对一 WebRTC 语音/视频通话，来电/去电、接听/拒绝/挂断、静音、关闭摄像头；信令走局域网 WebSocket |
| 通知 | 未读角标、提示音、浏览器/Electron 桌面通知；通知偏好保存在账号上；授权通知、试听提示音、发送测试通知；窗口不在前台时才发桌面通知 |
| 搜索与历史 | 会话内关键词搜索并定位到消息；向上加载更早历史；“回到最新”；未读定位；SQLite 持久化历史 |
| 管理后台 | 站点名称；企业/社区模式；开放注册；允许普通成员建群；“仅同群成员可加好友”；上传大小；敏感词（按行或逗号分隔）；部门增删改；员工创建/编辑/角色/封禁/重置密码；群聊总览与成员查看 |
| 内容安全 | 敏感词发送时自动掩码（默认词表：傻瓜、笨蛋、赌博、诈骗、色情、暴力；后台可改）；被过滤消息带标记；权限校验在服务端执行 |
| 多端界面（v1.7.0 补充 Linux） | Windows 与 Linux 完整 Electron 桌面客户端；macOS Electron 连接壳；Android、HarmonyOS WebView 原生壳；iOS SwiftUI/WKWebView 工程（自签名）；桌面/手机浏览器响应式 H5 界面；同账号多设备实时同步（WebSocket） |
| 跨平台宿主（v1.7.0） | 服务端发布 Windows x64、Linux x64/arm64、macOS x64/arm64 单文件与 HarmonyOS PC Linux 兼容环境 arm64 包；每个非 Windows 包内嵌对应平台 DSH 运行时与 frpc；Linux 客户端发布 x64/arm64 便携包（完整 Electron + 内置 DSH），v1.8.0 起可共享屏幕供查看、不可被远程控制（未实机验证） |
| 原生移动端与 macOS（v1.6.0） | macOS 13+ Electron 包（x64 / arm64）；Android 8+ APK、HarmonyOS HAP 为 WebView 壳；iOS 提供 Swift Xcode 源码工程；连接页可填任意局域网或公网 IPv4 http(s) 服务器，记住地址并探测/重试/更换服务器；原生权限、摄像头麦克风、文件选择与运行期通知桥接；不含离线推送，iOS 未在本机编译 |
| AI 助手（v1.2.0） | **内置 DeepSeek Harness + Node 运行时**（服务端 exe 与服务端主机 / 客户端资源），无需另装；管理员创建多个 AI Agent 并分别配置人格；公司 API Key 加密下发或成员自带个人 Key；**图片理解（PNG/JPEG/WebP/GIF）、`web_search` 联网搜索 + `web_fetch` 读取网页、可调深度思考 off/low/high/max**；普通私聊界面内直接对话；聊天记录保存在服务器，换设备可继续；可选服务器内置或已登记 Electron 设备工作主机，同一主机上的 DSH 会话可恢复；AI 运行状态和多端同步；v1.12.0 起可配置公司统一模型（多供应商/自定义模型、故障自动切换、成员屏蔽）、总人格、身份回复与关键词固定回复 |
| 服务端插件市场（v1.3.0；v1.10.0 加 Moli，v1.11.0 加 Moli 更新） | 管理员统一安装 4 个内置插件（团队时钟与 Moli 智能浏览器 DSH 工具，会议纪要、文字润色提示词技能）或上传 `.tgz`；成员只能看到并启用服务器已安装插件；v1.11.0 管理员可检查 Moli 官方更新、校验后升级或回退，升级运行时可按平台下发员工电脑；v1.10.0 的 Moli 浏览器可在绑定电脑的员工 Agent 任务中运行；服务器权限校验、`plugins:update` 实时同步；卸载清除全部个人启用，上传包可重新安装，卸载后可彻底删除；客户端没有上传或任意安装入口 |
| 远程桌面（v1.4.0；v1.8.0 全端） | 登录后经服务器中转请求同事电脑或“我的其他设备”；v1.8.0 起所有客户端可请求查看，移动端只读并须手动进入远程页；Windows/Linux Electron 可共享屏幕，仅 Windows 主机可被控制；本机可设置是否允许查看/控制；对方逐次同意、拒绝或降级为仅查看；获准后可发送鼠标键盘并支持中文输入；多台控制端可同时查看/控制同一主机；60 秒超时、取消、结束会话、断线自动清理与仅参与者可查历史 |
| 注册审核（v1.5.0） | 管理员在后台选择关闭 / 管理员审核 / 开放三种注册方式；审核模式提交申请不创建账号，管理员通过后才可登录；待审核、通过、拒绝记录可查，密码只保存哈希 |
| 电脑员工 Agent（v1.5.0） | 登录的 Windows 电脑自动登记为 AI 工作主机；管理员把它绑定为有名称、岗位人格、岗位技能和职责说明的员工 Agent；主机专属执行不回退；群内 @ 员工下指令、@全体Agent、员工之间 @ 接力（每轮上限 8 条）；私聊与群聊状态实时同步 |
| 公网 IPv4 接入（v1.5.0） | 内置官方 frpc v0.72.1（无需另装），管理后台填写 frps 地址、端口、令牌、TCP/HTTP 代理参数并启动/重启；令牌只写不读；公网地址可复制给客户端；服务重启自动恢复启用状态 |
| 职位等级与员工工作（v1.8.0） | 管理员自定义职位名称、1–999 的 rank（越大越高）与 canManage；给真人与员工 Agent 分配职位；有管理职位的上级可查看/修改/派发下级员工任务，Agent 上级可 @ 下级并看到其最近 24 条工作记录；员工「思考/正文/工具调用/工具结果/状态」实时可见并持久化；管理员/上级可随时派发新任务 |
| 服务端 DSH 升级（v1.8.0） | 管理后台检查 npm latest、选版本安装到独立目录（`--omit=dev --ignore-scripts`）、验证入口后热切换 DSH 覆盖、查看进度/日志、回滚或恢复内置 0.3.0-rc.4；仅管理员可操作，广播 `ai:dsh-update` 实时同步 |
| 在线更新（v1.9.0） | 固定 Ed25519 公钥验证签名清单，包下载流式显示进度、限制 512 MiB 并校验大小/SHA-256；Windows x64 服务端与便携客户端、Linux 单文件服务端支持原生 helper 原子替换、健康确认和失败回滚；Linux 客户端 tar.gz、macOS、Android/HarmonyOS/iOS 与网页只提示并手动下载；详见 [docs/UPDATE.md](docs/UPDATE.md) |

## 架构

```mermaid
flowchart LR
  C["Windows/Linux Electron 45"] -->|"HTTP API + WebSocket"| S["Windows / Linux / macOS Server<br/>Bun + 内嵌 Web UI"]
  M["macOS LANLink.app<br/>Electron 45 x64 / arm64"] -->|"HTTP API + WebSocket"| S
  A["Android / HarmonyOS<br/>原生 WebView 壳"] -->|"HTTP API + WebSocket"| S
  I["iOS WKWebView<br/>Xcode 自签名工程"] -->|"HTTP API + WebSocket"| S
  B["浏览器 H5"] -->|"HTTP API + WebSocket"| S
  S --> DB[("lanlink-data/lanlink.db")]
  S --> F[("lanlink-data/uploads/")]
  C <-.->|"WebRTC P2P 媒体 / 信令经 WS"| C2["另一位客户端"]
  M -.->|"同一套响应式 Web UI"| S
```

- 服务端基于 **Bun**（编译为单文件原生可执行程序；Windows 是 `.exe`，Linux ELF、macOS Mach-O），使用内置 **`bun:sqlite`**，没有外部服务依赖；`shared/platform.mjs` 统一目标名，`scripts/build-dsh-runtime.mjs` 生成含目标 Node 与 DSH 依赖的归档，`scripts/build-server.mjs --target=…` 交叉构建并追加 `LLDSH001` 尾标；
- 所有业务接口在 `/api/*`，实时同步和通话信令走 `/ws?token=…`，远程桌面的设备、授权与输入信令走独立鉴权的 `/ws/remote?token=…`（与主聊天通道隔离），详细契约见 [docs/API.md](docs/API.md)；
- Web 前端是 **Vue 3 + lucide 图标**，经 `bun build` 打包后嵌入服务端 exe；在浏览器和 Electron 中运行的是同一套界面；
- 媒体文件保存在上传目录，数据库只存元数据；默认 50 MB 上限可在管理后台调整；
- AI 助手是带 `isAgent` 标记的虚拟用户，以普通私聊会话呈现；AI 工作主机通过 `/api/ai/hosts/ws` WebSocket 领取任务并回传结果。服务端持久化会话、运行记录与加密的 API Key。`shared/dsh-bundle.mjs` 管理内置 DSH 归档：服务端 exe 尾部追加 `LLDSH001` 归档尾标，Electron 打包到 `resources/dsh-runtime.tar.gz`，首次运行按 SHA-256 校验后解压到内容寻址缓存；`shared/dsh-proc.mjs` 通过 DSH SDK JSON-RPC 传入人格、图片 content block、`reasoningEffort` 与联网工具 patch。`server/src/plugins.mjs` 管服务器插件记录、上传校验、个人启用和服务端运行上下文；启用任意插件的普通 AI 任务默认在服务器内置主机执行（服务器忙则排队）。v1.10.0 的 Moli 是受控主机功能例外：管理员安装、成员启用后，任务向员工绑定主机发送 `hostFeatures:["moli"]` 与技能提示。v1.11.0 起管理员可在后台检查 `lexmount/moli` 官方稳定发布、校验五个目标的固定归档摘要后原子升级或回退上一版本，由 `server/src/moli-updater.mjs` 管理；员工电脑默认使用随完整客户端打包的运行时，服务器已升级时则凭主机 token 按固定版本/大小/SHA-256 下载并缓存，旧主机缺少 `moli-runtime-download` 能力时明确失败。v1.12.0 新增 `server/src/ai-upstream.mjs`（OpenAI/Anthropic/Gemini 协议适配、模型发现与错误脱敏）及管理员供应商/模型接口；普通 AI 助手启用公司统一模型时由服务端按顺序调用上游，失败自动切换并携带上下文，客户端只看到统一的「公司统一模型」状态。详细流程见 [docs/AI.md](docs/AI.md)、[docs/PLUGINS.md](docs/PLUGINS.md) 与 [docs/MOLI.md](docs/MOLI.md)。
- `server/src/remote-service.mjs` 是远程桌面的授权状态机：设备经 `/ws/remote` 注册在线/能力/共享偏好，登录用户发起请求，目标设备逐次同意后才建立会话；画面是目标 Electron 端 `desktopCapturer` 截屏并缩为 JPEG（12 字节头 + 帧），服务器只向本会话控制端转发。控制输入（鼠标、滚轮、键盘、Unicode 文本）经同一 WebSocket 到目标客户端，再由 `client/remote-input.ps1` 调用 Windows `SendInput`；输入只接受当前设备是控制端且授权为“控制”的会话。`remote_devices` 与 `remote_sessions` 保存设备、偏好和会话历史。详细说明见 [docs/REMOTE.md](docs/REMOTE.md)。
- **员工 Agent（v1.5.0）**：`ai_hosts.employee_agent_id` 把已登记的工作主机与一个 `users.is_agent=1` 的虚拟用户绑定；`_chooseHost` 先检查该绑定，任务只发到绑定主机，离线时不回退。群聊 @ 或 @全体Agent 触发启用的员工，`ai_runs` 与 `ai_agent_sessions` 记录运行和每个 `(群, 员工)` 的会话；每次真人发言后的自动回复预算为 8 条，达到上限插系统消息停止接力。普通 AI 助手仍是私聊形态，只有全局管理员可把员工 Agent 加入群。
- **公网接入（v1.5.0；v1.7.0 扩展平台）**：`server/src/frp-service.mjs` 校验并保存 FRP 配置到 `frp_config` 表，生成 `lanlink-data/frp/frpc.toml` 并拉起内置 frpc 子进程；按 `frpcGzipAsset` 选择 Windows/Linux/macOS 对应平台与架构的 `assets/frp/frpc-v0.72.1-*.gz`（Windows 仍 `frpc.exe.gz`），在构建服务端时嵌入，首次使用按需解压（非 Windows 解出 `frpc` 并 chmod 0755）。`GET /api/public/config` 只公开 `enabled/running/publicUrl`，令牌仅写不读；frps 服务端不在发布包内，需自行部署。
- **原生客户端（v1.6.0）**：`mobile/android` 是 Java WebView 壳，`mobile/harmony` 是 ArkWeb/ArkUI 工程，`mobile/macos` 是单独 Electron 壳（`main.cjs` + `preload.cjs` + 连接页），`mobile/ios` 是 SwiftUI + WKWebView Xcode 工程。它们都只通过 HTTP API/WebSocket 连接已有 LANLink 服务端，不引入另一套协议或服务端数据。Windows 桌面端额外承担标准输入注入、AI 工作主机与远程桌面共享等原生能力；macOS 与手机壳不提供这些主机能力。详细矩阵、构建与签名步骤见 [docs/MOBILE.md](docs/MOBILE.md)。
- **Linux 客户端与服务端（v1.7.0）**：Linux 客户端从同一 `client/` 源码打包 Electron 45.8.2，`scripts/build-linux-portable.py` 组装 `resources/app.asar`、Linux 版 `dsh-runtime.tar.gz`、权限位与桌面启动项；Linux 服务端是与 Windows 同一份 `server/src/index.mjs` 编译出的 ELF，内置目标平台的 DSH 和 frpc；macOS 服务端为 Mach-O，同源编译。HarmonyOS PC 包是 arm64 Linux 服务端加启动脚本，运行依赖该系统提供的 Linux ELF 兼容环境，`mobile/harmony` HAP 本身不是服务端。完整平台矩阵和边界见 [docs/LINUX.md](docs/LINUX.md)。

更完整的数据表、权限模型与消息流程见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 管理后台

以管理员登录后，左侧导航会出现“管理后台”。默认配置为：企业模式、关闭开放注册、允许普通成员建群、不限制好友必须同群、单文件 50 MB。

- **系统设置**：站点名称、企业/社区模式、注册方式（关闭 / 管理员审核 / 开放）、普通成员建群、仅同群可加好友、上传大小、敏感词。
- **注册申请**（v1.5.0）：查看待审核/通过/拒绝的申请与数字角标；填写审核备注后通过（创建账号）或拒绝。
- **部门架构**：新增/重命名/删除部门、设置上级部门；新增员工（用户名、初始密码、昵称、角色、部门、职位）；修改员工；封禁；重置密码。新员工首次登录会被要求改密。
- **群聊管理**：查看所有群聊、群主和成员列表。
- **AI 助手**（v1.2.0）：启用/停用 AI、允许或禁止个人 API Key、模型、深度思考强度、可选 DSH 运行时覆盖、公司 API Key、创建/编辑/停用多个 AI Agent 及其人格。**电脑员工 Agent**（v1.5.0）子面板列出所有已登记主机，可为每台设置名称、岗位人格、岗位技能、职责和启用状态，或解除绑定。
- **职位等级**（v1.8.0）：新增/编辑/删除自定义职位（名称、rank、canManage），给真人或员工 Agent 分配；数字越大级别越高，只有可管理且级别更高的上级能管理下级员工。
- **DSH 升级**（v1.8.0）：查看当前/内置/最新版本，检查 npm 更新，安装并启用指定版本，查看任务日志，回滚到上一个自定义版本或恢复内置运行时。
- **员工工作**（v1.8.0，左侧导航）：管理员或有管理权限的上级查看员工实时思考、正文、工具调用/结果和运行状态，可筛选并在任意时刻派发新工作；数据来自 `ai_work_events`。
- **服务端插件**（v1.3.0）：查看内置目录和全部上传记录；安装内置插件、上传 `.tgz` 并安装、卸载、重新安装、彻底删除已卸载的上传插件。成员自己的启用/停用入口在左侧“插件”，不是管理后台。
- **公网接入**（v1.5.0）：配置并启停内置 frpc，查看运行状态、最近日志与可复制的公网地址，并给出 `frps.toml` 示例。
- 管理员不能封禁自己，也不能移除最后一名可用管理员。

## 服务端参数与环境变量

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `--port, -p` | `3210` | 监听端口；可用 `LANLINK_PORT` 设置 |
| `--host` | `0.0.0.0` | 监听地址；仅本机访问可设为 `127.0.0.1`；可用 `LANLINK_HOST` |
| `--data-dir` | exe 同目录的 `lanlink-data` | 数据库与上传文件目录；可用 `LANLINK_DATA_DIR` |
| `--web-dir` | 使用 exe 内嵌 Web UI | 从指定目录读取 Web 静态文件（开发调试用）；可用 `LANLINK_WEB_DIR` |
| `--no-open` | 启动时打开浏览器 | 不自动打开浏览器；也可设 `LANLINK_NO_OPEN=1` |
| `--quiet` | 关闭 | 不打印启动信息 |
| `--version`, `--help` | — | 查看版本 / 帮助 |

| 环境变量 | 说明 |
| --- | --- |
| `LANLINK_ADMIN_PASSWORD` | 首次初始化数据库时 admin 的初始密码；默认 `admin123` |
| `LANLINK_PORT` / `LANLINK_HOST` / `LANLINK_DATA_DIR` / `LANLINK_WEB_DIR` | 分别对应同名命令行参数 |
| `LANLINK_NO_OPEN=1` | 不自动打开浏览器 |
| `LANLINK_AI_SECRET` | AI 凭据加密主密钥（任意高熵字符串，经 SHA-256 派生）；不设置则自动生成 `lanlink-data/ai-master.key`。备份与恢复时必须保留同一主密钥 |
| `LANLINK_FRPC_PATH` | 指定要使用的 frpc 可执行文件；未设置时依次查找 `<dataDir>/frp/bin/frpc[.exe]`、`<dataDir>/tools/frpc[.exe]`、程序/资源目录，最后使用内置嵌入的 frpc v0.72.1；Windows 文件名 `frpc.exe`，Linux/macOS 为 `frpc` |

### 数据目录与备份

- `lanlink-data/lanlink.db`：SQLite 数据库（用户、会话、消息、设置、好友、群组等；v1.4.0 的 `remote_devices`、`remote_sessions` 保存远程桌面设备、共享偏好与会话历史）。
- `lanlink-data/uploads/`：上传的图片、语音、视频与文件。
- `lanlink-data/ai-master.key`：未设置 `LANLINK_AI_SECRET` 时自动生成的 AI 密钥加密主密钥；`lanlink-data/ai/`：DSH 本地会话（`homes/`、`workspaces/`）以及首次运行时解压的**内置 DSH 运行时缓存**（`homes/runtime/dsh-<sha前12位>/`，约 348 MB，可重建）；`lanlink-data/lanlink.db` 中还存有 `ai_agents`、`ai_credentials`、`ai_sessions`、`ai_runs`、`ai_hosts` 等表。客户端内置运行时解压到 Electron userData 下 `ai-host/homes/runtime/`。
- `lanlink-data/plugins/`：服务端插件的物化目录（`installed/`）、上传包存档（`archives/`）、生成的 DSH 运行时补丁（`runtime/`）与暂存目录；`lanlink.db` 中的 `plugins`、`plugin_user_installs` 记录全局安装和个人启用状态。请与数据库一起备份，不要手改补丁或链接。
- `lanlink-data/frp/frpc.toml` 与 `frp/bin/frpc`（Windows 是 `frpc.exe`，v1.5.0）：FRP 配置、日志和按需解压的 frpc；`frpc.toml` 含 FRP 认证令牌，`lanlink.db` 的 `registration_requests` 保存注册申请，`frp_config` 保存公网接入设置。备份时连同这些文件一起复制，并限制访问权限。
- 备份：先 `Ctrl+C` 停止服务端，再复制整个 `lanlink-data` 目录（必须包含 `ai-master.key` 和 `plugins/`）；恢复时放回原位。主密钥丢失后需重新录入 AI API Key。
- 清空数据：停止服务端后删除 `lanlink-data`，再次启动会重新生成数据库和初始管理员（**不可恢复，请先备份**）。
- 请勿把 `lanlink-data`、数据库或 `.env` 提交进 Git。

## 安全边界与已知限制

- **默认适合可信局域网，公网暴露需自行加固**。服务端使用明文 HTTP/WS，未提供 TLS 配置界面或端到端加密，管理员可读取服务器上的消息；v1.5.0 的 FRP 入口同样只转发明文。经公网使用请自行加 HTTPS 反向代理或 VPN，设置强管理员密码、审核注册模式、强 FRP token，并用安全组限制端口来源。详见 [SECURITY.md](SECURITY.md)。
- **浏览器安全上下文**：普通局域网 HTTP 地址下，录音、音视频通话、系统通知可能被浏览器拒绝；桌面客户端会自动为该局域网来源启用安全上下文。HTTPS 反向代理是浏览器场景的另一种方式。
- **通话为 1 对 1、无 TURN 中继**：WebRTC 媒体流在客户端之间 P2P，需双方在同一网络且能互通 UDP；不支持群组通话或电话会议。v1.4.0 的远程桌面是另外一条由服务器中转的截屏/输入通道，不是 WebRTC 屏幕共享。
- **原生移动端与 macOS 边界**：v1.6.0 提供 Android APK、HarmonyOS HAP、macOS x64/arm64 zip 与 iOS Xcode 源码工程；手机 WebView 壳复用响应式 H5，没有独立 IM 协议或原生聊天界面，也没有微信小程序。未接入 UniPush / APNs / FCM 离线推送，应用退到后台或关闭后不会继续通知。Android 包使用调试签名，HarmonyOS HAP 未签名，由用户自行签名安装；iOS 没有 IPA，必须在 Mac 上用 Xcode 配置自己的 Team/Bundle ID 后签名构建。macOS、Android、HarmonyOS 客户端不会自动登记为 AI 工作主机/员工 Agent，也不能共享屏幕接受远程控制。
- **发布包与签名**：Windows exe 与 macOS zip 未签名，SmartScreen/Gatekeeper 可能提示；iOS 只发布源码工程。请用 Release 中的 `SHA256SUMS.txt` 核对全部附件。
- 图片/视频/音频预览依赖浏览器支持的格式，没有转码服务；不支持预览的格式请下载后查看。
- **AI 助手与员工 Agent 边界**：普通 AI 助手仅支持私聊；v1.5.0 起管理员可把 Windows 电脑绑定为员工 Agent 并在群聊中 @ 它们，输入支持文字与图片（PNG/JPEG/WebP/GIF、≤12 MB、单次最多 4 张），不支持语音/文件触发、流式输出或运行中取消，也没有逐用户 token 配额/计费统计。员工主机离线时任务不会回退到其他电脑；员工 `skills` 只是文字规范，不执行代码。v1.10.0 起，员工主机可收到当前启用账号的提示词技能文本，以及经哈希校验的 Moli 浏览器能力（`hostFeatures`）；v1.11.0 起服务器可把官方校验过的 Moli 运行时按平台下发到已声明支持下载的主机，旧主机必须升级后才能执行新版本，管理员上传的其他 DSH 工具仍只在服务器主机执行。群聊会把最近聊天记录和成员名单发给模型，敏感群请谨慎使用。**DSH 运行时已随两个 exe 分发**，但仍需联网并使用有效的模型 API Key；工具只启用 `web_search` / `web_fetch`，DSH 的 shell、文件与终端工具显式停用，未做操作系统级隔离。设备主机代跑时解密的 API Key 与本次图片会经明文 WebSocket 下发给该设备。v1.12.0 的公司统一模型、第三方供应商密钥与自动切换作用于普通 AI 助手，绑定电脑的员工 Agent 仍走原有 DSH 主机路径；上游错误对客户端隐藏但以脱敏摘要记录在服务端日志，自动切换为顺序重试而非跨轮熔断，未接入流式/工具调用/计费统计。详见 [docs/AI.md](docs/AI.md) 与 [docs/AGENTS.md](docs/AGENTS.md)。
- **注册审核与 FRP 边界**：审核模式没有邮件/短信验证、邀请码或申请过期时间；待审核申请由管理员人工判断，不防批量提交。FRP 只启动 frpc 客户端，不提供公网服务器、NAT 打洞或 TLS；`publicUrl` 只是显示地址，不会探测可达性。管理后台的令牌不会回显，但 `frpc.toml` 含明文令牌，备份需保护。
- **服务端插件边界**：插件只能由管理员安装到服务器，成员只能启用目录里已安装的项；上传压缩包上限 12 MB、解压上限 32 MB / 1200 文件，并拒绝越界路径和原生 DSH YAML bundle。**上传的 DSH 插件是受信任的服务端代码，不做签名、沙箱或恶意代码扫描，权限与服务端进程相同**；提示词技能也能改变 AI 行为，所以只应安装可信且审阅过的包。除受控的 Moli 主机功能可进入绑定员工电脑外，插件只影响 AI 助手，不扩展普通 IM 或其他客户端 Electron 能力。v1.11.0 的 Moli 服务端更新只接受官方 `lexmount/moli` GitHub 稳定发布、固定 URL/归档名/大小/SHA-256 与内置目标清单，没有任意 URL 安装、自动后台更新或通用插件更新器；详见 [docs/PLUGINS.md](docs/PLUGINS.md) 与 [docs/MOLI.md](docs/MOLI.md)。
- **远程桌面边界（v1.8.0）**：所有已登录客户端都能请求查看，但移动端只读、服务端拒绝移动端 control 和 input；只有 Windows/Linux 桌面 Electron 可共享屏幕（Linux 未实机验证），并且**仅 `win32` 主机可被授予 control**（输入注入仍只有 Windows），其余主机只读。受信任的局域网 HTTP 明文下，**截屏画面与键盘鼠标输入都经服务器转发，管理员或能抓包的人能看到**，没有端到端加密。目标端可看到共享提示，授权仅对本次会话有效，60 秒内未确认即过期；默认允许“查看/控制”仅表示**允许别人发请求**，不会自动同意；把主机绑定为员工 Agent 后服务端会把该用户的 allow_assist/allow_control 置 1（仍是逐次确认）。当前仅全屏截图约 5 fps、无音频/文件传输/剪贴板同步/多显示器单屏切换或无人值守。详见 [docs/REMOTE.md](docs/REMOTE.md) 与 [docs/V18.md](docs/V18.md)。
- **新平台验证边界（v1.7.0；v1.8.0 更新）**：交付了 Linux arm64/x64 客户端、Linux arm64/x64 与 macOS arm64/x64 服务端以及 HarmonyOS PC Linux 兼容环境 arm64 服务端包；但本机没有 Linux、macOS 或 HarmonyOS PC 环境，只验证了交叉编译、文件格式/版本、归档结构、内嵌 DSH 清单及 tar 权限，**没有在对应系统实际启动、联网、安装、运行屏幕/录音/FRP 或做双机验证**。HarmonyOS PC 包不是原生 HAP，必须宿主提供可执行 Linux ELF 的兼容环境。v1.8.0 已让 Linux 客户端走同一远程共享/查看入口，但该路径与 Linux AI 主机仍未实机验收；Linux 主机不可被控制。请按 [docs/LINUX.md](docs/LINUX.md) 在目标系统自行复核后再生产部署。
- **验证边界（v1.12.1）**：`bun run test:all` 退出码 0，91 个测试、1,521 条断言通过（17 个文件，22.18 秒）；`bun run test:ui` 26 步 happy-dom 冒烟通过，0 个控制台错误；`bun run test:client` 两个主进程 mock 场景与 `bun run runtime:verify`（内置 DSH 对本地 mock Messages API）通过。新增 `tests/update-ui.test.mjs` 3 个用例/14 条断言覆盖更新中心检查/安装的 JSON 请求与托管插件保存请求体；`tests/ai-company.test.mjs` 7 个用例/171 条断言覆盖三协议模型发现与请求结构、公司统一模型自动切换携上下文、全部失败时客户端隐藏上游错误而服务端记录脱敏日志、成员屏蔽与总人格/身份回复/关键词规则；第三方中转与上游协议均由本地 mock fetch 验证，未使用真实在线中转站/模型 Key，Anthropic/Gemini 未对真实服务联网。未在真实 Electron 窗口、Linux/macOS/鸿蒙/手机实机或双机验证，详见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

## 开发、测试与构建

环境要求：Windows x64、**Bun 1.5.x**、**Node.js 22+**（实测 26.13.1，仅构建与打包用）。**运行时（包括 AI 助手）不需要用户另装 Node 或 DSH**：发布包自带内置 DSH 运行时。只有从源码重新生成该归档时才需要临时把 `@deepseek-ai/dsh@0.3.0-rc.4` 装到开发机 `node_modules` 并运行 `node scripts/build-dsh-runtime.mjs`（见 [docs/AI.md](docs/AI.md)）。

```powershell
bun install
node node_modules/electron/install.js   # 若 Electron 运行时尚未下载

bun run web:build      # web/src -> web/dist（Vue 3，运行时模板编译）
bun run web:embed      # web/dist -> server/src/embedded-web.mjs
bun run fetch:moli     # 按固定 v1.1.38 清单校验并重建本地 Moli gzip（首次/清理缓存后）
bun run build:server   # 编译 release/LANLink-Server.exe
bun run build:client   # 打包 release/LANLink-Client.exe（electron-builder portable）
bun run build          # 依次执行以上四步

bun run start          # 构建 Web 后直接用 Bun 启动源码服务端
bun run server         # 不重建 Web，直接用 Bun 运行服务端
```

```powershell
bun test tests           # 服务端 API + WebSocket 集成测试
bun run test:ui          # happy-dom UI 冒烟：真实 HTTP/WS 服务端 + 生产 bundle
bun run test:client      # Electron 主进程安全来源/连接逻辑的 Node mock 检查
bun run test:all         # 前两项
bun run test:ai-host     # 只跑 AI 工作主机（Electron 侧）管理逻辑测试
node scripts/build-dsh-runtime.mjs   # 从开发机 node_modules 重建内置 DSH 归档（需先装 dsh）
bun run runtime:verify   # 真实内置 DSH + 本地 mock API：图片、联网工具、推理强度与已安装插件
```

当前测试基线（v1.12.1）：`bun run test:all` 共 91 个测试、1,521 条断言通过（17 个文件，22.18 秒；含 UI 冒烟；Moli 实机用例用 `LANLINK_MOLI_LIVE=1` 启用）；`bun run test:ui` 26 步真实业务流通过（内置插件目录为 4 个，未安装的 Moli 不进入成员市场），0 个控制台错误。`bun run test:client` 两个 Electron 主进程 mock 场景 PASS，`bun run runtime:verify` 用 Windows 内置 DSH + 本地 mock Messages API 通过，不代表真实在线模型会主动调用工具；也没有跨平台实测、真实 GitHub Release 跨版本升级、真实 Chromium/Electron 窗口或双机验证。

**v1.12.1 发布验证**：`release/update-manifest.json` 2,939 B、SHA-256 `d487c9c773db167737fa8a1951d2c3b29909f4ba3c34c4b20632223e7675163d`（keyId `lanlink-9f7ed0460774`，8 个包条目，已通过 `verifyFeed` 验签）；`SHA256SUMS.txt` 1,421 B、SHA-256 `85d82f84a88a5c371c65648a74d7fac19641bb891af171ba6fc0c5021c0fc6a2`（15 个附件，共 16 个发布文件，逐项重算一致）。Windows Server FileVersion 1.12.1.0 / Client 1.12.1，Android 203 / HarmonyOS 2000003 / macOS 与 iOS 1.12.1。更新中心修复由真实服务端 + 签名清单 + store 请求路径回归覆盖，未对真实 GitHub Release 做在线安装端到端验证；Windows Server/Client、Linux/macOS/HarmonyOS PC 与移动端壳已完成交叉打包和目标检查，未在真实 Linux/macOS 主机或手机启动，详见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

### 仓库结构

```text
server/src/            app.mjs（API/WS）、db.mjs（SQLite schema）、index.mjs（CLI）、security.mjs、
                       ai-service.mjs（Agent/密钥/运行队列）、ai-vault.mjs（API Key 加密）、plugins.mjs（服务端插件目录/校验/启用）、
                       remote-service.mjs（远程桌面设备/授权/中转）、frp-service.mjs（内置 frpc 配置/启停）、embedded-frp.mjs（构建生成的嵌入资源）、
                       org-service.mjs（职位/上下级权限）、dsh-upgrade.mjs（服务端 DSH 升级/回滚）；
                       embedded-moli.mjs 是构建生成的 Moli 内嵌运行时
shared/                dsh-proc.mjs（DSH JSON-RPC 进程适配）、dsh-bundle.mjs（内置运行时定位/校验/解压）、ai-host.mjs（设备 AI 主机）、moli-feature.mjs（Moli 版本/哈希/工具源码/物化）、platform.mjs（跨平台目标/产物/节点与 frpc 名称）
web/src/               Vue 3 源码：components/（含 AiView、AdminAiPanel、AdminFrpPanel、PluginMarketplaceView、AdminPluginsPanel、RemoteDesktopView、RemoteRequestDialog、RemoteControlOverlay、AgentWorkView、AdminPositionsPanel、AdminDshUpgradePanel）、store/、utils/、styles.css、ai.css、plugins.css、remote.css、v18.css
client/                Electron main.cjs、preload.cjs、connect.html、remote-input.ps1（Windows 输入注入辅助；Linux 客户端共用前三个）
mobile/                android/（Java WebView 壳）、harmony/（ArkUI/ArkWeb 工程）、ios/（SwiftUI/WKWebView Xcode 工程）、macos/（Electron 壳）
scripts/               构建 Web、嵌入资源、跨目标打包（build-server.mjs --target、build-dsh-runtime.mjs）、verify-dsh-runtime.mjs、embed-frp.mjs、embed-moli.mjs、fetch-moli.mjs、生成图标、build-linux-portable.py、build-harmony-pc-server.py、build-macos-portable.py
runtime/               Windows 的 dsh-runtime.tar.gz 与清单；其他目标在 runtime/v17/<target>/（各约 150–190 MB；不入库，由构建脚本生成）
tests/                 api.test.mjs、ai.test.mjs、ai-host.test.mjs、ai-v120.test.mjs（图片/推理/内置归档）、plugins.test.mjs、moli.test.mjs（Moli 安装/主机功能/运行时/真实抓取）、remote.test.mjs、v15.test.mjs（注册审核/员工 Agent/群协作）、frp.test.mjs、v17.test.mjs（跨平台目标/运行时/服务端格式）、v18.test.mjs（职位/工作事件/DSH 升级）、ui-smoke.mjs
assets/                icon.ico、icon.png、frp/frpc.exe.gz 与 frpc-v0.72.1-{linux,darwin}-{amd64,arm64}.gz（frp v0.72.1，按目标嵌入服务端）；moli/licenses/ 第三方许可证（moli-*.gz 本地重建、不入库）
docs/                  架构、API、AI 指南、开发、验证、安全等文档
```

## 文档

| 文档 | 内容 |
| --- | --- |
| [docs/AI.md](docs/AI.md) | AI 助手：管理员人格配置、Key 策略、**内置 DSH 运行时**、图片识别/联网搜索/深度思考、设备主机与安全边界；v1.12.0 公司统一模型、第三方供应商/自定义模型、自动切换、成员屏蔽与总人格/关键词规则 |
| [docs/PLUGINS.md](docs/PLUGINS.md) | 服务端插件市场：管理员安装/上传/卸载，成员启用，清单格式、运行路径与信任边界 |
| [docs/MOLI.md](docs/MOLI.md) | v1.11.0：Moli 智能浏览器，管理员安装/成员启用，员工电脑上的 `moli_search`/`moli_fetch`，服务端官方检查更新/升级/回退，升级运行时校验分发与安全边界 |
| [docs/REMOTE.md](docs/REMOTE.md) | 远程桌面：逐次授权、设备与共享设置、WebSocket 协议、截屏与输入注入、多设备控制及安全边界 |
| [docs/UPDATE.md](docs/UPDATE.md) | v1.9.0：签名更新清单、校验、平台支持边界、helper 替换/回滚、发布与排错 |
| [docs/V18.md](docs/V18.md) | v1.8.0：DSH 升级与回滚、职位等级/上下级管理、员工工作事件与随时派发、全端远程桌面（移动端只读）、新增 API 与边界 |
| [docs/AGENTS.md](docs/AGENTS.md) | 一人公司 Agent 控制台（v1.5.0）：注册审核、电脑员工 Agent 绑定与人格技能、群 @ 指令与接力、FRP 公网接入 |
| [docs/MOBILE.md](docs/MOBILE.md) | 原生客户端（v1.6.0）：Android、HarmonyOS、iOS 自签名 Xcode 工程与 macOS；构建、连接、权限、签名和验证边界 |
| [docs/LINUX.md](docs/LINUX.md) | v1.7.0 新平台：Linux 客户端、Linux/macOS 多架构服务端、HarmonyOS PC Linux 兼容环境服务端包；命令行、构建、边界与未验证项 |
| [docs/FEATURES.md](docs/FEATURES.md) | 完整功能清单与明确未交付/未验证的能力 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 架构图、模块、数据表、权限、实时通道与打包流水线 |
| [docs/API.md](docs/API.md) | REST API、DTO、WebSocket 事件与通话信令 |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | 本地开发、源码导航、测试策略、发布步骤、FAQ |
| [docs/VERIFICATION.md](docs/VERIFICATION.md) | 本机实际测试结果、产物哈希与验证边界 |
| [SECURITY.md](SECURITY.md) | 漏洞报告方式、信任模型与加固清单 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 参与开发与提交 PR 的约定 |
| [docs/README.md](docs/README.md) | 文档阅读路线与索引 |
| [CHANGELOG.md](CHANGELOG.md) | 版本更新记录、兼容性与升级说明 |

## 发布

发布由维护者在 Windows 上完成：运行 `bun run test:all`、`bun run test:client`、`bun run build`，再用目标构建脚本生成 Linux/macOS 服务端、Linux 客户端和 HarmonyOS PC 包（见 [docs/LINUX.md](docs/LINUX.md)），并构建 Android APK、HarmonyOS HAP 与 macOS zip（见 [docs/MOBILE.md](docs/MOBILE.md)）；核对 `release/` 下全部附件的 SHA-256 后创建 Release 上传所有平台附件与 `SHA256SUMS.txt`。具体版本同步与发布步骤见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。 v1.9.0 发布还必须运行 `scripts/build-update-feed.mjs` 生成签名 `release/update-manifest.json`，并将它与 `SHA256SUMS.txt` 一并上传。

## 贡献

欢迎提交 Issue 和 Pull Request。修 bug、改 UI、写文档都可以；提交前请先读 [CONTRIBUTING.md](CONTRIBUTING.md)，在本地跑 `bun run test:all` 与 `bun run test:client`。安全漏洞不要发公开 Issue，请按 [SECURITY.md](SECURITY.md) 私下报告。

## License

[MIT](LICENSE) © LANLink contributors
