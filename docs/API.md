# HTTP 与 WebSocket API

本文件描述邻语 LANLink v1.12.1 的 HTTP JSON API、文件传输接口和 WebSocket 事件。功能背景见 [FEATURES.md](FEATURES.md)，内部实现与权限模型见 [ARCHITECTURE.md](ARCHITECTURE.md)；AI 助手的使用和高层流程见 [AI.md](AI.md)，远程桌面的操作与授权流程见 [REMOTE.md](REMOTE.md)，注册审核、电脑员工 Agent、群协作与公网接入见 [AGENTS.md](AGENTS.md)，Linux 客户端与跨平台服务端见 [LINUX.md](LINUX.md)，macOS/Android/HarmonyOS/iOS 原生客户端见 [MOBILE.md](MOBILE.md)。v1.8.0 新增服务端 DSH 升级、职位等级、员工工作记录与派发、全端远程桌面；v1.9.0 新增签名清单在线更新与管理员安装接口；**v1.12.0 新增公司统一模型、第三方供应商/自定义模型、总人格/身份回复/关键词规则与成员屏蔽接口**。沿用同一套 REST/WS，没有新增 API 版本前缀或平台专用协议；在线更新流程见 [UPDATE.md](UPDATE.md)。

## 约定

- 默认服务地址：`http://<服务器>:3210`。REST 前缀为 `/api`；Web UI 与 API 同源，无 CORS 配置、无需单独配置前端地址。
- JSON 请求使用 `Content-Type: application/json`。普通 JSON body 最大 2 MB；上传接口另算（默认 50 MB，可配 1–200 MB）。
- 除“公开接口”外，REST 请求需要 `Authorization: Bearer <token>`。登录/注册返回的 `token` 即此处令牌。`?token=<token>` 仅限于文件内容 `GET /api/files/:id/content` 和 WebSocket `/ws`、`/ws/remote`。
- 所有时间字段均为 **Unix 毫秒时间戳**（数字）；没有时间时可能为 `null` 或 `0`（如 `mutedUntil`、`lastSeenAt`）。
- 普通 ID（用户、会话、消息、部门、申请）为数字；文件 ID 是 UUID 字符串。
- 成功响应直接是 JSON 对象，不包裹 `data`。错误响应统一为：

~~~json
{ "error": { "code": "BAD_CREDENTIALS", "message": "用户名或密码错误" } }
~~~

常见 HTTP 状态：400 参数/业务校验，401 未登录或密码错误，403 无权限/被禁言/账号封禁，404 不存在，409 冲突，413 文件过大，416 Range 无效，500 内部错误。错误 `code` 可能变化，客户端判断现实错误时优先看 `message`；稳定 code 见各接口备注。

### 快速示例（PowerShell）

~~~powershell
$base = "http://127.0.0.1:3210"
Invoke-RestMethod "$base/api/health" | ConvertTo-Json
$login = Invoke-RestMethod -Method Post -Uri "$base/api/auth/login" -ContentType "application/json" -Body (@{
  username = "admin"; password = "admin123"; deviceName = "PowerShell"
} | ConvertTo-Json)
$h = @{ Authorization = "Bearer $($login.token)" }
$me = Invoke-RestMethod "$base/api/me" -Headers $h
Invoke-RestMethod -Method Post -Uri "$base/api/auth/logout" -Headers $h
~~~

首次初始化管理员默认 `admin / admin123`，登录返回 `mustChangePassword: true`；业务客户端应在修改密码前限制其他操作。

## 对象结构

下列 DTO 的字段在所有接口中一致（除非注明）。

~~~text
User = { id, username, nickname, signature, avatar, role, departmentId, departmentName,
         title, banned, online, isAgent, createdAt, lastSeenAt,
         employeeHostId?, isEmployeeAgent? }   // 员工 Agent 才有后两项，online 表示绑定电脑在线
AdminUser = User + { banReason }                        // 仅管理员目录/管理接口
Self = User + { notifySound, notifyDesktop, mustChangePassword }

Department = { id, name, parentId, sortOrder, createdAt }
File = { id, name, mime, size, duration, uploaderId, createdAt }

Member = { id, role, joinedAt, mutedUntil, lastReadId, pinned, muted,
           username, nickname, avatar, signature, title, departmentId, departmentName,
           globalRole, banned, online, isAgent, lastSeenAt,
           employeeHostId?, isEmployeeAgent? }    // role = owner|admin|member
Conversation = { id, type, name, ownerId, announcement, mutedAll, createdAt, updatedAt,
                 myRole, pinned, muted, lastReadId, unread, lastMessage, peer,
                 memberCount, onlineCount, lastActivityAt }  // type = direct|group

Message = { id, conversationId, senderId, sender, type, content, fileId, file,
            replyToId, replyTo, mentions, filtered, createdAt, revokedAt, revokedBy, readCount }
Message.sender = { id, nickname, username, avatar, role, isAgent } | null    // 系统消息为 null
Message.replyTo = { id, type, content, revokedAt, senderName } | null
Message.type = text | image | voice | video | file | system
Message.mentions = [userId, ...]              // 最多 50，不含发送者
~~~

- `Conversation.peer` 只在私聊有值（另一名参与者的成员摘要）；群聊为 `null`，群名在 `name`。
- `Conversation.unread` 是当前用户未读数；`lastReadId` 是当前用户已读位置。`pinned`/`muted` 为当前用户偏好。`unreadCount` 不是全局字段。
- `readCount` 是已读该消息的其他成员数（按成员 `lastReadId >= message.id` 计算，不含发送者）。系统消息通常为 0。
- `revokedAt` 非空表示已撤回；内容、附件、@ 列表被清空，`fileId`/`file` 为 `null`。
- `filtered` 表示发送时命中敏感词并被星号替换。
- `avatar` 是空字符串或 `data:image/(png|jpeg|webp|gif);base64,...`（长度受限，约 400 KB 原图）。
- `isAgent=true` 的用户是 AI 虚拟用户（v1.1.0）：不会出现在通讯录、好友列表或普通登录中，只能作为私聊 `peer`/消息发送者出现。其 `username` 以 `ai_` 开头，`role` 为 `member`。v1.5.0 起，绑定到 `ai_hosts.employee_agent_id` 的员工 Agent 是例外：会出现在目录/群成员中，带 `isEmployeeAgent: true`、`employeeHostId`，`online` 取绑定电脑在线状态；未绑定的普通 AI 助手仍被目录与好友过滤。

## 公开接口

| 方法与路径 | 请求 | 响应 |
| --- | --- | --- |
| GET /api/health | — | `{ ok, name: "LANLink", version, time }`；探测服务器时校验 `name` |
| GET /api/public/config | — | `{ siteName, mode, registrationMode, allowRegistration, allowUserCreateGroup, friendOnlyGroupMembers, maxUploadMb, version, ai: { enabled, allowPersonalKeys, model }, frp: { enabled, running, publicUrl } }`（不含 `sensitiveWords` 或密钥；`allowRegistration` 仅在 open 模式为 true） |
| POST /api/auth/login | `{ username, password, deviceName? }` | `{ token, user: Self }`；错误 401 `BAD_CREDENTIALS`、403 `BANNED` |
| POST /api/auth/register | `{ username, password, nickname?, note?, reason?, deviceName? }` | 模式由 `registrationMode` 决定：`closed` 返回 403 `REGISTRATION_CLOSED`；`open` 立即创建并返回 `{ token, user: Self }`；`approval` 只写待审申请，返回 `{ pending: true, message, request: RegistrationRequest }`，不建账号、不发 token。重名 409 `USERNAME_TAKEN`；已有同名的待审申请 409 `REGISTRATION_PENDING` |

- `username`：2–24 个 Unicode 字母/数字/下划线（`^[\p{L}\p{N}_]{2,24}$`，不区分大小写）。
- `password`：6–128 个字符；`nickname`：1–30 个字符，省略时取 username。
- `deviceName` 是自由文本（通常为设备/浏览器名），用于多设备会话标识；没有单独的会话列表 API。

## 我的账号

