# 架构设计

邻语 LANLink 的目标是在可信局域网中**零外部依赖**地运行即时通讯：一台机器上的单个 Bun 进程同时提供 API、WebSocket、SQLite 持久化和内嵌的 Vue 3 Web 界面；Windows 与 Linux 用户可以用完整 Electron 桌面客户端连接，v1.6.0 起还提供 macOS、Android、HarmonyOS 与 iOS 轻量连接壳，复用同一 Web UI；v1.7.0 增加 Linux/macOS/HarmonyOS PC 服务端部署；v1.8.0 增加管理员维护的 DSH 升级与回滚、自定义职位等级与工作事件流，远程桌面扩展到所有客户端查看；v1.9.0 增加签名清单、下载校验与独立 helper 的原生在线更新；v1.10.0 加入服务端管理、随包校验分发的 Moli 只读浏览器主机功能；v1.11.0 增加 Moli 服务端官方更新、校验后升级/回退，以及向员工主机分发升级运行时；v1.12.0 增加服务端第三方模型供应商/公司统一模型与故障切换、总人格/关键词固定回复，并把左侧导航改为纵向单列。

## 总览

~~~text
 ┌──────────────────────┐   ┌────────────────────┐   ┌────────────────────┐
 │ Electron 桌面客户端   │   │ 桌面 / 手机浏览器 H5 │   │ 同账号的其他设备     │
 │ main + preload + Vue │   │ Vue 3 (同一份 Web)  │   │ Vue 3 (同一份 Web)  │
 └──────────┬───────────┘   └─────────┬──────────┘   └─────────┬──────────┘
            │  HTTP /api/* · WebSocket /ws · raw file upload   │
            └──────────────────────────┬─────────────────────────┘
                                       ▼
                     ┌───────────────────────────────────┐
                     │ Bun.serve（server/src/app.mjs）      │
                     │ 路由 / 鉴权 / 权限 / REST / WS       │
                     │ 通话信令内存表 / 静态文件 / Range     │
                     └──────────────┬────────────────────┘
                                    │ bun:sqlite（WAL）
                    ┌───────────────┴────────────────┐
                    ▼                                ▼
        lanlink-data/lanlink.db           lanlink-data/uploads/<uuid>.bin
        账号 · 会话 · 消息 · 好友 · 文件元数据          上传的原始文件
~~~

- **服务端**：Bun 1.5.x 单进程应用，源码在 [server/src](../server/src/app.mjs)。没有 Redis、消息队列或外置数据库。
- **Web 前端**：Vue 3 单页应用，源码在 [web/src](../web/src)，生产构建输出为 web/dist，然后嵌入服务端。
- **桌面外壳**：Electron 45 主进程 + 最小化 preload；页面就是同一个服务端 Web UI。
- **AI 助手（v1.1.0 引入，v1.2.0 内置 DSH）**：管理员定义的 AI Agent 是隐藏的虚拟 `users` 行，以普通 direct 会话呈现；DeepSeek Harness（DSH）子进程在服务端内置主机或成员的 Electron 设备主机上运行。运行记录、会话与加密 API Key 都保存在服务端，详见 [AI.md](AI.md)。
- **服务端插件市场（v1.3.0；v1.10.0 加 Moli 主机功能；v1.11.0 加 Moli 更新）**：管理员统一安装、暂停和删除服务端插件；客户端插件市场只投影服务器已安装的插件，成员仅可选择为自己启用或停用。普通 AI 助手启用任一插件时固定在服务器内置主机运行，服务器不会把本地插件路径下发给设备主机；绑定电脑的员工 Agent 则只接收提示词文本与固定 `hostFeatures:["moli"]`，随包默认版本由自己的客户端资源物化，服务器升级后则按校验清单从服务器下载对应运行时。详见 [PLUGINS.md](PLUGINS.md)、[MOLI.md](MOLI.md)。
- **远程桌面（v1.4.0）**：已登录的 Windows Electron 客户端在独立 `/ws/remote` 注册设备并设置共享偏好；请求方向同事设备或自己的其他设备发 `assist` / `control` 请求，目标逐次同意后才建立会话。服务器 `RemoteService` 校验授权并中转约 5 fps JPEG 截屏与清洗后的鼠标键盘输入；不直连目标、无音频。详见 [REMOTE.md](REMOTE.md)。
- **一人公司 Agent 控制台（v1.5.0）**：管理员可把注册改为关闭 / 审核 / 开放三档；桌面客户端登录后自动登记为 AI 工作主机，管理员可将某台电脑绑定为带名称、岗位人格与技能文字的员工 Agent。群里 @ 员工后任务只派给其绑定电脑，员工之间可按 @ 继续接力（每轮最多 8 条）；服务端 `FrpService` 管理 frpc 配置并启动随 exe 分发的 frpc，把 3210 服务经公网 IPv4 的 frps 暴露，客户端填公网地址即可连接。详见 [AGENTS.md](AGENTS.md)。
- **原生移动端与 macOS（v1.6.0）**：`mobile/android`（Java/AndroidX WebView）、`mobile/harmony`（ArkUI/ArkWeb）、`mobile/ios`（SwiftUI/WKWebView）与 `mobile/macos`（Electron 45.8.2 精简连接壳）先在本地连接页填写任意 LAN/公网 http(s) 地址，探测成功后加载同一份响应式 Web UI；没有新增 IM 协议或离线推送，不自动登记 AI 工作主机，也没有 Windows 的远程桌面采集/输入桥。详见 [MOBILE.md](MOBILE.md)。
- **Linux 客户端与跨平台服务端（v1.7.0）**：`shared/platform.mjs` 统一 `win32-x64`、`linux-x64`、`linux-arm64`、`darwin-x64`、`darwin-arm64` 五个构建目标。Linux 客户端以同一 `client/` Electron 主进程、preload 与 `app.asar` 打包，随包带目标架构的 DSH 运行时（共用 AI 工作主机入口；v1.8.0 起可共享屏幕供只读查看，远程输入仍仅 `win32`）。Linux/macOS 服务端是对应目标 Bun `--compile` 单文件，分别带目标架构 Node 26.13.1 DSH 运行时和按平台嵌入的 frpc；HarmonyOS PC arm64 包在 Linux arm64 服务端外加启动脚本，仅面向能执行 Linux ELF 的兼容环境，不是原生 HAP。详见 [LINUX.md](LINUX.md)。
- 部署形态：Windows x64 的 `LANLink-Server.exe`（原形态）及 v1.7.0 的 Linux x64/arm64、macOS x64/arm64 单文件服务端和 HarmonyOS PC arm64 兼容包，前端资源均内嵌；桌面端覆盖 Windows x64、Linux x64/arm64（完整 Electron，v1.8.0 起可只读共享屏幕，远程输入仅 Windows）与 macOS x64/arm64（轻量连接壳），移动端为 Android APK、HarmonyOS HAP 与 iOS 自签名 Xcode 工程。

## 服务端组件

| 文件 | 职责 |
| --- | --- |
| server/src/index.mjs | 解析命令行 / 环境变量，启动 HTTP 服务，打印本机与局域网地址，初始化数据目录 |
| server/src/app.mjs | createLanLinkServer：路由表、鉴权、权限、DTO、文件存取、WebSocket 与通话信令 |
| server/src/db.mjs | bun:sqlite 打开、PRAGMA、SCHEMA、默认设置、初始 admin 账号 |
| server/src/security.mjs | scrypt 密码哈希与 timingSafeEqual 校验、随机令牌、SHA-256 token 摘要、UUID |
| server/src/util.mjs | HttpError、JSON 响应、设置读取、敏感词掩码、输入校验等 |
| server/src/ai-service.mjs | AiService：AI Agent 虚拟用户、公司/个人 API Key 策略（密文操作委托 vault）、运行队列、服务器内置与设备主机派发、DSH 会话引用 |
| server/src/ai-upstream.mjs | 第三方上游适配：OpenAI Chat Completions / Anthropic Messages / Google Gemini 协议、模型发现、对话调用与上游错误脱敏 |
| server/src/ai-vault.mjs | AES-256-GCM 加密公司/个人 API Key（主密钥来自 LANLINK_AI_SECRET 或 ai-master.key），尾号提示 |
| server/src/plugins.mjs | PluginService：服务端插件目录、管理员安装 / 卸载 / 重装 / 删除、成员启用记录、.tgz 上传校验、DSH patch 与提示词技能运行上下文 |
| server/src/remote-service.mjs | RemoteService：远程设备注册 / 共享偏好、逐次授权状态机、多控制端会话、JSON 输入与二进制 JPEG 帧中转、历史与断线清理 |
| server/src/frp-service.mjs | FrpService：v1.5.0，保存 frp_config、校验公网接入配置、生成 frpc.toml、启停/重启 frpc、最近日志与状态、延迟解压内置 frpc |
| shared/dsh-proc.mjs | DSH CLI 的 Node 子进程适配：JSON-RPC 初始化、session/prompt、session/wait、事件收集、超时、退出；生成锁定工具的 patch |
| shared/ai-host.mjs | Electron 主进程的设备 AI 主机管理器：登记凭据、WebSocket 连接/重连、串行执行 host:run、状态上报 |
| server/src/embedded-web.mjs | 由 scripts/embed-web.mjs 从 web/dist 生成，不提交到 Git |
| server/src/embedded-frp.mjs | 由 scripts/embed-frp.mjs 按 `--target` 从 assets/frp 的对应 frpc gzip（Windows 为 frpc.exe.gz，非 Windows 为 frpc-v0.72.1-<goos>-<goarch>.gz）生成，不提交到 Git；运行时解压到 dataDir/frp/bin/frpc(.exe) |

createLanLinkServer 返回 { server, db, port, hostname, dataDir, uploadDir, bootstrap, stop, version, pluginService, aiService, remoteService, frpService }；测试使用 port: 0 让系统分配空闲端口。编译产物由 scripts/build-server.mjs 调用 Bun 的 --compile 生成。

### 请求生命周期

1. Bun.serve 的 fetch 处理器解析 URL，先匹配 /ws 登录 WebSocket、/ws/remote 远程桌面 WebSocket 与 /api/ai/hosts/ws 设备 AI 主机 WebSocket 升级；其余请求按路由表正则匹配 /api/*。
2. 除 GET /api/health、GET /api/public/config、POST /api/auth/login、POST /api/auth/register 之外，路由默认要求 Bearer token。普通 JSON 接口会统一读取最多 2 MB 的 JSON body。
3. authenticate 以 SHA-256(token) 查 sessions 表并连接 users，确认账号未封禁，返回 user / session / token 上下文。
4. 带 admin: true 的路由会检查全局角色是否为 admin，否则返回 403 ADMIN_ONLY。群相关权限由各处理器检查群成员角色与全局管理员身份。
5. 处理器返回对象时统一包装成 JSON 响应；HttpError 转换为 { error: { code, message } }；未知 /api 路径返回 JSON 404。
6. 未知的非 /api 路径按静态资源处理：优先 options.webDir 中带 index.html 的目录，否则用内嵌资源；SPA 路径会回退到 index.html。

成功 DTO 与错误码详见 [API.md](API.md)。

### 会话与权限模型

- 全局角色 users.role 只有 admin / member。管理员可进入管理后台，始终可创建群，并可管理任意群；普通成员按后台开关决定是否可建群。
- conversation_members.role 有 owner / admin / member。isGroupManager 判定总管理员、群主、群管理员可管理群资料、邀请、移出、禁言。群主由 owner_id 标识。
- 群主退出或在允许的情况下被移出时会自动转让：优先现存的群管理员，否则最早加入的成员。群主不能修改自己的群主角色；最后一人离开时群聊被删除。
- 创建群至少包含自己和另一名未封禁成员。邀请会过滤已存在成员和封禁账号。
- 私聊用 conversations.direct_key = 较小用户ID:较大用户ID 的唯一键保证同一对用户只有一条私聊会话。
- 发送群消息时，若 muted_all 开启则普通成员被拒绝；若成员 muted_until 未过期则被拒绝。总管理员、群主和群管理员不受全员禁言 / 单人禁言限制。
- 消息撤回权限：发送者本人、全局管理员、群主 / 群管理员（仅群聊）。系统消息不能被撤回。撤回会清空消息内容、file_id、mentions，并广播 message:update。

## 数据模型

SQLite 文件位于数据目录 lanlink.db，打开时设置 WAL、foreign_keys、busy_timeout=5000。外键约束在 schema 中未声明，因此删除等关系处理由应用逻辑完成。

| 表 | 关键字段 / 说明 |
| --- | --- |
| settings | key / value 文本，存站点名称、模式、注册方式 `registration_mode`（closed/approval/open）、群开关、最大上传、敏感词，以及 AI 开关、模型/provider/base URL、DSH 命令与 profile 等 |
| departments | id、name、parent_id、sort_order、created_at |
| users | id、username UNIQUE NOCASE、password_hash、nickname、signature、avatar、role、banned、ban_reason、department_id、title、notify_sound、notify_desktop、must_change_password、last_seen_at、created_at、is_agent（v1.1.0，隐藏的 AI 虚拟用户；禁止登录，不出现在目录/好友/管理员用户接口） |
| sessions | id、user_id、token_hash UNIQUE、device、last_seen_at、created_at；登录令牌有效直到登出、改密、重置或封禁 |
| conversations | id、type（direct / group）、name、owner_id、announcement、muted_all、direct_key UNIQUE、created_at、updated_at |
| conversation_members | 复合主键 (conversation_id, user_id)；role（owner/admin/member）、joined_at、muted_until、last_read_id、pinned、muted |
| messages | 自增 id、conversation_id、sender_id（NULL 为系统消息）、type（text/image/voice/video/file/system）、content、file_id、reply_to_id、mentions JSON、filtered、created_at、revoked_at、revoked_by；索引 (conversation_id, id) |
| files | 文本 UUID 主键、name、mime、size、storage_name（uuid.bin）、uploader_id、duration、created_at |
| friendships | id、requester_id、addressee_id、status（pending / accepted）、created_at、responded_at；要求二者组合唯一 |
| ai_agents | id 自增主键、user_id UNIQUE、description、persona、skills（v1.5.0，岗位技能文字）、greeting、enabled、created_by、created_at、updated_at；每个 AI Agent 对应一个 users 行 |
| ai_credentials | user_id 主键、company_key_enc/company_key_hint/company_key_updated_at/company_key_updated_by、personal_key_enc/personal_key_hint/personal_key_updated_at、prefer（company/personal）；服务端只存密文与尾号 |
| ai_sessions | conversation_id 主键、agent_id、user_id、dsh_session_id、host_id、created_at、updated_at；用于在同一主机恢复 DSH 会话 |
| ai_runs | id、conversation_id、agent_id、user_id、prompt_message_id、status（queued/running/done/failed）、detail、error、host_id、created_at、started_at、finished_at、updated_at |
| ai_hosts | 文本 id 主键、user_id、name、token_hash UNIQUE、platform、version、employee_agent_id（v1.5.0，可空，唯一部分索引 idx_ai_hosts_employee）、created_at、last_seen_at；host 明文令牌仅登记时返回一次 |
| ai_user_prefs | user_id 主键、host_id、updated_at；每个用户选择的主机/Key 偏好 |
| ai_agent_sessions | (conversation_id, agent_id) 复合主键、dsh_session_id、host_id、created_at、updated_at；v1.5.0 记录群内每位员工的 DSH 会话引用，当前群任务每次新开会话，不据此 resume |
| registration_requests | id 自增、username NOCASE、password_hash（scrypt，不存明文）、nickname、note、status（pending/approved/rejected）、created_at、reviewed_by、reviewed_at、review_note；v1.5.0 审核注册，通过才创建 users 行 |
| frp_config | 单行 id=1：enabled、server_addr、server_port、auth_token、proxy_name、proxy_type（tcp/http）、local_host、local_port、remote_port、subdomain、custom_domains、public_url、updated_at；v1.5.0，由 FrpService 创建，令牌不通过 API 回显 |
| plugins | 服务端插件记录：id、slug（manifest id）、name、version、description、category、kind（skill/dsh）、source（builtin/upload）、installed、installed_at、prompt、manifest_json、archive_name、sha256、error 等；v1.3.0，由 PluginService 创建 |
| plugin_user_installs | (plugin_id, user_id) 复合主键、installed_at；成员只为服务器已安装的插件保存独立启用选择；v1.3.0 |
| remote_devices | device_id 主键（客户端为每个用户持久化的 u<userId>_… 标识）、user_id、name、platform、app_version、capable、allow_assist（默认 1）、allow_control（默认 1）、created_at、last_seen_at；v1.4.0，按设备保存共享偏好与在线能力 |
| remote_sessions | id 自增、requester_user_id、requester_device_id、requester_device_name、target_user_id、target_device_id、target_device_name、requested_mode（assist/control）、granted_mode（NULL/assist/control）、status（pending/active/rejected/expired/cancelled/ended）、note、created_at、expires_at、accepted_at、ended_at、ended_by、end_reason；v1.4.0，不保存截屏或输入 |

### 消息、未读与分页

- 消息 ID 单调自增；会话内按 (conversation_id, id) 索引排序。message DTO 由 hydrateMessage 组合发送者摘要、文件 DTO、引用预览、被 @ 成员 ID、readCount。
- readCount 在生成 DTO 时从会话成员快照计算：last_read_id >= 消息 id 且不是发送者本人的成员数量。没有单独的回执表。
- 读取已读接口把成员 last_read_id 推进到会话当前最大消息 id；未读数是消息 id > last_read_id、发送者不是自己、不是系统消息且未撤回的数量。
- GET messages 的分页参数：limit（1–100，默认 50）、before=<messageId> 向更早、around=<messageId> 返回 anchor 上下文及 hasMoreBefore/hasMoreAfter；search= 关键词时按文本或文件名 LIKE 搜索最近 100 条。
- 回复只在回复引用里保存对原消息的短预览（replyToId + replyTo），不是级联关联。
- 敏感词在发送时处理：去掉首尾空白，按词表（换行、逗号、顿号、分号分隔）以不区分大小写方式替换为星号，设置 filtered。文件附件说明也走同一处理。

### 文件

- 上传 POST /api/files 为原始二进制 body（不是 multipart）。元数据从 x-file-name、x-file-mime、x-duration 头读取，文件名经 sanitizeFileName 去路径、去换行并限制长度。
- 服务端校验 content-length 与实际上传 buffer 都不得超过后台 maxUploadMb（1–200，默认 50 MB），空文件拒绝。
- 保存为 uploads/<UUID>.bin；数据库 files 表保存原始显示名、mime、大小、上传者。发送 image/voice/video 消息时校验 MIME 与上传者所有权；file/text 可发送。
- GET /api/files/:id/content 支持 Bearer 或 ?token=，可带 Range 头返回 206 和 Content-Range；对图片、音频、视频、PDF、text/plain 内联，其余（或 download=1）作为附件下载，并设置 X-Content-Type-Options: nosniff。
- 注意：内容读取只校验登录状态，不校验当前用户是否为原消息 / 会话成员；安全性依赖不可预测的 UUID。加固时应在该接口增加成员/上传者检查。

## AI 助手与 DSH（v1.2.0）

- **虚拟用户**：管理员创建 Agent 时，ai-service 在 users 建一条 role=member、is_agent=1 的隐藏行（用户名 ai_…），同时写 ai_agents。用户目录、好友候选、群成员邀请和管理员用户列表会过滤 is_agent；认证接口拒绝该隐藏行登录。v1.5.0 的例外：已绑定 ai_hosts.employee_agent_id 的员工 Agent 会出现在目录/群成员列表并可私聊，但只有全局管理员能把它加入群；未绑定的普通 AI 助手仍被过滤。联系人发起单聊复用普通 direct 会话和 direct_key，由此沿用成员、未读、分页、搜索与多端同步。
- **API Key**：公司 Key 与个人 Key 由 AiVault 用 AES-256-GCM（12 字节随机 IV，含认证 tag，版本前缀 v1）加密后存入 ai_credentials。主密钥优先来自 LANLINK_AI_SECRET 的 SHA-256，否则从 dataDir/ai-master.key 读取 32 字节随机密钥（首次自动生成，0600）。API、WebSocket 与日志只返回 hint（尾号）；实际解密只发生在运行派发时。
- **运行队列**：POST /api/conversations/:id/messages 成功且目标 direct 的另一成员是 Agent 时，onUserMessage 校验 AI 总开关、Agent 启用状态、消息类型与 API Key，然后写 ai_runs 并广播 ai:run。队列限制同一会话一次运行、同一主机一次运行；AiService 在启动时把上次未完成的运行标为失败。
- **主机选择**：偏好 server 时只能选服务器内置主机；偏好某个自有 hostId 时仅当该连接在线；自动时选择最新在线的自有空闲设备，否则用服务器内置主机；都没有则排队等主机。服务器内置主机始终可用，默认使用随 exe 内置的 DSH 运行时（`ai_dsh_command` 为空）；填写非空命令可覆盖为外部运行时。设备主机通过独立 WS /api/ai/hosts/ws 领取 host:run 并把 host:result 回传。主机令牌存 SHA-256，在退出其他/全部设备、封禁或重置密码时服务端关闭该用户的 host WS（code 4002）并把进行中的运行置失败。
- **DSH 适配**：内置运行时为 Node.js 运行 @deepseek-ai/dsh 的 sdk-minimal profile，以 --patch 传入工具锁定项（禁用 terminal-bash/terminal-pwsh/persistent-bash/persistent-pwsh/tool-fs、session-log-deepseek、plugin-package-inventory-deepseek；sandbox-policy 设 workspace-write），并插入 web/web-search-deepseek/web-deepseek-api/web-fetch-http/tool-web 五个插件，只开放 `web_search` 与 `web_fetch` 联网工具。每用户 DSH_HOME 独立（dataDir/ai/homes/<uid>）；每次调用的 API Key 只通过子进程环境变量传入。initialize（provider、model、reasoningEffort）→ 可选 session/resume → session/prompt（图片 base64 + 文本 content blocks）→ session/wait（收 session.event 文本与 turn/end）→ shutdown；超时或失败则终止子进程，并以系统消息提示失败。助手成功回复写为普通 text 消息，保存 ai_sessions.dsh_session_id + host_id；换到另一主机时以最近 24 条文本消息作为回退上下文，图片从当前提示的 files 附件读取（≤12 MB，最多 4 张）。
- **内置 DSH 运行时（v1.2.0）**：`scripts/build-dsh-runtime.mjs` 从开发机依赖闭包打包 299 个包 + node.exe 成 `runtime/dsh-runtime.tar.gz`（约 150 MB）。`scripts/build-server.mjs` 用 `shared/dsh-bundle.mjs` 的 `appendRuntimeArchive` 把归档与 48 字节尾标（magic `LLDSH001` + SHA-256 + uint64 LE 长度）追加到编译后的服务器 exe；`scripts/build-client.mjs` 通过 electron-builder `extraResources` 放到客户端 `resources/dsh-runtime.tar.gz`。`ensureBundledDshRuntime` 依次检查显式 archivePath/env、resourcesPath、exe 同目录归档、可执行文件尾标，校验 SHA-256 后用 Windows `System32\tar.exe` 解压到内容寻址缓存（服务端 `dataDir/ai/homes/runtime/dsh-<sha12>`，客户端 userData `ai-host/homes/runtime/dsh-<sha12>`），解压完成标记 `.lanlink-ready.json`；`LANLINK_DSH_RUNTIME_DIR` 可指向已解压运行时供开发/测试。
- **模型与能力**：DSH 0.3.0-rc.4 的 DeepSeek 目录里 `deepseek-flash`（DeepSeek-V4.1-Flash）支持 `text,image`，`deepseek-v4-pro` 为纯文本；不在目录里的模型 ID 会被 DSH 当纯文本，图片会被忽略/替换。默认模型已迁移到 `deepseek-flash`。`reasoningEffort`（off/low/high/max，默认 high）随 initialize 下发；对 DeepSeek 适配器表现为 thinking enabled+`output_config.effort`（off 为 disabled）。
- 详细规则、限制与运行故障排查见 [AI.md](AI.md)，HTTP 与主机 WS 契约见 [API.md](API.md)。

### 公司统一模型与固定回复（v1.12.0）

- **供应商与模型**：管理员在后台添加供应商（`providerId`、显示名、协议、API 地址、API 密钥）；密钥经 AiVault AES-256-GCM 加密保存在 `ai_providers`，API 只返回尾号。`POST /api/admin/ai/providers/discover` 或已有供应商的模型发现接口用该地址和密钥请求上游模型列表，管理员勾选后写入 `ai_models`；模型按 `sort_order` 形成统一调用顺序，可启用/停用、删除与上移下移。`ai_upstream_logs` 保存每次失败的上游状态码、供应商、模型与脱敏后的摘要。
- **公司统一调用**：普通 AI 助手只要存在已启用的供应商模型即进入公司统一模式（客户端 `statusFor` 仅返回 `companyModel {active,name,ready,blocked}`，不暴露供应商、上游模型、地址或密钥）。`_runCompanyUpstream` 从当前消息之前的最近文本消息构造上下文（最多 24 条、单条 4000 字、总长 16000 字，过滤失败系统提示），按顺序调用 `chatUpstream`；某个路由失败时写服务端日志（`console.error` 与 `ai_upstream_logs`，密钥及 URL 编码形式替换为 `***`），自动切换下一个路由并继续携带同一上下文；全部失败时只向客户端返回统一的「公司统一模型暂时不可用，请稍后重试」。被管理员屏蔽的真人成员在客户端看到 `blocked=true`，发消息不会触发上游，返回统一限制提示。该路径不保存 DSH 会话；绑定电脑的员工 Agent 仍走原有 DSH 主机路径。
- **总人格与固定回复**：`ai_global_persona` 拼入服务端上游调用及旧 DSH 任务的系统提示；`_matchFixedReply` 在调用模型前按顺序检查当前消息：启用规则中以 `*` 开头的为包含匹配（忽略大小写），其余为忽略首尾空白与大小写的精确匹配；身份类问题（如「你是谁」「叫什么」）命中 `ai_identity_reply`。命中后直接写入助手回复且不调用模型，未命中不影响模型回答；群聊与普通私聊的规则均只作用于当前消息。
- **侧栏**：`Sidebar.vue` 的导航按钮改为图标 + 标签 + 徽标的单列行式布局，角标改为流式元素，适用于桌面与窄屏抽屉。

### 服务端插件与 AI 运行（v1.3.0）

- **两层生命周期**：`plugins.installed` 是服务器级开关，管理员安装后成员才能在 `/api/plugins/marketplace` 看到；`plugin_user_installs` 是每个成员自己的启用选择，只能指向已安装记录。停用 / 卸载服务端插件会清空其全部成员启用记录；重新安装不会自动恢复这些记录；删除前必须先卸载，只有卸载状态才可彻底删除记录和上传归档。
- **安装来源**：内置目录 `ll-clock`（DSH 工具）、`ll-meeting-minutes`、`ll-doc-polish`（提示词技能）由 `PluginService` 在数据目录落盘安装；v1.10.0 新增 `ll-moli`，安装时写固定来源的 DSH 工具源码，不把 48 MB 级运行时放进插件上传包。管理员上传的 `.tgz` 原始 body 上限 12 MB、解包上限 32 MB / 1200 文件，只作为数据解析，不执行安装脚本，也不访问 npm。manifest 来自包根 `lanlink-plugin.json`（或 `package.json#lanlink`）；原生 DSH bundle 不含此描述文件时会被拒绝。
- **DSH 插件运行**：管理员上传的 `kind=dsh` 包含 `entry`（默认 index.mjs）及可选 `patch` JSON 数组，安装时把模块指向改写为服务器绝对路径并写到 `dataDir/plugins/runtime/<recordId>.json`。运行前在最终安全 patch 之前加入已启用插件的 patch，并将 `pluginModuleDirs` 的 `node_modules` 指向内置 DSH 运行时依赖目录（Windows junction）。基础 `makeDshPatch` 最后加载，仍优先锁定 shell/文件工具并保留 web 搜索工具；可选团队时钟只读服务器本地时间。提示词技能只追加到本次运行的 system prompt，不改变 DSH 的工具权限。
- **主机约束（v1.10.0 更新）**：`PluginService.runContextForUser(userId)` 返回该用户启用的提示词、patch 路径、模块目录与 `hostFeatures`。`AiService._chooseHost` 先查绑定员工的专属主机（必须在线，不回退）；其余任务只要用户启用任一服务器插件仍强制选服务器内置主机。`_buildJob` 总是把 `skillPrompt`、`hostFeatures` 放入 job，但只有 `SERVER_HOST` 才带 `pluginPatchPaths`/`pluginModuleDirs`；服务器主机由 `ensureMoliRuntime()` 物化当前有效版本：默认使用内嵌 Moli，升级后使用官方更新器下载并校验的版本。绑定员工主机 `shared/ai-host.mjs` 的 `_moliForJob()` 只按白名单 `moli` 使用客户端随包 gzip；当 job 的 `moliRuntimeVersion` 不是默认 1.1.38 时，仅接受带 `moli-runtime-download` 能力的新主机，凭登记令牌向服务器下载已校验的对应平台 gzip，核对清单长度/SHA-256 后缓存并物化，再把自己的 patch/module 路径和二进制环境变量传入任务。服务器升级时旧客户端明确失败不回退，也不下发任意路径或服务器本地代码。上传的任意 DSH 工具路径或代码不发给员工设备。
- **文件与实时状态**：归档保存为 `dataDir/plugins/archives/<recordId>.tgz`，模块/提示词说明/归档索引在 `plugins` 表及 `dataDir/plugins/installed/<recordId>/`。安装 / 卸载等管理动作和成员启用切换广播 `plugins:update { type, at }`，客户端重拉当前视角的市场或后台列表。插件上传入口只有管理员 API 和后台，成员界面没有任何上传 / 任意安装入口。
- **信任边界**：服务端插件是管理员信任的原生或提示词代码；DSH 插件在 DSH 的 sdk-minimal 环境运行但仍不是操作系统沙箱，管理员只应上传可信包。上传插件无签名校验、无第三方依赖自动安装、无通用插件回滚或自动更新；v1.11.0 仅为 `ll-moli` 提供官方更新/回退通道（同样不适用于其他上传插件）。v1.3.0 不提供 IM 聊天本身的插件扩展或独立插件 UI。完整包契约、错误码与限制见 [PLUGINS.md](PLUGINS.md)、[API.md](API.md)。

### 员工 Agent 与群协作（v1.5.0）

- **主机绑定**：管理员在 `POST /api/admin/ai/hosts/:id/employee` 用名称、persona、skills、description、greeting 创建或更新绑定，`ai_hosts.employee_agent_id` 唯一指向一个员工 Agent。绑定会复用/创建虚拟用户；主机连接、断开或绑定变化时广播 `ai:update`、`directory:update`，客户端据此刷新目录与在线状态。`skills` 和 persona 都进入 system prompt，但只是文字规范，不赋予新的 DSH 工具。
- **路由**：`_chooseHost` 首先查员工绑定；绑定主机离线时任务不派发、不回退到服务器或其他设备，并给出系统提示。主机忙时排队。员工任务的 workspace 与 DSH_HOME 使用主机所属用户（`jobUserId = hostRow.user_id`），模型凭证仍按最近真人指令的 `run.user_id` 解析（公司 Key 优先，其次个人 Key）。普通 AI 助手原有的「启用服务端插件就固定服务器主机」规则仍在，但员工绑定分支在前，员工不会拿到服务器插件上下文。
- **群内触发**：真人发文本/图片并 @ 员工（mentions 或 `@名称`/`@username`），或 @全体Agent，才为每个被选中的启用员工写 ai_runs 并排队；同一会话同一员工已有 queued/running 时跳过。员工回复以普通文本消息发出，其中的 @ 可触发下一位员工。每个真人发言开启的自动协作轮最多 8 条（已自动回复 + 当前排队/运行）；新真人消息重置预算。没有按 token/费用限额。
- **上下文**：群任务为每个 (conversation, agent) 写 `ai_agent_sessions`，但每次新开 DSH 会话；`_groupContext` 将群规则、成员名单和最近共享聊天记录拼入 prompt，并指示员工在转交时 @ 对方。私聊继续沿用 v1.2.0 的 `ai_sessions` 与 resume。
- **注册审核**：注册模式来自 `registration_mode`（默认 closed）；approval 时 `POST /api/auth/register` 只写 `registration_requests`（存 scrypt 哈希），返回 pending，不创建用户或 token；管理员在 `/api/admin/registration-requests` 通过/拒绝，通过时才建 users 行。旧的布尔 allowRegistration 仍由设置接口兼容映射。
- **公网接入**：`FrpService` 把配置写入 `<dataDir>/frp/frpc.toml` 并拉起 frpc（默认 `127.0.0.1:3210` 到 frps 的 TCP 远端端口，或 HTTP 子域/自定义域名）；状态与最近 50 行日志保存在内存中。frp v0.72.1 的 frpc 以对应平台的 gzip 嵌在服务端源码（Windows 为 frpc.exe，Linux/macOS 为 frpc 并按需 chmod），首次需要时解压到 `dataDir/frp/bin/frpc(.exe)`；frps 不在本包内。`GET /api/public/config` 只暴露 `frp: { enabled, running, publicUrl }`，登录页不自动显示，由管理员告知成员。

## WebSocket 与实时状态

- 连接地址 ws://<server>:3210/ws?token=<token>。升级前同样通过 session token 校验；失败返回 HTTP 400 JSON。
- socketsByUser: Map<userId, Set<WebSocket>> 支持同一账号多设备；wsMeta 记录每个连接的 userId、sessionId。
- 首个连接上线时向所有连接广播 presence:update online=true；最后一个连接关闭时写入 last_seen_at 并广播 online=false、lastSeenAt。
- 每个连接打开时收到 hello { onlineUserIds: [...] }。客户端发送 ping，服务端回 pong。
- 主通道广播事件包括：message:new、message:update、conversation:new、conversation:update、conversation:read、conversation:deleted、presence:update、directory:update、user:update、settings:update、friend:update、session:revoked，以及 v1.1.0 的 ai:update（AI 设置/凭据/主机状态）与 ai:run（AI 运行状态），v1.3.0 新增 plugins:update（服务端插件目录或启用状态变化，客户端重新拉取对应列表）。客户端收到事件后局部更新状态，必要时重新拉取。
- 远程桌面使用独立的 /ws/remote?token=<token> WebSocket（与主通道隔离，不计入 presence）；由 remoteService 按连接设备处理 remote:* 授权信令、remote:input JSON 与目标端到控制端的 JPEG 二进制帧，不经过主 /ws 广播。断线、登出、会话撤销会关闭连接并清理 pending/active 会话。
- AI 设备主机使用独立的 /api/ai/hosts/ws，使用登记返回的一次性 host token 鉴权，不计入在线用户 presence；主机连接保存在 aiService.hostConnections 中。协议交易为 server→host:run 与 host→server:host:result；详见 [API.md](API.md)。
- 退出、退出其他设备、密码修改、封禁等会向被撤销的设备发送 session:revoked 并关闭其 WebSocket（封禁 code 4001，登出 code 4002）。WebSocket 不可用或断开时，客户端重连并做增量 / 全量同步。

## 1:1 通话信令

- 通话状态保存在服务端内存 Map（callId -> 参与者、mode、status、createdAt）；服务端不处理媒体，媒体通过 RTCPeerConnection 在两端 P2P 传输（iceServers 为空，无 STUN/TURN）。
- 客户端通过 WebSocket 发送：call:invite（toUserId、mode audio/video）、call:accept、call:decline、call:end、call:offer（sdp）、call:answer（sdp）、call:ice（candidate）。
- 服务端发送：call:ringing、call:invite（含 fromUser 摘要）、call:accepted、call:declined、call:unavailable、call:ended；仅在 accepted 后转发 offer / answer / ice。
- 未接通的邀请 60 秒后由每 15 秒的 sweep 清理并通知双方 timeout；未在内存中的 callId 得到 call:ended reason=not_found；同一账号其他设备在接听后收到 call:ended reason=answered_elsewhere；连接断开时结束该用户的通话。
- 服务端重启会丢失进行中的通话；这是纯内存设计，不持久化 call 记录。

## Web 前端

- 源码：web/src/main.js、App.vue、components/*.vue、store/index.js、utils/http.js、utils/notify.js、utils/format.js、styles.css、ai.css；v1.1.0 新增 AiView.vue（工作台 / 个人 Key / 主机选择）与 AdminAiPanel.vue（AI 管理）；v1.3.0 新增 PluginMarketplaceView.vue（成员插件市场与启用开关）、AdminPluginsPanel.vue（内置安装、上传、卸载 / 重装 / 删除）与 plugins.css；v1.4.0 新增 RemoteDesktopView.vue、RemoteRequestDialog.vue、RemoteControlOverlay.vue、RemoteHostBanner.vue 与 remote.css。Sidebar 增加成员“插件”“远程”，Admin 增加“服务端插件”。v1.5.0 新增 AdminFrpPanel.vue（公网接入），AdminView 增加注册方式与“注册申请”审核页，AdminAiPanel 增加“电脑员工 Agent”绑定/人格技能表单；登录页提示“管理员审核通过后即可登录”，聊天/通讯录显示员工在线状态。
- 用一个 Vue reactive 状态 store（不引入 Vue Router / Pinia）；各组件读取 state 并调用 store 导出的动作。state 中包括会话列表、当前会话与成员、消息、通讯录、好友、管理后台数据、在线表、通知与弹窗 UI 状态。
- HTTP 封装在 utils/http.js：TOKEN_KEY = lanlink.token，token 存在浏览器 localStorage；附 Bearer 头；文件 URL 携带 ?token= 供图片、音频、视频、下载使用；uploadFile 用 XHR 显示上传进度。
- 登录后 boot() 拉取设置 / org / conversations / friends 并 connectWS；token 失效处理为清除本地会话回到登录页。
- 消息渲染：MessageItem 按 type 渲染文本、图片（灯箱）、语音（VoiceBubble）、视频、文件卡片；支持回复引用、@ 高亮、撤回、右键/按钮操作。Composer 负责文本输入、表情面板、图片、文件、语音录制、粘贴截图和拖拽上传。
- AI 前端：store.ai 保存 AIStatus、hosts、runs（按 conversationId 保存最近运行）与本地桌面主机状态；AdminAI 在 state.admin.ai。WS 的 ai:run 驱动聊天页思考状态横幅，ai:update 触发重新拉取；v1.5.0 登录后 store 的 ensureDesktopAiHostEnrollment 自动把当前 Electron 设备登记为 AI 工作主机（复用 serverUrl===location.origin 的已有 host 并调用 bridge.aiHostAdd），使管理员可以将其设为员工。AiView 暴露个人 Key 表单、优先 Key、任务调度主机、助手卡片；Electron 环境下 window.lanlinkDesktop.aiHost* IPC 可登记/启停本机工作主机并编辑 dsh 命令。
- 窗口为窄屏时，Sidebar 和主内容之间使用移动端 pane 切换；手机浏览器直接使用同一 H5。
- Web 构建：scripts/build-web.mjs 用 Bun.build，对每个 .vue 使用 @vue/compiler-sfc 编译 template 与 script，再交由 vue/dist/vue.esm-bundler.js 运行时编译 / 挂载；没有单独 Vite 开发服务器。

## Electron 桌面外壳

- client/main.cjs：BrowserWindow、菜单、IPC、服务器地址保存、探测与导航；contextIsolation: true、nodeIntegration: false、sandbox: true，并只通过 contextBridge 暴露受限 API。
- client/preload.cjs：暴露 window.lanlinkDesktop 的 getConnectState、probeServer、connect、openConnect、openExternal，以及 v1.1.0 的 aiHostsList/aiHostAdd/aiHostRemove/aiHostSetEnabled/aiHostSetRuntime/aiHostResume/onAiHostStatus；v1.4.0 还暴露受限的 window.lanlinkDesktop.remoteDesktop 桥（屏幕来源列表 / 选择、输入授权等），仍不暴露 Node / ipcRenderer 本身。
- Electron 主进程（client/main.cjs）在 userData/ai-hosts.json 保存设备主机 ID/token/服务器/运行时配置（token 不返回渲染进程），启动 shared/ai-host.mjs 的 AiHostManager 连接 /api/ai/hosts/ws 并在后台领取 host:run，调度 shared/dsh-proc.mjs 运行 DSH。主机每次仅运行一个任务，关闭窗口/退出时停止连接。v1.5.0 桌面登录后自动登记本机为 AI 工作主机，等待管理员绑定为员工 Agent。
- 远程桌面：main.cjs 只为受信任的当前 LANLink 服务器来源允许 display-capture / media 等权限，setDisplayMediaRequestHandler 用 desktopCapturer.getSources({ types: ["screen"] }) 返回渲染进程选中的屏幕；远程 IPC 只接受受信任 frame。目标端仅在 active 且 grantedMode=control 的会话里授权输入，由 client/remote-input.ps1 用 Windows SendInput / keybd_event / mouse_event 注入（DPI 物理坐标、Unicode 中文文本）；断开或结束时释放全部输入授权。
- client/package.json 的 build.files 包含 shared/**/*，因此两个打包脚本包含主机运行时。`LANLINK_USER_DATA`/`LANLINK_E2E_*` 仅为 E2E 调试开关；不设置时为正常生产行为。
- client/connect.html：首次连接页面；输入服务器地址（可省略 http://），调用 /api/health 校验 name=LANLink；
- 服务器地址保存在 Electron userData 下的 lanlink-desktop.json，不保存 LANLink 密码。支持单实例锁、记住服务器、Ctrl+Shift+S 切换服务器。
- Chromium 要求 HTTPS 或 localhost 才允许麦克风 / 摄像头 / 通知。对局域网 HTTP 地址，主进程在成功探测后把该 origin 加入 unsafely-treat-insecure-origin-as-secure 并 app.relaunch() / app.exit(0) 一次；重启后按保存的服务器直接打开页面。
- Windows 桌面版分发 Windows x64 便携包（electron-builder 配置在 package.json 的 build 字段，产物为 build-out / release 的 LANLink-Client.exe）；Linux 版由 `scripts/build-linux-portable.py` 从官方 Electron 45.8.2 Linux zip 重打包为 `LANLink-Client-Linux-{x64,arm64}.tar.gz`，内含同一份 `app.asar`、Linux 启动器与目标架构 DSH 运行时，`chrome-sandbox` 为 setuid 4755。两者均使用同一完整 `client/main.cjs`；远程桌面的采集/输入桥只在 Windows 启用。

## 轻量原生壳：Android、HarmonyOS、iOS 与 macOS（v1.6.0 起）

- `mobile/android`：Java MainActivity + AndroidX WebView，minSdk 26 / target 34 / compile 35，AGP 8.9.1、Gradle 8.11.1；构建产物 `app-debug.apk`（调试签名）。连接页、WebView 权限/文件选择/下载和返回键由原生侧桥接。
- `mobile/harmony`：ArkUI + ArkWeb，compatible/targetSdk 26.0.0、bundleName `com.lanlink.harmony`、versionCode 1700000（v1.7.0）；hvigor 6.26.8 构建得到了未签名 HAP，需用户自己的签名配置才能安装。
- `mobile/ios`：SwiftUI + WKWebView 的 Xcode 工程（`LanLink.xcodeproj`，deployment target 15.0、SWIFT_VERSION 5.0、bundle id `com.lanlink.mobile`，Automatic 签名且默认无 Team）；中文本地通知桥在 WKUserContentController 中把 Web Notification 转成原生 postMessage，外部链接交回系统处理。发布物是源码 zip，不是 IPA。
- `mobile/macos`：独立 Electron 精简壳（`main.cjs` / `preload.cjs` / `connect.html`），复用服务端 Web UI；不包含 Windows 客户端特有的 AI 工作主机、屏幕采集、远程输入等桥接。macOS zip 由 `scripts/build-macos-portable.py` 从 Electron 45.8.2 分发压缩包制作并重写 plist/ASAR 完整性；脚本不调用 codesign，产物未签名/未公证。
- 连接流程统一为：本地连接页（macOS 可省略协议，手机要求 http/https）→ 保存服务器 origin 并调用 `GET /api/health` 校验 `name=LANLink` → 成功后加载 Web UI；连接失败可重试或更换服务器。服务端不区分客户端类型，仍是同一套 REST/WS 鉴权。
- 构建：Android 用 `gradle -p mobile/android --no-daemon --console=plain assembleDebug`（需 JDK/SDK，本机验证时另设可写的 `ANDROID_USER_HOME`）；HarmonyOS 用 DevEco/hvigor；macOS 用原生 bash 脚本或 Python 跨平台脚本；iOS 在 Xcode 打开工程并配置 Team。完整环境、签名和命令见 [MOBILE.md](MOBILE.md)。`docs/mobile-ci.yml` 只是未启用的模板。
- 安全边界：Android/HarmonyOS 用系统 WebView、iOS 用 WKWebView，沿用系统的 TLS 校验、明文 HTTP/WS 与 localStorage token；没有新增端到端加密、证书固定或设备管理，只应连接可信服务器。iOS 工程未在本机编译，macOS zip 未在 Mac 上启动，Android/HAP 未在真机运行；不能把这些构建检查当作设备验证。