| 方法与路径 | 请求 | 响应 / 说明 |
| --- | --- | --- |
| GET /api/me | — | `{ user: Self }` |
| PUT /api/me | `{ nickname?, signature?, avatar? }` | `{ user: Self }`；昵称 1–30；签名 ≤120；头像 data URL 否则 400 `BAD_AVATAR`；广播 `user:update` |
| PUT /api/me/preferences | `{ notifySound?, notifyDesktop? }` | `{ user: Self }`；布尔值，仅更新传入项 |
| PUT /api/me/password | `{ oldPassword, newPassword }` | `{ ok: true }`；旧密码错误 400 `BAD_PASSWORD`；修改后 `mustChangePassword=0`，其他设备会话被撤销，当前会话保留 |

| 会话管理 | 说明 |
| --- | --- |
| POST /api/auth/logout | 撤销当前会话并关闭其 WebSocket，返回 `{ ok: true }` |
| POST /api/auth/logout-others | 撤销当前账号其他设备的会话；返回 `{ ok: true }` |
| POST /api/auth/logout-all | 撤销所有设备会话，包含当前会话；返回 `{ ok: true }` |

## 组织与通讯录

| 方法与路径 | 请求 | 响应 |
| --- | --- | --- |
| GET /api/org | — | `{ departments: Department[], users: User[] }` |
| GET /api/users | — | `{ users: User[] }` |
| GET /api/admin/groups（管理员） | — | `{ groups: (Conversation + { members: Member[], ownerName })[] }`；管理员查看全部群聊 |
| GET /api/admin/ai | — | `{ settings: AISettings, agents: AIAgent[], companyKey: KeyStatus, providers: AIProvider[], upstreamLogs: AIUpstreamLog[], companyModel: CompanyModelSummary }`；管理员 AI 完整配置（含 agent 的 `persona`）；v1.12.0 起包含供应商/模型、脱敏后的最近 100 条上游错误日志与统一模型状态 |

通讯录默认不返回被封禁账号；管理员请求 `/api/org` / `/api/users` 时能看到封禁账号的 `banReason`。用户列表会带 `departmentName`、`online`。AI 虚拟用户由 AI 工作台/状态接口提供，不进入通讯录或好友候选。

## 管理后台（均需全局管理员）

除 `GET /api/admin/groups` 外，请求和响应均见下表。

| 方法与路径 | 请求 body | 响应 |
| --- | --- | --- |
| GET /api/admin/settings | — | `{ siteName, mode, registrationMode, allowRegistration, allowUserCreateGroup, friendOnlyGroupMembers, maxUploadMb, sensitiveWords }` |
| PUT /api/admin/settings | 上述设置字段任意子集；`registrationMode` 为 `closed/approval/open`；兼容旧布尔 `allowRegistration`（true→open，false→closed，仅在没有 registrationMode 时生效）；`mode` 为 `enterprise/community`，`maxUploadMb` 1–200，`sensitiveWords` 为 ≤5000 字符字符串（按换行、逗号、顿号、分号分隔） | 更新后的管理设置；非法 registrationMode 400 `BAD_SETTING`；广播 `settings:update`（只含公开字段） |
| POST /api/admin/users | `{ username, password, nickname?, role?, departmentId?, title? }`；`role` 为 `admin/member`，新账号 `mustChangePassword=1` | `{ user: AdminUser }`；409 `USERNAME_TAKEN`；部门不存在 400 `BAD_DEPARTMENT` |
| PUT /api/admin/users/:id | `{ role?, departmentId?, nickname?, title? }`；`departmentId` 传 `null` 或 `""` 可清空；`role` 为 admin/member | `{ user: AdminUser }`；不能降级最后一名管理员 400 `LAST_ADMIN` |
| POST /api/admin/users/:id/ban | `{ banned: true|false, reason? }`；`reason` ≤200 | `{ user: AdminUser }`；封禁会删除目标所有会话并断开 WebSocket；不能封禁自己 `SELF_ACTION`；不能封禁最后一名管理员 `LAST_ADMIN` |
| POST /api/admin/users/:id/reset-password | `{ newPassword }` | `{ ok: true }`；设置新密码、强制改密、撤销该用户所有会话 |
| POST /api/admin/departments | `{ name, parentId? }`；`name` 1–30 | `{ department: Department }` |
| PUT /api/admin/departments/:id | `{ name?, parentId? }`；`parentId: null` 清空上级 | `{ department: Department }`；不得成为自己的上级或形成循环（`BAD_DEPARTMENT`） |
| DELETE /api/admin/departments/:id | — | `{ ok: true }`；用户的 `departmentId` 置空、子部门 `parentId` 置空 |

成功修改用户/部门后会广播 `directory:update` 和/或 `user:update`。

### 管理后台 AI 配置（v1.1.0；v1.12.0 扩展）

| 方法与路径 | 请求 body | 响应 |
| --- | --- | --- |
| PUT /api/admin/ai/settings | `{ enabled?, allowPersonalKeys?, model?, provider?, baseUrl?, reasoningEffort?, dshCommand?, dshEntry?, dshProfile?, globalPersona?, identityReply?, keywordRules?, companyBlockedUsers? }` 任意子集 | `{ settings: AISettings }`；广播 `ai:update`；`model`/`provider` 格式受限，`baseUrl` 为 http/https 或空，`reasoningEffort` 为 off/low/high/max，`dshCommand` 可为空（空表示使用安装包内置 DSH）；v1.12.0 的 `globalPersona` ≤8000、`identityReply` ≤4000、`keywordRules` 最多 200 条（每项 `{ keyword, reply, enabled }`，`keyword` ≤200、`reply` ≤4000，空项被忽略）、`companyBlockedUsers` 为真人用户 id 数组（最多 5000，去重） |
| PUT /api/admin/ai/company-key | `{ apiKey }` | `{ companyKey: { set, hint, updatedAt } }`；公司 Key 加密保存、只返回尾号 hint；广播 `ai:update` |
| DELETE /api/admin/ai/company-key | — | `{ companyKey }` 清空公司 Key |
| POST /api/admin/ai/agents | `{ name, persona, description?, greeting?, enabled? }` | `{ agent: AIAgent }`（含 persona）；创建隐藏的 AI 虚拟用户及其私聊账号 |
| PUT /api/admin/ai/agents/:id | 上述字段及 `skills?` 任意子集 | `{ agent: AIAgent }`；切换 `enabled` 可停用/启用助手；`skills` ≤12000 字符，仅文字规范 |
| DELETE /api/admin/ai/agents/:id | — | `{ ok: true, agent }`；软停用（`enabled=false`），不删除历史会话 |

~~~text
AISettings = { enabled, allowPersonalKeys, model, provider, baseUrl, reasoningEffort, dshCommand, dshEntry, dshProfile,
               globalPersona, identityReply, keywordRules: [{ keyword, reply, enabled }], companyBlockedUsers: [userId] }
AIAgent = { id, userId, name, username, avatar, description, greeting, skills,
            enabled, createdAt, updatedAt, employeeHostId, employeeOnline }
AIAgent(admin) = AIAgent + { persona }
AIHost = { id, name, platform, version, online, createdAt, lastSeenAt,
           employeeAgentId, employeeName }
AdminAIHost = AIHost + { userId, ownerUsername, ownerName }
RegistrationRequest = { id, username, nickname, note, status, createdAt,
                        reviewedBy, reviewedAt, reviewNote } // status = pending|approved|rejected
FrpAdminStatus = { config, publicUrl, status: { state, running, pid, startedAt, error, logs },
                   binary: { available, source, version, error } }
KeyStatus = { set, hint, updatedAt }        // hint 形如 "••••1234"，绝不返回完整 Key
AIProvider = { id, providerId, displayName, protocol, protocolLabel, baseUrl, keyHint, hasKey,
               enabled, models: AIModel[], createdAt, updatedAt }
AIModel = { id, providerId, modelId, displayName, enabled, sortOrder }
AIUpstreamLog = { id, runId, providerKey, modelId, protocol, status, message, createdAt }
CompanyModelSummary = { active, name: "公司统一模型", modelCount, providerCount }
~~~

#### 第三方供应商与模型（v1.12.0，管理员）