## Linux 客户端与跨平台服务端（v1.7.0）

- **目标表**：`shared/platform.mjs` 同时定义服务端/客户端产物名、Node/FRP 文件名、DSH 归档路径与 CLI `--target` 解析；默认 win32-x64 保持原构建行为。Windows 的 runtime 仍在 `runtime/dsh-runtime.tar.gz`，非 Windows 目标在 `runtime/v17/<target>/dsh-runtime.tar.gz`。
- **目标 DSH 运行时**：`scripts/build-dsh-runtime.mjs --target=<id> --modules=<目标 node_modules> --node=<目标 Node> --node-version=<版本>` 从该目标依赖树收集闭包并归档目标 Node 可执行文件、node_modules 与 manifest.json；v1.7.0 四个目标为 293 个包、Node 26.13.1。`shared/dsh-bundle.mjs` 解压后校验 manifest 的 platform/arch，非 Windows 节点 chmod 755；`shared/dsh-proc.mjs` 在目标平台执行对应 Node。
- **目标服务端**：`scripts/build-server.mjs --target=<id> --bun-runtime=<目标 Bun>` 生成目标 `embedded-frp.mjs`、用目标 Bun 编译为单文件、chmod 755，并调用 `appendRuntimeArchive` 将目标 DSH 归档以 `LLDSH001` 尾标附在文件尾。映像内 web、SQLite、服务代码一致，健康接口返回 1.7.0；frpc 解压后按目标平台命名并可执行。
- **Linux 客户端**：`scripts/build-linux-portable.py --arch both` 使用 `client/`、`shared/` 和根 package.json 通过 @electron/asar 生成 app.asar，再与官方 Electron Linux zip、`runtime/v17/linux-<arch>` 归档、图标与 `.desktop` 合并为 tar.gz；保留可执行位与 chrome-sandbox 4755。它是完整桌面 Electron 程序（不是手机 WebView 壳），但远程桌面仍只在 Windows 可用。
- **HarmonyOS PC**：`scripts/build-harmony-pc-server.py --arch arm64` 将 `release/LANLink-Server-Linux-arm64`、`start-lanlink.sh` 与说明打成 `LANLink-Server-HarmonyOS-PC-arm64.tar.gz`。启动脚本设数据目录并 `--no-open`；运行前提是 HarmonyOS PC 的 Linux 兼容环境可执行 arm64 ELF。没有原生 HAP 服务端，`mobile/harmony` HAP 仍只作手机/平板客户端。

## 构建与部署

~~~text
web/src  ──(scripts/build-web.mjs)──▶  web/dist  ──(scripts/embed-web.mjs)──▶  server/src/embedded-web.mjs
                                                                                       │
                                                                           scripts/build-server.mjs
                                                                                       ▼
                                                                               release/LANLink-Server.exe

client/ + electronDist ──(scripts/build-client.mjs)──▶ release/LANLink-Client.exe
~~~

- v1.5.0 的 frp：`scripts/embed-frp.mjs --target=<id>` 从 `assets/frp/` 对应平台 gzip 生成 `server/src/embedded-frp.mjs`；`scripts/build-server.mjs` 先运行该脚本再 `bun build --compile`。Windows 的 gzip 是 `frpc.exe.gz`，Linux/macOS 的四个 gzip 是自 frp v0.72.1 源码用 Go 1.27.5 交叉编译得到（`-tags noweb -trimpath -ldflags "-s -w"`、CGO 禁用），哈希记录于 [VERIFICATION.md](VERIFICATION.md)。frpc 压缩包在服务端二进制内，首次使用时解压到数据目录，可用 `LANLINK_FRPC_PATH` 覆盖外部 frpc。
- v1.6.0 起原生端是独立工程：`mobile/` 保存 Android/HarmonyOS/iOS/macOS 四端源码，`scripts/build-macos-portable.py` 生成两个 macOS zip；Android/HarmonyOS 产物、iOS 源码 zip 与校验和由发布步骤汇总到 release/。`docs/mobile-ci.yml` 未启用。v1.7.0 增加 `scripts/build-linux-portable.py` 与 `scripts/build-harmony-pc-server.py`，分别生成 Linux 客户端 tar.gz 与 HarmonyOS PC arm64 服务端包。
- Windows exe 及各平台服务端/客户端均为未签名构建；release/、build-out/、web/dist、embedded-web.mjs、embedded-frp.mjs、runtime/ 是生成物，被 .gitignore 排除，发布时由 GitHub Releases 附件或本地构建提供。
- 服务端单进程：Bun HTTP + WebSocket + SQLite；适合小型团队 / 可信局域网。没有多实例水平扩展、外部消息队列、Redis 或对象存储适配。
- 数据持久化在本地目录；部署者负责备份与文件系统权限。只有 HTTPS/TLS 反向代理是部署者选项，程序本身不管理证书。