| 方法与路径 | 请求 body | 响应 / 说明 |
| --- | --- | --- |
| POST /api/admin/ai/providers/discover | `{ protocol, baseUrl, apiKey }`；或 `{ id }`（已保存供应商，使用存储密钥重新发现）/ `{ providerId, protocol?, baseUrl?, apiKey? }` | `{ models: [{ id, displayName }], protocol, baseUrl, protocolLabel }`；`protocol` 为 `openai/anthropic/gemini`；验证失败 400 `UPSTREAM_VERIFY_FAILED`（错误已脱敏） |
| POST /api/admin/ai/providers | `{ providerId, displayName, protocol, baseUrl, apiKey, models?, enabled? }` | `{ provider: AIProvider }`；`providerId` 正则 `/^[a-z][a-z0-9._-]{1,63}$/`，重复 409 `PROVIDER_EXISTS`；密钥 8–512 个非空白字符；服务端先发现模型验证；`models` 为 `[{ modelId, displayName? }]`，未传则采用全部发现模型；密钥加密保存，仅返回 `hasKey/keyHint`；广播 `ai:update` |
| PUT /api/admin/ai/providers/:id | `{ displayName?, protocol?, baseUrl?, apiKey?, clearKey?, enabled? }` | `{ provider: AIProvider }`；`clearKey:true` 清空密钥；更换密钥/协议/地址时先用新值（或已存密钥）重新验证；`apiKey` 为空字符串视为不修改；广播 `ai:update` |
| DELETE /api/admin/ai/providers/:id | — | `{ ok: true }`；同时删除该供应商的模型；广播 `ai:update` |
| POST /api/admin/ai/providers/:id/models | `{ models? }`；未传则采用所有尚未添加的发现模型 | `{ provider: AIProvider }`；用存储密钥重新发现；没有新模型 400 `NO_NEW_MODELS` |
| POST /api/admin/ai/models/reorder | `{ ids: [modelRowId] }` | `{ providers: AIProvider[] }`；列出的模型按顺序排前，未列出的排后，`sortOrder` 从 1 递增 |
| PUT /api/admin/ai/models/:id | `{ enabled?, displayName? }` | `{ model: AIModel }`；广播 `ai:update` |
| DELETE /api/admin/ai/models/:id | — | `{ ok: true }`；广播 `ai:update` |

存在任一启用模型且其供应商启用时 `CompanyModelSummary.active=true`，进入公司统一模式；`modelCount`/`providerCount` 只统计启用项。`AIUpstreamLog.message` 与 `providerKey`/`modelId` 仅供管理员排查，密钥会脱敏；普通用户接口不返回这些字段。

`persona` 是管理员编写的系统人格（≤8000 字符），`skills` 是岗位技能/工作规范文字（≤12000，v1.5.0，仅进 system prompt，不增加工具），`description` 与 `greeting` 各 ≤1000，`name` 1–40。`employeeHostId`/`employeeOnline` 为 v1.5.0 员工绑定信息（未绑定为 null/false）。`AISettings` 的默认值为：开启、允许个人 Key、模型 `deepseek-flash`（DSH 目录中支持文本+图片的模型；`deepseek-v4-pro` 等纯文本模型忽略图片）、provider `deepseek-official`、空 `baseUrl`、`reasoningEffort: "high"`、`dshCommand: ""`（使用随 exe 内置的 DSH 运行时；填写非空命令可覆盖为外部运行时）、空 `dshEntry`、`dshProfile: "sdk-minimal"`。API Key 要求 8–512 个非空白字符。

### 注册审核（v1.5.0，管理员）

| 方法与路径 | 请求 | 响应 / 说明 |
| --- | --- | --- |
| GET /api/admin/registration-requests?status=pending\|approved\|rejected\|all | — | `{ requests: RegistrationRequest[], pendingCount }`；默认 pending，按 id 倒序最多 200 条 |
| POST /api/admin/registration-requests/:id/approve | `{ reviewNote? }`（≤300 字符） | `{ ok: true, user: AdminUser, request }`；创建普通成员账号（复用申请中的 scrypt 哈希）；404 `NOT_FOUND`；已处理 409 `ALREADY_REVIEWED`；用户名已被占用 409 `USERNAME_TAKEN`；广播 `directory:update` |
| POST /api/admin/registration-requests/:id/reject | `{ reviewNote? }`（≤300 字符） | `{ ok: true, request }`；只标记 rejected，不创建账号；404 `NOT_FOUND`；已处理 409 `ALREADY_REVIEWED` |

申请说明 `note` ≤300 字符，可由 `note` 或 `reason` 传入；列表与响应都不返回 password_hash。待审申请没有自动过期时间。

### 电脑员工 Agent 与公网接入（v1.5.0，管理员）

| 方法与路径 | 请求 | 响应 / 说明 |
| --- | --- | --- |
| GET /api/admin/ai/hosts | — | `{ hosts: AdminAIHost[] }`；所有用户的 AI 工作主机，含所有者、员工绑定与在线状态 |
| POST /api/admin/ai/hosts/:id/employee | `{ name, persona, skills?, description?, greeting?, enabled? }` | `{ host: AdminAIHost, agent: AIAgent(admin) }`；把该主机绑定（或更新）为员工 Agent；name 1–40、persona 必填 ≤8000、skills ≤12000；不存在 404；广播 `ai:update`、`directory:update` |
| DELETE /api/admin/ai/hosts/:id/employee | — | `{ ok: true, host }`；解除绑定并停用对应 Agent，保留历史消息 |
| GET /api/admin/frp | — | `FrpAdminStatus`；config 含 enabled/serverAddr/serverPort/proxyName/proxyType/localHost/localPort/remotePort/subdomain/customDomains/publicUrl/hasToken/updatedAt，绝不返回 authToken；status.logs 为最近 50 行 |
| PUT /api/admin/frp | `{ enabled?, serverAddr?, serverPort?, authToken?, clearToken?, proxyName?, proxyType?: "tcp"|"http", remotePort?, subdomain?, customDomains?, publicUrl?, localHost?, localPort? }` | `FrpAdminStatus`；配置不合法 400 `BAD_FRP_CONFIG`（如 serverAddr 缺失、TCP 无 remotePort、HTTP 无子域/域名）；`clearToken: true` 清空令牌 |
| POST /api/admin/frp/start | — | 保存 enabled 并拉起 frpc，返回 `FrpAdminStatus`；配置不全或本地端口未监听 400 `BAD_FRP_CONFIG` |
| POST /api/admin/frp/stop | — | 停止 frpc 并置 enabled=false，返回 `FrpAdminStatus` |
| POST /api/admin/frp/restart | — | 重启 frpc，返回 `FrpAdminStatus` |

FRP 只启动 frpc 客户端，不提供 frps；`publicUrl` 是显示/客户端连接地址。`binary` 给出 frpc 可用性/来源/版本；`LANLINK_FRPC_PATH` 可覆盖路径，否则首次使用时解压内置 frpc。

## AI 助手（普通登录用户，v1.1.0）

| 方法与路径 | 请求 / 说明 | 响应 |
| --- | --- | --- |
| GET /api/ai/status | — | `AIStatus`（下方说明） |
| PUT /api/ai/me/key | `{ apiKey }`；管理员关闭 `allowPersonalKeys` 时 403 `PERSONAL_KEY_DISABLED` | `{ personalKey: KeyStatus }` |
| DELETE /api/ai/me/key | — | `{ personalKey: KeyStatus }` 清空个人 Key |
| PUT /api/ai/me/preferences | `{ prefer?: "company"|"personal", hostId?: ""|"server"|<本人 hostId> }` | `AIStatus`；空 hostId 表示自动选择，`"server"` 表示服务器内置主机；不能使用别人的主机（400 `BAD_HOST`） |
| GET /api/ai/hosts | — | `{ hosts: AIHost[] }`（本人登记的 Electron 设备主机，`online` 为当前连接状态） |
| POST /api/ai/hosts | `{ name?, platform?, version? }`；每人最多 20 台 | `{ host: AIHost, token }`；**host token 只返回这一次**，用于设备主机 WebSocket |
| DELETE /api/ai/hosts/:id | — | `{ ok: true }`；吊销该主机令牌并断开它 |

~~~text
AIStatus = { enabled, allowPersonalKeys, model, provider, hasCompanyKey,
             reasoningEffort, capabilities: { images:true, webSearch:true, deepThinking:true, bundledRuntime },
             companyModel: { active, name: "公司统一模型", ready, blocked },
             companyKey: KeyStatus, personalKey: KeyStatus, prefer, selectedHostId,
             hosts: AIHost[], serverHost: { id:"server", name, online, platform, version },
             agents: AIAgent[] }