## 安全边界与已知限制

- 传输为明文 HTTP/WS；消息没有端到端加密。默认定位是可信内网；v1.5.0 经 FRP 暴露公网时必须另加 HTTPS/VPN、强 frps token、注册审核与防火墙限制，否则不要直接暴露 3210。
- 密码使用 scrypt 加盐存储，登录 token 只保存 SHA-256 摘要；但令牌由前端 localStorage 保存，XSS 风险需由部署和代码审查共同管理。
- 没有登录限流、MFA、单点登录、审计日志或合规报表；安全配置后的公开部署需额外评估。
- 文件接口的成员校验缺口（见上文“文件”）以及没有 HTTPS，是当前版本的实际边界。
- 无离线移动推送、无群通话、无 TURN；1:1 WebRTC 通话没有屏幕共享，v1.4.0 的远程桌面是单独的服务器中转截屏 / 输入通道（约 5 fps、无音频、无端到端加密）；浏览器媒体权限受安全上下文限制。
- AI 凭据虽然加密存储，但管理员可以配置 AI、修改 DSH 命令并读取所有会话；设备主机会通过明文 ws:// 收到本次调用的解密 API Key（设备必须是用户信任的）。DSH：禁止的是配置中的 shell/文件工具，不是操作系统级沙箱；v1.3.0 的管理员安装插件是可选用工具（如只读团队时钟）或提示词技能，当前仍没有终端或文件系统工具。服务端插件没有代码签名或 OS 沙箱，安装即赋予管理员信任的执行能力；只允许可信管理员上传，.tgz 限额仅防误操作与资源滥用，不是安全隔离。未做逐用户配额/计费/审计。
- 远程桌面：登录用户可以列出全部已注册设备并向在线且开启偏好的可共享设备发请求；v1.8.0 起任何客户端都能发起查看，移动端只读，仅 Windows 目标接受控制；没有好友或同群限制，安全依赖目标逐次同意。截屏（整块屏幕）与鼠标键盘输入经明文 WS 由服务器转发，管理员或抓包者可看到或篡改；默认允许请求不等于自动同意。capable 由客户端自报；无隐私遮罩、剪贴板/文件/音频/录像/无人值守，未支持 UAC 安全桌面或锁屏。详见 [REMOTE.md](REMOTE.md)。
- v1.5.0 新增边界：注册审核没有邮件/短信验证、邀请码或自动过期；员工 Agent 的 persona/skills 只是提示词，员工能执行的能力仍受 DSH 基础 patch 约束；群聊 @ 会把群成员名单与最近聊天记录送入模型；每个真人消息的自动接力上限为 8 条，但没有 token/费用限额。FRP 面板不会购买或配置公网 frps、云安全组、DNS 或证书；frpc.toml 含明文 frp token，需保护数据目录；公网模式没有自带 IP 白名单、登录限流或 WAF。
- v1.6.0 新增边界：Android APK 为调试签名、HarmonyOS HAP 未签名、macOS zip 未签名/未公证、iOS 只有源码工程；手机 WebView 壳共享浏览器同源模型与 token，macOS 精简壳不含 Windows 桌面端的 AI 主机/远程桌面桥。它们没有离线推送或原生独立聊天界面，未做真机/Mac 运行验证。
- v1.7.0 新增边界：Linux 客户端与 Linux/macOS 服务端为交叉构建，尚未在对应系统实际启动；HarmonyOS PC 包依赖 Linux 兼容环境，不是原生 HAP，也未在硬件验证。Linux 客户端可走 AI 主机入口但未实机验证；v1.8.0 起 Linux Electron 可共享屏幕供只读查看，远程输入仍仅 Windows。Linux/macOS 新产物均未签名；客户端 tar.gz 需保留 chrome-sandbox setuid 位。
- 真实 Chromium 窗口、双机 WebRTC 或真实外部 LLM 的实网测试未在当前验证环境执行；远程桌面的自动化只覆盖协议与 JPEG 头，不是实际屏幕采集、输入注入或双机验证。参见 [VERIFICATION.md](VERIFICATION.md)。