AIRun = { id, conversationId, agentId, userId, promptMessageId, status, detail, error,
          hostId, createdAt, startedAt, finishedAt, updatedAt }
             // status = queued | running | done | failed
~~~

`AIStatus.companyKey` / `personalKey` 为 `{ set, hint, updatedAt }`；`prefer` 是公司 Key / 个人 Key 的首选（实际没有时回退到另一种）。`selectedHostId` 是任务的偏好主机（空串为自动）；`hosts` 不包含内置的 `serverHost`。`agents` 只列出启用中的助手。`capabilities` 告知前端可用的图片理解、联网搜索/网页读取、深度思考与内置运行时能力；`serverHost.online` 始终为 true（内置运行时按需解压）。

**v1.12.0 公司统一模型**：`companyModel.active=true` 时 `model`/`provider` 均为 `"company"`，普通 AI 助手由服务端按模型顺序调用管理员配置的上游；客户端不会收到供应商、模型、地址或上游错误。`ready` 表示公司模型可用且当前用户未被屏蔽；被屏蔽用户 `blocked=true` 且 `ready=false`，发送消息只会收到限制提示。供应商/上游失败时服务端自动切换下一个启用模型并携带完整上下文，全部失败时只返回「公司统一模型暂时不可用，请稍后重试」；每次失败以脱敏摘要记录在 `ai_upstream_logs` 与服务端日志。总人格 `globalPersona` 与身份回复/关键词固定回复同样在服务端生效；固定回复命中时不调用上游或设备主机。

- 获取（或复用已存在的）与 AI 助手的私聊仍用 `POST /api/conversations/direct`，`userId` 为助手的 `AIAgent.userId`；`Conversation.type="direct"`，`peer.isAgent=true`。
- 向包含 AI 助手的私聊 `POST /api/conversations/:id/messages` 发送**文字或图片**消息后，服务端会创建一条 AI 运行并排队。图片须先用普通文件上传接口上传并以 `type:"image", fileId` 发送（允许 PNG/JPEG/WebP/GIF，≤12 MB；每次取当前提示的图片，单次任务最多带 4 张）。只需按普通消息方式读取后续：助手回复是 `senderId = 助手 userId` 的普通 `text` 消息（`message:new`），运行状态从 `ai:run` 事件与 `GET /api/conversations/:id` 的 `aiRun` 获取。语音/文件/视频消息、未配置 Key 或 AI 被停用时，服务端会插入一条系统提示说明原因；不会创建模型回答。
- **v1.5.0 群内员工指令**：管理员可把绑定主机的员工 Agent 加入群（普通成员不能通过加人/建群接口加入任何 AI 用户）。真人在群里发送文本或图片并 @ 员工（`mentions` 含其 userId，或正文 `@名称`/`@username`），或 `@全体Agent`（含 `@所有Agent`、AI 变体），服务端才创建运行；同一会话同一员工已有 queued/running 时跳过。员工回复是普通 text 消息，可继续 @ 其他员工；每个真人消息开启的自动接力最多 8 条。离线/停用/无 Key 时插入系统提示。员工任务只派给绑定的电脑，不回退到服务器或其他主机；`skills` 与人格进入 prompt，群成员名单及最近共享聊天记录也进入 prompt。`ai_agent_sessions` 为 (conversation, agent) 保存会话引用，但当前每次群任务新开 DSH 会话；私聊仍用 ai_sessions。
- `GET /api/conversations/:id` 的响应为 `{ conversation, members, myRole, aiRun }`，`aiRun` 是 `AIRun | null`（该会话最近一次运行）。
- AI 会话及历史消息和其他会话一样持久化在 SQLite；任何设备使用同账号登录都可以从 `GET /api/conversations`、`GET /api/conversations/:id/messages` 取回。

## 服务端插件（v1.3.0）

服务器管理员统一安装插件，普通登录用户只在已安装目录中启用/停用。客户端不需要上传接口；下面的管理员路由对非管理员返回 403。普通上传的 DSH 插件代码/补丁和服务器模块路径只在服务器执行；v1.10.0 起绑定电脑的员工主机可以收到用户启用的提示词文本 `skillPrompt` 与固定 `hostFeatures:["moli"]`；v1.11.0 起服务器升级后的 Moli 运行时会按版本附带校验清单，由员工主机用专属 token 下载，详见下文。主机不会收到服务器任意上传的代码、路径或文件。

~~~text
Plugin = { id, slug, name, version, description, category, kind, source,
           installed, installedAt, createdAt, updatedAt, userCount,
           installedForMe, canReinstall, size }
  // id 是 "ll-*" 或 "plg_*" 记录 id；slug 是上传清单中的公开标识；kind = dsh | skill
  // source = builtin | upload；size = "DSH 工具" | "提示词技能"；未安装时 installedAt = null
AdminPluginList = { version: 1, plugins: Plugin[], catalog: CatalogEntry[],
                    stats: { total, installed, userInstalls }, moliUpdate: MoliUpdateStatus }
CatalogEntry = { id, name, version, kind, category, description, installed, recordId }
Marketplace = { plugins: Plugin[], enabledCount }
~~~

| 方法与路径（普通登录用户） | 请求 body | 响应 / 说明 |
| --- | --- | --- |
| GET /api/plugins/marketplace | — | `Marketplace`；仅含服务器 `installed=true` 的记录，`installedForMe` 表示当前账号是否启用 |
| POST /api/plugins/:id/install | — | `Marketplace`；为该账号启用。插件不存在或未在服务器安装返回 404 `PLUGIN_NOT_AVAILABLE`；重复启用幂等 |
| DELETE /api/plugins/:id/install | — | `Marketplace`；停用该账号的个人启用，不改变服务器安装状态；重复停用幂等 |

| 方法与路径（全局管理员） | 请求 | 响应 / 说明 |
| --- | --- | --- |
| GET /api/admin/plugins | — | `AdminPluginList`；含未安装记录、内置 `catalog` 和统计 |
| POST /api/admin/plugins/install | `{ key }`，如 `ll-clock`、`ll-meeting-minutes`、`ll-doc-polish`、`ll-moli` | `AdminPluginList`；安装内置插件。404 `PLUGIN_NOT_FOUND`；已安装 409 `PLUGIN_INSTALLED` |
| POST /api/admin/plugins/upload | **原始二进制 body**（gzip tar `.tgz`），不是 multipart/JSON；可带 `X-File-Name`。压缩包 ≤12 MB，解压 ≤32 MB / 1200 文件 | `AdminPluginList`；校验通过即服务器已安装。400 `PLUGIN_BAD_ARCHIVE` / `PLUGIN_MANIFEST`，409 `PLUGIN_DUPLICATE`，413 `PLUGIN_TOO_LARGE`，500 `PLUGIN_INSTALL_FAILED` |
| POST /api/admin/plugins/:id/reinstall | — | `AdminPluginList`；从未安装状态重新物化：内置按内建清单重建，上传从服务器存档恢复。404 `PLUGIN_NOT_FOUND`；已安装 409 `PLUGIN_INSTALLED`；无存档 409 `PLUGIN_ARCHIVE_MISSING` |
| POST /api/admin/plugins/:id/uninstall | — | `AdminPluginList`；移除服务器安装、物化文件和运行时补丁，**删除该插件的所有 `plugin_user_installs`**。未安装 409 `PLUGIN_NOT_INSTALLED`；不删归档，不自动恢复旧启用 |
| DELETE /api/admin/plugins/:id | — | `AdminPluginList`；仅能彻底删除**未安装**记录（并删上传存档）。已安装 409 `PLUGIN_INSTALLED` |

上述成功写入路由都会广播 `plugins:update`（带 `at` 时间戳，不含插件包内容）。插件清单（`lanlink-plugin.json` 或 `package.json.lanlink`）、上传路径/大小校验和 DSH `--patch` 规则见 [PLUGINS.md](PLUGINS.md)。对普通 AI 助手，用户启用任意服务器插件时会强制用服务器内置主机；`host:run.job` 不带服务器本地插件路径。绑定员工的电脑始终接收自己发起的任务；v1.10.0 的 `job.hostFeatures`/`job.skillPrompt` 与 v1.11.0 的 Moli 更新/下载说明见下文 Moli 主机功能一节。Moli 检查/升级/回退后同样广播 `plugins:update`。

## 好友