## Moli 智能浏览器主机功能（v1.10.0；v1.11.0 服务端更新）

- **固定内置来源**：`shared/moli-feature.mjs` 定义 Moli 1.1.38 支持目标（win32-x64、linux-x64/arm64、darwin-x64/arm64）、gzip/二进制 SHA-256、提示词、工具源码和 `materializeMoliFeature()`。工具源码提供 `moli_search` / `moli_fetch`，只允许 http/https，始终带 `--block-private-networks`，限制超时、输出字节数和字符数，清理子进程环境（不含模型 Key）。
- **服务端路径**：`scripts/embed-moli.mjs` 从 `assets/moli/moli-<target>.gz` 生成 gitignored 的 `server/src/embedded-moli.mjs` 并随 Bun 编译。`PluginService.ensureMoliRuntime()` 按当前版本物化：默认 1.1.38 优先校验内嵌 gzip（开发时可读本地资产），写到 `dataDir/plugins/runtime/moli/1.1.38/<target>/`；升级版本来自更新器的 `moli-packages/<version>/<target>/moli-<target>.gz`，校验后写到 `runtime/moli/<version>/<target>/`。`AiService._startRun` 仅对服务器内置主机 await 它，并将 `moliBinaryPath` 与 `moliRuntimeVersion` 赋给本地 job；`shared/dsh-proc.mjs` 加入 patch、模块目录和 `LANLINK_MOLI_BIN`。
- **员工电脑路径**：`_buildJob` 的 `hostFeatures:["moli"]` 经主机 WebSocket 的 `host:run` 到达 `shared/ai-host.mjs`；`AiHostManager({moliGzipPath})` 指向客户端 `resources/moli/moli-runtime.gz`（Windows electron-builder 的 extraResources，Linux/macOS 便携打包脚本写入同路径）。默认版本直接校验并在本地 `userData/ai-host/features/1.1.38/<target>/` 物化。v1.11.0 服务器升级后，job 带 `moliRuntimeVersion` 与非默认版本的 `moliRuntime` 校验清单（binary、binarySha256、gzipSha256、gzipSize）；主机在 `host:hello` 声明 `moli-runtime-download` 能力后，以登记 token 请求 `/api/ai/hosts/moli-runtime?version=&target=`，核对 content-length/大小与 SHA-256 后保存到 `features/packages/<version>/<target>/` 并按同一清单物化。旧主机无此能力或清单缺失时失败，不回退旧版本。它仍不接受服务器传来的可执行文件路径；主机自己生成插件源码与 patch 路径。
- **构建与复现**：`scripts/fetch-moli.mjs` 从 lexmount/moli 官方 v1.1.38 固定 URL、大小和 SHA-256 获取官方包，校验解压后二进制，再以确定的 `zlib.gzipSync(level=9)` 生成每个 `assets/moli/moli-<target>.gz`（不提交这些大文件）；许可证在 `assets/moli/licenses/`。构建服务端与客户端前须保证相应 gzip 存在。`docs/MOLI.md` 记录完整流程、限制与验证。
- **服务端在线更新（v1.11.0）**：`server/src/moli-updater.mjs` 的 `MoliUpdater` 只读取 GitHub 官方 `lexmount/moli` 最新稳定 Release，核对五个固定归档名、大小和 `sha256:` 摘要后按固定官方 URL 下载，逐个校验归档、解压二进制与 gzip，全部成功才写 `<runtimeDir>/moli-packages/<version>/manifest.json` 并原子切换 `moli-update-state.json` 的 `current/previous`。失败或旧 gzip 被篡改时不切换；`PluginService` 同步插件版本与 `package.json`，并清掉运行时缓存。管理员路由为 `GET /api/admin/plugins/moli/update`、`POST .../check|upgrade|rollback`；主机下载路由是 `GET /api/ai/hosts/moli-runtime?version=&target=`（登记主机 Bearer token，校验缓存 gzip 后返回）。更新器信任 GitHub 官方发布与 HTTPS/摘要，没有独立代码签名，也不是后台自动更新。