| 方法与路径 | 请求 | 响应 / 说明 |
| --- | --- | --- |
| GET /api/friends | — | `{ friends: (User + { friendSince })[], incoming: [{ requestId, createdAt, user }], outgoing: [...] }` |
| POST /api/friends/requests | `{ userId }` | `{ status: "pending", requestId }`；如果对方已向你发送待处理申请则自动接受并返回 `{ status: "accepted" }`；已是好友 409 `ALREADY_FRIENDS`；重复申请 409 `PENDING`；开启 `friendOnlyGroupMembers` 时不满足同群关系 403 `FRIEND_SCOPE` |
| POST /api/friends/requests/:id/accept | — | `{ status: "accepted" }`；只有收件人可以操作 |
| POST /api/friends/requests/:id/reject | — | `{ ok: true }`；删除待处理申请 |
| DELETE /api/friends/:userId | — | `{ ok: true }`；删除好友关系，无关系 404 `NOT_FOUND` |

好友相关变化会向双方发送 `friend:update`。

## 文件

### 上传：POST /api/files

正文是**原始二进制文件内容**，不是 multipart/form-data。请求头：

| 头 | 含义 |
| --- | --- |
| `x-file-name` | 原文文件名，需使用 `encodeURIComponent` 做 URI 编码（如 `%E6%8A%A5%E5%91%8A.pdf`） |
| `x-file-mime` | MIME，默认 `application/octet-stream`；不合法时按二进制保存 |
| `x-duration` | 可选，音频等时长（秒），0–86400 |

响应是单个 File DTO。空文件 400 `EMPTY_FILE`；超过后台上限 413 `FILE_TOO_LARGE`。文件存储名为随机的 UUID，原始文件名仅作展示。

### 读取：GET /api/files/:id/content

- 鉴权：`Authorization: Bearer` 或 `?token=<token>`。**只校验登录，不校验是不是该消息所属会话的成员**；知道文件 UUID 的已登录用户可读取。加固建议见 [ARCHITECTURE.md](ARCHITECTURE.md)。
- 支持 `Range: bytes=start-end` 与后缀范围 `bytes=-N`：有效时返回 206 与 `Content-Range`；无效返回 416 `Content-Range: bytes */size`。
- 仅 `image/*`（不含 SVG）、`audio/*`、`video/*`、`application/pdf`、`text/plain` 默认内联；其余作为 `application/octet-stream` 附件下载。`?download=1` 强制下载。响应带 `Accept-Ranges: bytes`、`X-Content-Type-Options: nosniff`、`Cache-Control: private, max-age=3600`。

## 会话与消息

### 会话列表与基本信息

| 方法与路径 | 请求 | 响应 / 说明 |
| --- | --- | --- |
| GET /api/conversations | — | `{ conversations: Conversation[] }`（置顶优先，其后按最后活动时间倒序） |
| POST /api/conversations/direct | `{ userId }` | `{ conversation }`；同一对用户幂等复用同一条私聊；不能与自己私聊 400 `SELF_ACTION`；目标不存在/封禁 404 |
| POST /api/conversations/group | `{ name, memberIds: [], announcement? }` | `{ conversation }`；`name` 1–40，`announcement` ≤1000；`memberIds` 不含自己，自动去重、忽略封禁账号，至少还要 1 位其他成员；普通成员建群受 `allowUserCreateGroup` 限制，否则 403 `GROUP_CREATE_DISABLED`；只有全局管理员可把绑定主机的员工 Agent 加入群，普通 AI 助手仍被过滤 |
| GET /api/conversations/:id | — | `{ conversation, members: Member[], myRole, aiRun }`；`aiRun` 为 `AIRun|null`；不在会话中 403 `FORBIDDEN`（总管理员可读，`myRole` 为 `null`） |
| PUT /api/conversations/:id | `{ name?, announcement?, mutedAll? }` | `{ conversation }`；仅群聊；群主/群管理员/总管理员可修改；公告变动会插入系统消息 |
| DELETE /api/conversations/:id | — | `{ ok: true }`；解散群聊（仅群主或总管理员，私聊不能解散）；删除成员关系和消息 |

### 群成员、禁言与个人偏好

| 方法与路径 | 请求 | 响应 / 说明 |
| --- | --- | --- |
| POST /api/conversations/:id/members | `{ userIds: [] }` | `{ conversation, added: User[] }`；仅群主/群管理员/总管理员；忽略已有成员与封禁账号；无新人 400 `NO_MEMBERS`；只有全局管理员能加入员工 Agent（其他 AI 用户始终被过滤） |
| DELETE /api/conversations/:id/members/:userId | — | `{ ok: true, left, deleted? }`；`userId` 为自己表示退出，群主退出自动转让（优先现群管理员，否则最早加入者）；他人需管理权限且不能移出群主（总管理员除外）；最后一人退出/被移出则删除群 |
| PUT /api/conversations/:id/members/:userId/role | `{ role: "admin" | "member" }` | `{ ok: true }`；仅群主或总管理员；不能改群主角色（400 `BAD_ROLE`） |
| PUT /api/conversations/:id/members/:userId/mute | `{ minutes }`（0–10080） | `{ ok: true, mutedUntil }`；群主/群管理员/总管理员；`0` 为解除；不能禁言自己 `SELF_ACTION`；不能禁言群主（总管理员除外） |
| PUT /api/conversations/:id/settings | `{ pinned?, muted? }` | `{ conversation }`；修改**当前用户自己**的置顶、免打扰 |
| POST /api/conversations/:id/read | — | `{ lastReadId }`；把当前用户的已读位置推进到会话最新消息，广播 `conversation:read` |

### 读取历史、搜索与发送

#### GET /api/conversations/:id/messages

查询参数（均可选；需要为会话成员，总管理员可读）：

| 参数 | 说明 |
| --- | --- |
| `limit` | 1–100，默认 50 |
| `before=<messageId>` | 取早于该消息的一页（用于向上加载更早） |
| `around=<messageId>` | 取锚点前后的一页；响应包含 `hasMoreBefore` 与 `hasMoreAfter`；不存在的锚点 404 |
| `search=<关键词>` | 搜索当前未撤回消息的文本或上传文件名（大小写不敏感 LIKE），最近最多 100 条；响应为 `{ messages, search: true }` |

不带 `search`/`around` 时，默认返回最新 `limit` 条（按 id 从旧到新），另有 `hasMoreBefore`。`around` 返回的 `messages` 也按 id 升序。响应中每条消息的 `readCount` 按请求时成员已读位置计算。

#### POST /api/conversations/:id/messages

请求：

~~~json
{
  "type": "text",
  "content": "你好 @Alice",
  "fileId": null,
  "replyToId": 12,
  "mentions": [2]
}
~~~

- 必须是会话成员（总管理员非成员也不能发送）。
- `type`：`text`（默认）| `image` | `voice` | `video` | `file`。非文本消息必须先 `POST /api/files`，传该上传者自己的 `fileId`；`image` 要求 `image/*`、`voice` 要求 `audio/*`、`video` 要求 `video/*`；`file` 无 MIME 限制。
- `content` 为去首尾空白后的说明：文本必须非空且 ≤4000 字；非文本可省略且 ≤1000 字。文本和说明都会过滤敏感词（关键词替换为星号，`filtered` 标记）。
- `mentions` 是用户 ID 数组：只保留该会话成员、去掉自己，最多 50 个。
- `replyToId` 必须属于同一会话且未撤回，否则 400 `BAD_REPLY`。
- 群聊全员禁言 `mutedAll` 时普通成员不能发（403 `MUTED_ALL`）；被单人禁言的成员也不能发（403 `MUTED`）；群主/群管理员/总管理员的豁免以服务端权限为准。
- 响应 `{ message }`（按请求者视角生成 readCount）。服务端向会话成员广播 `message:new`，并更新会话的 `updatedAt`。

#### POST /api/messages/:id/revoke

无 body，返回 `{ message }`，向相关成员广播 `message:update`。发送者本人总能撤回自己的消息；群聊的群主/群管理员和全局管理员能撤回归属群聊的成员消息。系统消息不能撤回（400 `BAD_MESSAGE`）；已撤回再次撤回 409 `ALREADY_REVOKED`；无权 403 `FORBIDDEN`。

## 远程桌面（v1.4.0）

远程桌面使用**独立的** `/ws/remote?token=<登录 token>` 通道（不占主 `/ws`）；发起请求、同意、拒绝、结束、输入与画面都在这里。只有已登录用户能连接；agent 与封禁用户不能注册设备或作为目标。REST 历史接口使用普通 Bearer token：

| 方法与路径 | 请求 | 响应 / 说明 |
| --- | --- | --- |
| GET /api/remote/sessions | — | `{ sessions: RemoteSession[] }`；只返回当前用户是请求方或目标方的历史，不含 pending/active，按结束时间倒序最多 20 条 |

~~~text
RemoteDevice = { userId, nickname, username, avatar, deviceId, name, platform,
                 appVersion, capable, allowAssist, allowControl, online,
                 lastSeenAt, createdAt, self }
RemoteSession = { id, requesterUserId, requesterNickname, requesterUsername, requesterAvatar,
                  requesterDeviceId, requesterDeviceName, targetUserId, targetNickname,
                  targetUsername, targetAvatar, targetDeviceId, targetDeviceName,
                  requestedMode, grantedMode, status, note, createdAt, expiresAt,
                  acceptedAt, endedAt, endedBy, endReason }
  // mode = assist | control；status = pending | active | rejected | expired | cancelled | ended
  // grantedMode = null | assist | control；endedBy 是用户 ID 或 null
~~~

### 连接与消息

连接 `ws://<host>:3210/ws/remote?token=<token>` 后，**必须先发送 `remote:hello`**；未注册前其他消息返回 `REMOTE_NOT_READY`。一个 `deviceId` 同时只保留最新连接：同设备再次 hello 会用关闭码 `4003` 替换旧连接；登出/会话撤销/封禁会关闭其远程连接（`4002`）。`deviceId` 由客户端按当前用户生成并持久化，格式 `^u<userId>_[A-Za-z0-9_-]{6,80}$`；不能占用别人的 ID（`REMOTE_BAD_DEVICE`）。`capable` 是客户端自报能力，浏览器/手机为 false；只有 Windows Electron 客户端实际提供屏幕采集和输入注入。

客户端 → 服务端：

| type | 字段 / 说明 |
| --- | --- |
| `remote:hello` | `{ deviceId, name, platform, appVersion, capable }`；登记/更新设备并取得欢迎快照 |
| `remote:preferences` | `{ allowAssist?, allowControl? }`；只更新传入项，按设备持久化，默认均为 true。只表示允许别人发请求，不代替逐次同意 |
| `remote:request` | `{ targetDeviceId, mode: "assist"/"control", note? }`；note ≤200。目标须在线、capable 且对应 allow 开关打开，不能请求当前自己的设备 |
| `remote:respond` | `{ id, accept, grantedMode? }`；只有目标设备能回应 pending 请求。`accept:false` 为拒绝。`grantedMode:"control"` 仅在原请求为 control 时生效，否则只能是 assist（可降级、不可升级） |
| `remote:cancel` | `{ id }`；仅请求方，仅 pending |
| `remote:end` | `{ id, reason? }`；任一参与设备可结束。pending 由请求方结束等同取消，由目标方结束等同拒绝；active 结束 reason ≤40，缺省 `ended` |
| `remote:input` | `{ id, event }`；仅 active 会话的请求设备（控制方）可发，且 `grantedMode` 必须为 control；详见下方事件格式 |

服务端 → 客户端（均为 JSON 文本）：

| type | 字段 / 说明 |
| --- | --- |
| `remote:welcome` | `{ deviceId, device: RemoteDevice, devices: RemoteDevice[], pending: RemoteSession[], active: RemoteSession[], history: RemoteSession[] }`；hello 后的快照 |
| `remote:devices` | `{ devices: RemoteDevice[] }`；设备上下线、偏好或资料变化时广播给所有已连接设备 |
| `remote:request:created` | `{ request: RemoteSession }`；发给请求设备 |
| `remote:request:new` | `{ request: RemoteSession }`；发给目标设备，等待确认 |
| `remote:request:update` | `{ request: RemoteSession }`；拒绝、取消、超时或对方断线后的终态，发给双方 |
| `remote:session:started` | `{ session: RemoteSession }`；目标同意后 status=active，双方都收到，grantedMode 可能低于 requestedMode |
| `remote:session:ended` | `{ session: RemoteSession }`；主动结束或断线后的终态，发给双方 |
| `remote:input` | `{ id, event }`；仅转发给目标设备，已清洗字段 |
| `remote:error` | `{ code, message, action }`；action 为 hello / request / respond / cancel / end / input 等操作名 |

输入事件 `event` 仅接受三种（服务端截断/夹取，不合法返回 `REMOTE_BAD_INPUT`）：`{kind:"mouse", action:"move"|"down"|"up"|"wheel", x, y, button?:"left"|"right"|"middle", deltaY?}`（x/y 归一化 0..1，滚轮 deltaY 夹取 ±2000）；`{kind:"key", action:"down"|"up", vk}`（整数 1..254，Windows 虚拟键码）；`{kind:"text", text}`（≤512 字符，Unicode 文本输入）。仅查看会话发送 input 得到 `REMOTE_VIEW_ONLY`。

### 截屏二进制帧

目标设备把**二进制 WebSocket 消息**发送到服务端，服务端只向同一 active 会话的请求设备原样转发；不是目标设备的连接或非 active 会话的帧会被静默丢弃。帧头 12 字节大端：`sessionId:uint32 | seq:uint32 | width:uint16 | height:uint16`，随后是 JPEG（必须以 `FF D8` 开头）。宽高 1..8192，整帧 12 字节至 12+4 MiB；seq 由客户端递增，服务端不校验。服务端若控制端 socket 的 `bufferedAmount > 8 MiB` 会丢帧以限制积压。当前客户端约 5 fps，把屏幕缩放至最大 1600×1000、JPEG 质量约 0.55；无音频。

### 授权、生命周期与错误

- 请求 60 秒过期；同一请求方对同一目标已有 active 会话（`REMOTE_ALREADY`）或 pending 请求（`REMOTE_PENDING`）时拒绝；每个请求设备最多 3 个待确认请求（`REMOTE_RATE`），每个目标设备最多 5 个（`REMOTE_BUSY`）。
- `pending → active | rejected | expired | cancelled`；`active → ended`。拒绝 reason=`rejected`，取消=`cancelled`，超时=`timeout`；目标断线使 pending 过期（`target_disconnected`）或 active 结束（`device_disconnected`），请求方断线使 pending 取消（`requester_disconnected`）。服务端重启把 active 记 ended、pending 记 expired，reason=`server_restart`；正常停止为 `server_stop`。客户端主动结束可带 `host_stopped` / `capture_failed` / `capture_stopped` 等文本。
- 常见错误 code：`REMOTE_UNSUPPORTED`（客户端/目标不支持）、`REMOTE_SELF`、`REMOTE_OFFLINE`、`REMOTE_DISABLED`（目标关闭对应请求偏好）、`REMOTE_NOT_FOUND`、`REMOTE_FORBIDDEN`、`REMOTE_NOT_PENDING`、`REMOTE_NOT_ACTIVE`、`REMOTE_VIEW_ONLY`、`REMOTE_BAD_INPUT`、`REMOTE_BAD_DEVICE`、`REMOTE_BAD_MODE`。
- 画面与输入均为**服务器明文转发**；协议本身不提供 TLS、端到端加密、录制或访问审批 UI 之外的权限系统。详细安全边界与客户端行为见 [REMOTE.md](REMOTE.md)。

## WebSocket 实时协议

连接 `ws://<host>:3210/ws?token=<token>`。HTTP 升级前会验证 token；失败返回 HTTP 400 JSON。单账号可同时建立多条连接（多设备）。

### 客户端 → 服务端

~~~json
{ "type": "ping" }
~~~

服务端回 `{ "type": "pong" }`。服务端还会主动发送事件；所有事件都是 `{ "type": "...", ... }` 的 JSON。服务端欢迎消息：

~~~json
{ "type": "hello", "onlineUserIds": [1, 2] }
~~~

### 服务端广播 / 定向事件