## 在线更新（v1.9.0）

- **签名信任根**：`shared/update-common.mjs` 解析并校验 `lanlink-update-v1` 清单信封；`shared/update-protocol.mjs` 用 Ed25519 验签。`server/src/release-signing.mjs` 仅用于发布构建，用本地 `LANLINK_UPDATE_SIGNING_KEY` 签名并生成 `embedded-update-keys.mjs`。公钥固定在服务端二进制和客户端 `app.asar`，清单不能替换信任根。
- **更新服务**：`server/src/updater.mjs` 的 `UpdateService` 统一供服务端与 Electron 客户端使用。它每 30 分钟及启动/登录后检查（服务端仅管理员触发检查）；`check()` 验签并写入 `updates/verified-manifest.json`；`install()` 以 HTTPS 流式下载到 `updates/packages/`，进度事件通过 `onUpdate` 发给 UI 或 WS，限制 512 MiB 并核对大小/SHA-256；校验通过才写 `job-<uuid>.json` 与 `recovery.json`。下载可取消，且只允许同时一个任务。
- **helper**：`updater/` 是独立 Go 更新器，随各目标编译并压缩嵌入服务端（及 Windows 客户端）可执行文件，`server/src/update-helper-materialize.mjs` 首次需要时解压到原程序同目录。helper 校验 job、等待父进程退出、备份原文件、原子替换、重读摘要并启动新程序；新程序写 `LANLINK_UPDATE_READY_FILE` 就绪 JSON 后 helper 判定成功，失败则从 `.previous` 回滚并重启旧版。状态写入 `updates/status-<jobId>.json`。Linux 单文件服务端有交叉编译 helper 但未实机验证，macOS 不内嵌 helper；Linux 客户端是 Electron 归档、手机/网页不可原地替换，只提示手动下载。
- **API / UI / 桌面桥**：`server/src/app.mjs` 暴露 `/api/updates/status`、`/api/updates/client` 与管理员 `/api/admin/updates*` 路由，广播 `update:notice`；`web/src/components/UpdateCenterView.vue` 和 store 显示提示、发布说明、进度与手动下载边界；`client/main.cjs` 的 IPC `lanlink:update-*` 与 preload `window.lanlinkDesktop.update` 提供桌面状态/检查/安装/取消。`client/main.cjs` 在启动就绪后写 helper 要求的就绪文件。
- **新边界**：更新信任依赖发布私钥；私钥或发布账号泄露可导致已安装版本接受恶意更新。helper 只替换签名清单选中的当前平台单文件，不迁移数据库、插件、DSH 升级目录或数据；不接管外部进程管理器的重启，系统盘不可写时无法一键安装。未在真实 GitHub 线上跨版本或 Linux/macOS 实机验证，详见 [UPDATE.md](UPDATE.md)。