| type | 说明与常见附带字段 |
| --- | --- |
| `hello` | 连接建立；`onlineUserIds` |
| `update:notice` | 更新状态变化或清单加载完成（v1.9.0）；字段同 `/api/updates/status`，管理员连接另含 `canInstall`、`phase` 等 |
| `pong` | 回应 ping |
| `presence:update` | 用户上下线：`userId`、`online`、可能 `lastSeenAt` |
| `message:new` / `message:update` | 新消息 / 消息撤回后的更新，含完整 `message` |
| `conversation:new` / `conversation:update` / `conversation:deleted` | 会话变化，通常含 `conversationId`；deleted 还带 `reason`：left / removed / disbanded |
| `conversation:read` | 某成员已读位置更新：`conversationId`、`userId`、`lastReadId` |
| `directory:update` / `user:update` / `settings:update` / `friend:update` | 通讯录/资料/设置/好友变更；客户端可重新拉取相关列表。v1.5.0 员工 Agent 的绑定、上线/下线也触发 `directory:update`，目录/群成员中的 `online` 与员工字段随之刷新 |
| `session:revoked` | 当前设备的会话被撤销（退出、登出其他设备、改密、封禁等） |
| `call:unavailable` | 对方不在线或不可接听 |
| `call:invite` / `call:ringing` / `call:accepted` / `call:declined` / `call:ended` | 通话邀请、振铃、接听、拒绝、结束；发给参与者的定向信令 |
| `ai:update` | AI 设置、Agent、凭据状态或工作主机上线变化（广播给已登录用户）；客户端会重新拉取 `/api/ai/status` |
| `ai:run` | 该会话的 AI 运行状态：`{ run: AIRun }`，发给会话成员；状态 status transition 时更新 |
| `plugins:update` | 服务器插件目录、服务器安装状态或个人启用发生变化；`{ type, at }`。已加载插件页或管理页的客户端重新拉取相应列表（v1.3.0） |

WebSocket 断开时，关闭码/原因用于提示会话被撤销；客户端会重连并重新同步。`session:revoked` 和关闭连接由服务端在登出/改密/封禁时触发。

### 一对一通话信令

客户端 → 服务端：

~~~json
{ "type": "call:invite", "callId": "uuid", "toUserId": 2, "mode": "video" }
{ "type": "call:accept", "callId": "uuid" }
{ "type": "call:decline", "callId": "uuid" }
{ "type": "call:end", "callId": "uuid" }
{ "type": "call:offer", "callId": "uuid", "sdp": { } }
{ "type": "call:answer", "callId": "uuid", "sdp": { } }
{ "type": "call:ice", "callId": "uuid", "candidate": { } }
~~~

- `mode` 为 `audio` 或 `video`；`callId` 由客户端生成并在整个通话期间复用；SDP/ICE 的内容由浏览器 WebRTC API 决定，服务端只转发。
- 邀请进入 ringing，等待接听至多 60 秒（服务端每 15 秒清理超时）；被叫接听后进入 accepted，offer/answer/ice 才会转发；任何一方 `call:end` 结束。对端离线返回 `call:unavailable`。
- 同一账号的其他设备会收到 `call:ended`（reason answered_elsewhere 等）；连接断开也会结束相关通话。通话记录不持久化，服务端重启即清除。
- 服务端不接触或存储媒体流；无 STUN/TURN。仅支持一对一。

### 设备 AI 工作主机 WebSocket（v1.1.0）

连接 `ws://<host>:3210/api/ai/hosts/ws?token=<hostToken>`。此 token 是 `POST /api/ai/hosts` 返回的**设备主机令牌**，不是用户登录 token；一个令牌同时只保留一条连接。服务端 → 主机：

| type | 说明 |
| --- | --- |
| `host:welcome` | `{ hostId, serverTime }`；设备上线，广播 `ai:update` |
| `host:pong` | 回应 `{ type: "host:ping" }`；回带 `time` |
| `host:run` | `{ runId, job }`：派发一次运行。`job` 包含 `runId, conversationId, agentId, prompt, history, resume, dshSessionId, newSessionId, persona, description, agentName, runtime:{command,entry,profile}, provider, model, apiBaseUrl, reasoningEffort, images:[{type:"image",data,mimeType,name}], timeoutMs, apiKey, apiKeySource, skillPrompt, hostFeatures` 等；v1.11.0 的 Moli 运行还带 `moliRuntimeVersion` 与 `moliRuntime` 校验清单。`runtime.command` 为空串代表使用设备客户端自带的内置 DSH，`images` 是本次图片的 base64 |

主机 → 服务端还有 `host:hello`：`{ type:"host:hello", clientVersion, platform, arch, moliTarget, capabilities:["moli-runtime-download"] }`；v1.11.0 完整客户端在连接时发送，服务端据此判断是否能把升级后的 Moli 运行时派给该主机。`host:result` 形如 `{ type: "host:result", runId, ok: true, result: { finalResponse, finishReason, dshSessionId, resumed } }` 或 `{ runId, ok: false, error: { message } }`。只有当前被派发任务的同一连接能回传结果。每台主机同一时刻只运行一个任务；同一会话一次只运行一项任务。连接会收到 `4001`（主机被吊销）、`4002`（登录失效/封禁/重置密码，任务暂停）或 `1001`（服务端停止）。主机调用 DSH 成功的回复由服务端作为普通文本消息广播；失败时写入系统提示并将 `ai:run.error` 置为错误。

主机连接、任务派发与主机注册的细节见 [AI.md](AI.md)；API Key 随任务下发给受信任的设备主机，只在明文 ws:// 局域网链路上传输。

### 职位、员工工作与 DSH 升级（v1.8.0）

职位是组织级自定义名称和数字职级：`rank` 为 1–999，数字越大越资深；`canManage=true` 表示可以向下管理（只能管理严格低于自己职级的员工，同级与上级不可管理）。人类管理员（`role=admin`）始终拥有管理权限。

| 方法与路径 | 权限 | 说明 |
| --- | --- | --- |
| `GET /api/org/positions` | 登录 | 职位列表（含 `memberCount`） |
| `GET /api/org/agents` | 登录 | 员工 Agent 列表；附加 `position` 与 `canManage`。没有管理权限时省略 `persona` |
| `PUT /api/org/agents/:id` | 管理员或该员工的上级 | 更新员工 `name` / `persona` / `skills` / `description` / `greeting` / `enabled` |
| `GET /api/org/agents/:id/work?limit=200` | 管理员或该员工的上级 | 该员工最近工作运行与 `ai_work_events`（thinking / text / tool_call / tool_result / status）；上限 1–1000 |
| `POST /api/org/agents/:id/dispatch` | 管理员或该员工的上级 | 请求体 `{ message }`（≤4000 字）；随时以当前用户身份向员工发起私聊任务，返回 `{ conversation, message, agentId }` |
| `GET /api/conversations/:id/work?limit=200` | 会话成员 | 该会话的最近运行、工作事件与 `latestRun` |
| `GET /api/admin/positions` / `POST /api/admin/positions` | 管理员 | 列出/创建职位；创建体 `{ name, rank, canManage }`，名称 ≤30 |
| `PUT /api/admin/positions/:id` / `DELETE /api/admin/positions/:id` | 管理员 | 修改/删除职位；删除会清空成员的 `position_id` |
| `PUT /api/admin/users/:id/position` | 管理员 | 请求体 `{ positionId }` 或 `{ positionId: null }`；可赋给真人与员工 Agent |
| `GET /api/admin/dsh-upgrade` | 管理员 | 当前/内置/最新 DSH 版本、`updateAvailable`、平台、npm 命令、最近升级任务日志与 `canRollback` |
| `POST /api/admin/dsh-upgrade/check` | 管理员 | 从 npm registry 检查 `@deepseek-ai/dsh` 的 `latest` 并记录时间 |
| `POST /api/admin/dsh-upgrade/install` | 管理员 | 请求体 `{ version }`；后台 `npm install --ignore-scripts` 到数据目录、校验包版本后切换到该 `lib/bin.js`，广播 `ai:dsh-update` 与 `ai:update` |
| `POST /api/admin/dsh-upgrade/rollback` / `POST /api/admin/dsh-upgrade/reset-bundled` | 管理员 | 回滚到升级前命令/入口或恢复内置运行时 |

设备主机 WebSocket 新增主机 → 服务端 `{ type: "host:progress", runId, item }`：`item` 的 `kind` 可为 `thinking`、`text`、`tool_call`、`tool_result`、`status`，`content` 最长 6000 字符。服务端写入 `ai_work_events` 并通过 WebSocket 广播 `{ type: "ai:work", event }`；管理员和该员工的所有上级即使不在该会话也会收到（普通成员仅能看自己所在会话的工作记录）。`ai:run` 现在也用于群聊中每个员工独立运行的状态；`ai:run.status` 为 `queued|running|done|failed`。