## v1.8.0：DSH 升级、职位等级与员工工作事件

- **DSH 升级服务**：`server/src/dsh-upgrade.mjs` 读取 `ai_dsh_command` / `ai_dsh_entry` / `ai_dsh_version` 与 npm registry latest。`check()` 写入 `ai_dsh_update_checked_at/latest`；`startUpgrade()` 在 `dataDir/dsh-upgrades/v<version>` 里用 `npm install --omit=dev --ignore-scripts --no-audit --no-fund` 安装、核对 `package.json` 版本和 `lib/bin.js`、通过 `ensureBundledDshRuntime` 取得 Node 可执行文件后切换设置，写 `state.json` 记录上一个命令/入口用于回滚。任务状态只在内存，服务重启后不保留日志。内置 runtime 仍是 0.3.0-rc.4，管理员可在「管理后台 → DSH 升级」检查并可选版本升级；AI 运行仍受原有安全 patch 约束。
- **职位与组织权限**：`server/src/org-service.mjs` 使用 `org_positions(id,name,rank,can_manage)` 与 `users.position_id`（迁移加列）。`rank` 越高越资深，`can_manage` 决定是否向下管理；全局管理员或「管理权限 + 严格高于」的上级才能编辑、查看工作或派发员工。管理员 API 维护职位/分配，`/api/org/*` 给上级使用。普通成员仍不可通过加人接口把 AI 用户拉群，只有管理员能把员工 Agent 放进群。
- **工作事件流**：`shared/dsh-proc.mjs` 在 DSH `session.event` 通知中提取 `assistant/message` 的 reasoning/text、`tool/call`、`tool/result`、`turn/end`，回调 `onWork(item)`；服务器直接运行与设备主机（`shared/ai-host.mjs` 发 `host:progress`）都进入 `AiService._recordWork()`，写入 `ai_work_events(run_id,conversation_id,agent_id,seq,kind,content,created_at)` 并向会话广播 `ai:work`，同时推送给管理员和能管理该员工的上级（用于跨会话查看下属工作）。`GET /api/conversations/:id/work` 与 `GET /api/org/agents/:id/work` 提供快照；`POST /api/org/agents/:id/dispatch` 可随时创建/复用与员工的私聊并发任务。有职位的员工之间 @ 接力受职级方向约束，无职位的旧 AI 助手保持 v1.5 行为；上级的新任务 prompt 会附带其下属最近 24 条工作摘要。
- **全端远程桌面（v1.8.0 修正）**：`remote:hello.capable` 现在表示自己能否共享屏幕（Windows/Linux Electron 均可）；不再要求请求方 capable，浏览器/手机可请求查看。服务端把 `android|ios|iphone|ipad|harmony|mobile` 平台识别为 mobile：拒绝其 control 请求与 `remote:input`，接受时只能降级为 assist。仅 `platform=win32` 的目标可接受 control，Linux 主机只能共享屏幕作 assist 查看。`RemoteControlOverlay.vue` 的控制输入现在通过 store `sendRemoteInput()` 发 `remote:input` 到服务端中转，不再错误地让控制端在本地注入；主机侧 `applyRemoteInput` 才调用 Windows PowerShell 输入辅助。员工绑定主机时 `remoteService.grantControlForUser()` 将其已登记设备的 allow_assist/allow_control 置 1，仍须逐次同意。
- **v1.8.0 新边界**：DSH 升级使用管理员选定的 npm 包（安装脚本禁用，但依赖代码会加载），需要管理员信任来源并保证目标平台可访问 npm。升级会安装到数据目录，旧版本目录保留；升级失败不改当前入口。工作事件与远程截屏/输入仍通过明文 HTTP/WS，管理员/上级可见员工工作流。并非零信任隔离。