远程桌面（v1.8.0）：`remote:hello` 的 `capable` 表示该客户端能否共享本机屏幕；请求方不必 `capable`，但移动端（平台含 android/ios/iphone/ipad/harmony/mobile）只能请求查看，服务端拒绝其控制请求与 `remote:input`。仅 `platform=win32` 的目标可授予控制；Linux/macOS Electron 主机可共享屏幕作只读查看，其他平台（浏览器、轻壳）不能共享。管理员把主机绑定为员工 Agent 后，服务端会将该主机所属用户已登记设备的 `allow_assist`/`allow_control` 置 1（仍须逐次同意，非自动接受）。
### Moli 主机功能（v1.10.0；v1.11.0 服务端更新）

`ll-moli` 是第 4 个内置插件，也是唯一允许在绑定员工的电脑上运行 DSH 工具的受控主机功能。服务器安装后，管理员 API 的 catalog 提供 `ll-moli`，成员市场在启用前不返回它。

- `job.hostFeatures`：字符串数组，目前只有 `"moli"`。只有发起任务的真人账号（`run.user_id`）已启用服务端 `ll-moli` 且绑定员工的电脑领取该任务时出现；服务器内置主机任务同样包含它。`ll-moli` 被停用或卸载后立即消失。
- `job.skillPrompt`：用户启用的提示词技能文本、Moli 使用指引以及员工岗位技能/组织上下文，可传给服务器与员工主机。远程员工主机只收该文本，不收 `pluginPatchPaths` 或 `pluginModuleDirs`（两者对远程主机为空）。
- **随包默认 Moli（1.1.38）**：员工主机收到 `hostFeatures:["moli"]` 后从自身完整客户端资源 `resources/moli/moli-runtime.gz` 校验、解压到本机，并把固定来源的 `moli_fetch`/`moli_search` DSH 插件以本地绝对路径 patch 加入本次运行；不从服务器下载代码或接受服务器路径。
- **v1.11.0 升级后的运行时分发**：服务器管理员升级到新版本后，job 带 `moliRuntimeVersion` 与 `moliRuntime`（`version,target,binary,binarySha256,gzipSha256,gzipSize,bundled:false` 等）；新主机在 `host:hello` 声明 `capabilities:["moli-runtime-download"]`。旧客户端没有该能力时运行失败并插入系统提示，不会回退到旧 Moli。主机用登记令牌请求 `GET /api/ai/hosts/moli-runtime?version=<版本>&target=<目标>`（`Authorization: Bearer <hostToken>`，也接受 `?token=`），响应为校验过的 gzip（200，`application/gzip`、`content-length`、`x-lanlink-moli-version`/`x-lanlink-moli-target`），主机核对长度与 SHA-256 后缓存并按清单物化。无 token/无效主机 401 `BAD_HOST_TOKEN`；不支持目标 400 `MOLI_BAD_TARGET`；无此版本 404 `MOLI_RUNTIME_NOT_FOUND`；下载内置默认版本 409 `MOLI_RUNTIME_BUNDLED`；缓存文件损坏 500 `MOLI_RUNTIME_CORRUPT`。任务完成仍走既有 `host:result`。
- 支持的主机/服务端目标：`win32-x64`、`linux-x64`、`linux-arm64`、`darwin-x64`、`darwin-arm64`。完整协议、工具参数与安全边界见 [MOLI.md](MOLI.md)。

**管理员 Moli 更新 API（v1.11.0，均需全局管理员）：**

| 方法与路径 | 请求 | 响应 / 说明 |
| --- | --- | --- |
| `GET /api/admin/plugins/moli/update` | — | `MoliUpdateStatus`；同时作为 `GET /api/admin/plugins` 的 `moliUpdate` |
| `POST /api/admin/plugins/moli/check` | 无 body | 查询 GitHub 官方最新稳定发布并返回状态；可先于插件安装调用；结果写入 `latest` |
| `POST /api/admin/plugins/moli/upgrade` | `{ expectedVersion }` | 需已安装；升级并返回状态；版本已变化 409 `MOLI_VERSION_CHANGED`，已最新 409 `MOLI_ALREADY_LATEST`，并发操作 409 `MOLI_UPDATE_BUSY`，网络/完整性失败 502（不会切换当前版本） |
| `POST /api/admin/plugins/moli/rollback` | 无 body | 需已安装且有上一版本（409 `MOLI_NOT_INSTALLED` / `MOLI_NO_PREVIOUS`）；上一版本缺失或 gzip 校验损坏分别 409 `MOLI_PREVIOUS_MISSING` / `MOLI_PREVIOUS_CORRUPT`，不切换 |

`MoliUpdateStatus = { bundledVersion, current, previous, latest: { version, tag, releaseUrl, publishedAt, notes, checkedAt } | null, updateAvailable, canRollback, busy, kind, phase, progress, lastError, updatedAt, lastUpdate, targets, installed, canUpdate, canRollback }`；`lastError` 为 `{ code, message, at } | null`。升级/回退只更新 `ll-moli` 的运行时版本，保留成员启用。检查只接受官方稳定 release 的固定五目标归档和大小/`sha256:` 摘要，不接受调用方给下载 URL。

## 在线更新（v1.9.0）

更新清单是 Ed25519 签名信封（`format:"lanlink-update-v1"`、`keyId`、JSON 字符串 `body`、`signature`）。服务端和客户端只信任内嵌公钥，先验签再解析；更新包还必须匹配已签清单中的大小和 SHA-256。详见 [UPDATE.md](UPDATE.md)。

| 方法与路径 | 权限 | 说明 |
| --- | --- | --- |
| `GET /api/updates/status` | 公共 | 只读状态：`enabled`、`loaded`、`current`、`latest`、`available`、`reason`、`notes`、`releaseUrl`、`release`；不含管理员任务日志 |
| `GET /api/updates/client?platform=&arch=&version=&kind=current` | 公共 | 原生/桌面客户端查询自身平台是否有更新；返回 `current`、`latest`、`available`、`canInstall:false`、`downloadUrl`、`manualUrl`、`notes`、`releaseUrl`、`reason`。不执行安装 |
| `GET /api/admin/updates` | 管理员 | 完整状态：`platform`、`arch`、`phase`、`busy`、`canInstall`、`canCancel`、`restartPending`、`restarted`、`error`、`job{percent,logs}` |
| `POST /api/admin/updates/check` | 管理员 | 拉取并验签更新清单，设置 `latest` 与可安装目标，写 `verified-manifest.json` |
| `POST /api/admin/updates/install` | 管理员 | 下载并校验当前平台包，写 `job-<uuid>.json` / `recovery.json`，启动 helper 并退出旧服务端。正在检查/下载/安装时返回 409 `UPDATE_BUSY`；平台不支持时返回 409 `UPDATE_MANUAL` |
| `POST /api/admin/updates/cancel` | 管理员 | 仅在下载阶段可取消，返回 `{ ok, ...status }` |

WebSocket 事件：`{type:"update:notice", ...status}`。管理员连接含安装状态；普通成员只收到只读公共字段。`reason` 的取值：`not-packaged`、`not-checked`、`not-available`、`manual-client-archive`、`manual-install` 或空字符串。`POST /api/admin/updates/check` 与 `POST /api/admin/updates/install` 需要发送 `Content-Type: application/json` 的 JSON 对象请求体（可为 `{}`）；空请求或非 JSON 请求体会返回 400 `BAD_JSON`。v1.12.1 修复了内置 Web 界面曾把请求体序列化为 `[object Object]` 的问题。

## 限制与版本

- 版本号在 `GET /api/health`、`GET /api/public/config` 的 `version`、Windows 两个 exe 的文件版本和各平台服务端的 `--version` 中。当前为 `1.12.1`；API 尚无独立版本前缀。
- 服务端为单进程本地服务，无外部数据库、无 Redis。所有状态以本机 SQLite 与 uploads 文件为准；通话表是内存态。
- 文件下载鉴权、无 HTTPS/TLS、无速率限制等已知边界请见 [ARCHITECTURE.md](ARCHITECTURE.md) 与根目录 [README.md](../README.md) 的“安全边界与已知限制”。
