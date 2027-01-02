# 一人公司 Agent 控制台（v1.5.0 引入；v1.8.0 职位与工作透明；v1.10.0 Moli 浏览器；v1.11.0 Moli 服务端更新；v1.12.0 公司统一模型与行为规则）

LANLink v1.5.0 把「组织成员 + 电脑员工 Agent + 群聊协作 + 公网接入」连在一起：管理员用**注册审核**控制谁可以加入组织，把已登录的桌面电脑登记为有名字、岗位人格和技能的**员工 Agent**（Windows 为实测路径，Linux 完整客户端共用入口但未实机验证）；员工在群里 @ 某位员工，指令只会在绑定的那台电脑上执行，员工之间还可以用 @ 接力协作。服务端附带 frpc，可把本机 3210 服务经 FRP 暴露到公网 IPv4，客户端填公网地址即可连接。

> 定位仍是可信任团队的自托管工具，不是零信任公网 SaaS。下述功能自 v1.5.0 起提供；v1.8.0 增加自定义职位等级和向下管理、员工工作事件流与随时派发、服务端 DSH 升级。

> v1.8.0 平台边界：Windows 与 Linux 完整 Electron 客户端共用 AI 工作主机入口（Windows 已实测，Linux 实机路径未验证）；所有客户端都能请求远程查看，手机只读并须进入「远程」页后显示；Windows 主机可接受控制，Linux 主机只能共享屏幕供只读查看。macOS、Android、HarmonyOS 与 iOS 是轻量连接壳，不会自动登记 AI 工作主机。各端限制见 [LINUX.md](LINUX.md)、[MOBILE.md](MOBILE.md) 与 [REMOTE.md](REMOTE.md)。

## 1. 注册方式：关闭 / 管理员审核 / 开放

管理员在「管理后台 → 常规设置 → 注册方式」选择：

| 模式 | 值 | 行为 |
| --- | --- | --- |
| 关闭（默认） | `closed` | 不开放注册。`POST /api/auth/register` 返回 403 `REGISTRATION_CLOSED`，由管理员直接建账号。 |
| 管理员审核 | `approval` | 申请人提交用户名、密码、昵称和申请说明（`note`/`reason`，≤300 字）后只生成一条待审核申请，**不会创建账号、不会返回登录 token**。管理员在「注册申请」中通过或拒绝。 |
| 开放 | `open` | 提交后立即创建普通成员账号并登录，与原 v1.4 相同。 |

审核模式的细节：

- 申请提交成功返回 `{ pending: true, message, request }`；重复的待审核用户名返回 409 `REGISTRATION_PENDING`，已被占用的用户名返回 409 `USERNAME_TAKEN`。
- 密码在申请表中也只保存 scrypt 哈希，不存明文。管理员通过时用该哈希创建用户；拒绝只更新申请状态，不创建账号。通过/拒绝都可填 ≤300 字的 `reviewNote`，已处理申请再次操作返回 409 `ALREADY_REVIEWED`。
- 审核通过后申请人即可用原密码登录；管理员可通过 `GET /api/admin/registration-requests?status=pending|approved|rejected|all` 查看，响应带 `pendingCount`。管理后台「注册申请」页有数字角标。
- `GET /api/public/config` 返回 `registrationMode`（`closed|approval|open`）和兼容字段 `allowRegistration`（只有 `open` 时为 `true`）。旧管理员 API 的布尔 `allowRegistration` 仍可用：`true` 等同 `open`，`false` 等同 `closed`；新代码建议传 `registrationMode`。
- 申请与审核列表最多返回最近 200 条（按 id 倒序）；待审核申请没有自动过期时间。当前没有邮件/短信验证或邀请码。

## 2. 把一台电脑标注为员工 Agent

### 2.1 前提

1. 该电脑用 LANLink 桌面客户端登录（同一个 LANLink 服务器；Windows x64 为已验证路径，Linux Electron 客户端共用该入口但未实机验证）。客户端登录后会自动把本机登记为「AI 工作主机」，也可在「AI 助手」页手动点击「登记此设备为 AI 工作主机」。
2. 管理员打开「管理后台 → AI 助手 → 电脑员工 Agent」，看到已登记的主机（显示名称、平台、版本、在线/离线、最后在线时间）。主机列表来自全部用户的 `ai_hosts`。
3. 管理员配置并启用全局 AI、至少配置公司 Key，或允许成员提供个人 Key。员工执行任务同样要调用模型；没有可用 Key 时会按 AI 助手的正常流程提示。

### 2.2 绑定与字段

在主机行点击「设为员工 Agent」，填写：

| 字段 | 限制 | 作用 |
| --- | --- | --- |
| 名称 `name` | 1–40 字符，必填 | 员工 Agent 的显示名/昵称，也是群聊 @ 的名字来源。会创建一个隐藏的 AI 虚拟用户（`users.is_agent=1`）及其私聊账号。 |
| 岗位人格 `persona` | ≤8000 字符，必填 | 进入该员工每次任务的 DSH system prompt，描述「是谁、负责什么、用什么口吻和原则工作」。 |
| 岗位技能与工作规范 `skills` | ≤12000 字符 | 也进入 system prompt；写工作流程、输出格式、检查清单等。与「服务端插件技能」不同：这是管理员给员工写的文字规范，不是可执行工具。 |
| 岗位职责 `description` | ≤1000 字符 | 给管理员/界面看的职责说明。 |
| 开场白 `greeting` | ≤1000 字符 | 可选。 |
| 启用 `enabled` | 布尔，默认 true | 停用后不响应群聊 @ 指令，历史保留。 |

绑定后：

- 这台电脑**专属**于该员工 Agent：任务只发给绑定的这台主机（`_chooseHost` 优先检查 `ai_hosts.employee_agent_id`）。这台电脑离线时，该员工的任务不会回退到服务器内置主机或其他设备；群聊中会得到系统提示「员工 Agent「…」的电脑当前离线，暂时无法接单…」。主机忙时任务排队。
- 主机仍属于原登记用户，任务工作目录与 DSH home 按主机所属用户隔离。模型凭证则按**发起指令的真人账号**（`run.user_id`，群聊取最近发言的真人）解析：优先公司 Key，否则该用户可用的个人 Key。员工虚拟用户本身不能登录（登录返回 `BAD_CREDENTIALS`）。
- 可以再次点击「编辑人格与技能」修改字段、启用/停用；「解除绑定」会把 `employee_agent_id` 置空并停用对应 Agent，不删除历史消息。所属用户删除主机时同样会停用该 Agent。
- 每个 `ai_hosts` 主机至多绑定一个员工 Agent；员工 Agent 在通讯录 `/api/org` 与 `/api/users` 中可见，带 `isEmployeeAgent: true`、`employeeHostId`，`online` 反映绑定主机是否在线。普通成员可以在群成员列表看到这些员工并与其私聊/群聊。
- 广播：绑定/编辑/解绑/主机上线/下线都会广播 `ai:update`、`directory:update` 或 `user:update`，在线客户端会刷新通讯录和状态。

### 2.3 管理员 API

~~~http
GET    /api/admin/ai/hosts                 → { hosts: AdminAIHost[] }
POST   /api/admin/ai/hosts/:id/employee    body: { name, persona, skills?, description?, greeting?, enabled? }
PUT    /api/admin/ai/agents/:id            body: 任意员工字段（既有 AI Agent 编辑接口）
DELETE /api/admin/ai/hosts/:id/employee    → { ok: true, host }
~~~

`POST .../employee` 对已绑定的主机相当于更新，返回 `{ host, agent }`；`AdminAIHost` 比普通 `AIHost` 多 `userId`、`ownerUsername`、`ownerName`、`employeeAgentId`、`employeeName`。管理员 `GET /api/admin/ai` 返回的 `agents` 含 `persona`、`skills`、`employeeHostId`、`employeeOnline`；普通 `/api/ai/status` 只返回启用助手及 `skills`，不泄露人格提示词。

## 3. 群聊：组织指令与员工协作

### 3.1 把员工加入群

- 只有**全局管理员**可以把员工 Agent 用户加入群（创建群时传 `memberIds`，或 `POST /api/conversations/:id/members` 的 `userIds`）；普通成员不能通过加人接口把任何 AI 用户拉进群。管理员可以在群成员列表里选择「员工 Agent」用户。
- 群成员列表返回 `isAgent`、`isEmployeeAgent`、`employeeHostId` 和实时 `online`，因此普通成员能看到群内哪些是真人、哪些是电脑员工，以及员工电脑是否在线。
- 例外只适用于绑定到主机的员工 Agent；普通 AI 助手（未绑定主机）仍按旧规则被普通成员过滤。只有全局管理员可把员工 Agent 拉进群或建群时加入。

### 3.2 怎么下指令

在群里发文字或图片，并 **@ 至少一位员工 Agent**：

- 可以用提及选择器选中员工（消息 `mentions` 带其 userId），也可以直接写 `@员工名称`、`@员工username`；写 `@全体Agent` / `@所有Agent`（大小写不敏感，也识别 `AI` 变体）会触发群内所有启用的员工 Agent。
- 触发条件：全局 AI 开启、该 Agent `enabled=true`、消息是真人发送的文本或图片、且存在绑定主机。语音/文件/视频不会触发；没有提及任何员工不会触发。
- 服务端为每个 `(conversation_id, agent_id)` 保存独立的 DSH 会话 `ai_agent_sessions`，群内不同员工不共享模型上下文；每次任务会附带群规则、成员名单与最近共享聊天记录（`_groupContext`）。同一会话同一员工已有 queued/running 运行时会跳过重复触发。每个真人发言开启的一轮自动协作有 8 条回复预算：已自动回复数 + 当前群内排队/运行数达到 8 后不再继续派发。
- 员工回复以该员工虚拟用户发送的普通 `text` 消息出现在群里；`ai:run` 事件和 `GET /api/conversations/:id` 的 `aiRun` 可观察运行状态。
- **员工之间的接力**：员工回复中若 @ 了另一位员工 Agent（含 `@全体Agent` 语义），服务端会把回复作为下一条触发源继续派发。每轮自动接力最多 8 条，达到上限会插入系统消息并停止；新的真人消息会重置计数。员工 @ 自己会被忽略。
- 离线/停用/未配置 Key 时不会静默丢失：离线主机插入「电脑当前离线」系统提示；停用或未配置 Key 沿用 AI 助手的系统提示。

### 3.3 一对一私聊

通讯录/群成员中点员工 Agent 的「私聊」与普通用户相同：`POST /api/conversations/direct` 带 `userId`。私聊行为与 v1.1 的 AI 助手一致（每个会话保留 `ai_sessions`），员工绑定的主机同样生效：私聊发给该员工的任务也只会派到其绑定电脑。

### 3.4 安全边界与限制

- 员工 Agent 不是独立操作系统账号，也没有新的 DSH 工具：仍受原有 DSH 基础 patch 约束（shell、终端、本地文件工具禁用；只有联网搜索/网页读取等已启用能力）。`skills` 是文字规范，不会执行代码；要装 DSH 工具仍须管理员在「服务端插件」中安装。
- 群聊 @ 指令会把群最近聊天记录拼进该员工的模型任务。群成员应知道群内容可能被发送到模型服务；不要把敏感内容发进有员工的群。
- 员工「自动接力」最多 8 条，是为了防止两个员工互相 @ 无限循环；没有按 token/费用限额、速率限制或预算上限，管理员应留意运行记录。
- 员工执行依赖绑定电脑在线并保持 LANLink 客户端运行；睡眠、断网、退出客户端都会让任务无法开始。当前没有「派单队列跨主机转移」「任务重试/断点续跑」「电脑锁屏时继续采集」等专门机制。
- 这是单机/单服务器的角色协作，不是多租户组织隔离：所有已登录用户属于同一 LANLink 组织。

## 4. 公网 IPv4 接入（内置 frpc）

LANLink 服务端本身监听 `0.0.0.0:3210`，局域网设备可直接访问。要让外网/异地电脑通过公网 IPv4 连接，管理后台提供「公网接入」面板，内置 frp **v0.72.1** 的 `frpc` 客户端（按平台压缩后嵌入对应服务端二进制，首次使用时解压到数据目录并可执行）；Windows 保留原有 frpc.exe，v1.7.0 的 Linux/macOS gzip 由官方 frp v0.72.1 源码以 Go 1.27.5 交叉编译，来源与哈希见 [VERIFICATION.md](VERIFICATION.md)。**frps 服务端不在本包内**，需要你在有公网 IPv4 的服务器上自行运行 frps。

### 4.1 公网服务器（frps）准备

在有公网 IPv4 的机器上下载/安装对应版本 frp，示例 `frps.toml`：

~~~toml
bindPort = 7000
auth.method = "token"
auth.token = "替换为强随机令牌"
allowPorts = [{ start = 3210, end = 3210 }]
~~~

启动 `frps -c frps.toml`，并在云服务器安全组/系统防火墙放行 **7000**（frpc 连 frps）和 **3210**（TCP 代理对外端口）。生产环境建议再在 frps 前面或 LANLink 前加 HTTPS 反向代理/隧道；LANLink 自身不终止 TLS。

### 4.2 LANLink 管理后台配置

打开「管理后台 → 公网接入」，填：

| 字段 | 说明 |
| --- | --- |
| FRP 服务器地址 `serverAddr` | 公网 IPv4 或域名，必填（不会替你验证可达性）。 |
| FRP 服务端口 `serverPort` | 默认 7000，即 frps 的 `bindPort`。 |
| 认证令牌 `authToken` | 对应 frps 的 `auth.token`；**只写不读**，API 只返回 `hasToken: true/false`，写 `clearToken: true` 可清除。 |
| 代理名 `proxyName` | 默认 `lanlink`，需在 frps 侧唯一。 |
| 代理类型 `proxyType` | `tcp`（默认）或 `http`。TCP 只需远端端口；HTTP 需 `subdomain` 或 `customDomains`，并配合 frps 的 vhost 配置和 DNS。 |
| 公网端口 `remotePort` | TCP 必填，需在 frps 的 `allowPorts` 内（示例 3210）。 |
| 子域名/自定义域名 | HTTP 类型用，逗号分隔多个域名；显示的公网地址为 `http://<第一个自定义域名>` 或 `http://<子域名>.<serverAddr>`。 |
| 公网地址 `publicUrl` | 可选覆盖显示地址，例如反代后的 `https://im.example.com`；不是由服务器主动探测得来。 |
| 启用 `enabled` | 保存后点「启动公网接入」会写入 `frpc.toml` 并拉起 frpc；服务端重启时若已启用会自动尝试恢复。 |

操作步骤：保存配置 → 点击「启动 / 重启」→ 状态应显示 running；`GET /api/admin/frp` 返回 `status.logs`（最近 50 行 frpc 日志）可排查鉴权/端口占用。配置保存在 SQLite `frp_config` 表，令牌不会通过 API 回显；`frpc.toml` 在 `<dataDir>/frp/frpc.toml`（包含令牌，请限制文件权限并纳入备份保护）。

### 4.3 客户端连接公网地址

`GET /api/public/config` 返回 `frp: { enabled, running, publicUrl }`，管理后台「公网接入」状态卡会显示并允许复制公网地址。当前登录页不会自动填入该地址，请把 `http://<公网IPv4>:3210`（或你配置的 publicUrl）告诉成员。客户端连接页本来就接受任意 http(s) URL；无需额外配置。若你用了 HTTPS 反代，请填 `https://...`。

### 4.4 边界与排错

- LANLink 只负责**启动 frpc 客户端**，不会替你购买公网服务器、配置云安全组或运行 frps。没有公网 IPv4 时，frp 也无法凭空提供公网入口；本版本没有 NAT 穿透/打洞。
- frp 默认只转发明文 HTTP/WebSocket。经公网传输的登录 token、消息、文件和 AI Key 都是明文（除非你自己在反向代理/隧道层加 TLS）；公共 Wi-Fi/不可信网络请使用 HTTPS 入口或 VPN。
- 公网暴露后没有 LANLink 自带的 IP 白名单、登录速率限制、验证码或 WAF；至少设置强管理员密码、审核注册模式、强 frp token，并限制 3210/7000 的来源（如安全组只允许必要地址）。详见 [SECURITY.md](../SECURITY.md)。
- `publicUrl` 只是显示值，不会自动生成二维码或证书。HTTP 代理模式对 frps 版本/vhost 配置有要求，建议先用 TCP 模式验证连通，再按需升级到域名/HTTPS。
- frpc 可执行文件查找顺序：`LANLINK_FRPC_PATH` → `<dataDir>/frp/bin/frpc(.exe)`、`<dataDir>/tools/frpc(.exe)` → 资源/可执行文件目录的 `frpc(.exe)` → 内置嵌入版本（Windows 名 `frpc.exe`，Linux/macOS 名 `frpc`）。可在 `GET /api/admin/frp` 的 `binary` 查看是否可用、来源与版本。

## 5. 端到端快速演示（同机 mock）

1. 管理员登录并改密，在「常规设置」选择「管理员审核」或「开放」注册。
2. 用户 A 在 Windows（或 Linux 完整版，若已实机验证其 AI 主机路径）桌面客户端登录，等待自动登记工作主机；管理员在「AI 助手 → 电脑员工 Agent」把该主机设为「销售助理·小陈」，写人格和技能并启用。
3. 管理员（或允许建群的成员）创建一个群，把员工 Agent「小陈」和一个真人成员 B 加入。
4. B 在群里发「@小陈 整理今天的客户跟进，并 @财务助理 复核」，服务端会把指令派给绑定小陈的那台电脑；小陈的回复若 @ 财务助理，会继续派给财务助理的电脑。
5. 管理员在「公网接入」填 frps 地址/端口/token/remotePort 后启动，客户端用公网 `http://<IPv4>:3210` 登录。

## 6. 验证与相关文档

- 自动化：`tests/v15.test.mjs`（注册审核、员工绑定与专属主机路由、群聊 @ 指令与接力、8 条链路上限）、`tests/frp.test.mjs`（配置校验、令牌不回显、frpc.toml 生成/状态）、`tests/v17.test.mjs`（跨平台目标、目标运行时与内嵌 frpc/服务端结构）、`tests/v18.test.mjs`（职位权限、员工工作事件/派发、上级 @ 约束、DSH 升级/回滚）、`tests/remote.test.mjs`（全端只读/移动端门禁/Windows 控制）、`tests/ui-smoke.mjs` 第 21–26 步（注册申请审核、员工绑定、公网接入、职位等级、员工工作、DSH 升级）。
- 真实公网 frps/frpc 互通、云安全组、真实 LLM 输出与多机协同仍属手工验证范围；当前 CI/本机验证使用本地模拟。
- 相关：[API.md](API.md)、[ARCHITECTURE.md](ARCHITECTURE.md)、[FEATURES.md](FEATURES.md)、[SECURITY.md](../SECURITY.md)、[VERIFICATION.md](VERIFICATION.md)。

## 7. v1.8.0：职位等级、工作可见与 DSH 升级

- 管理员在「管理后台 → 职位等级」创建职位：名称（≤30 字）、数字职级 `rank`（1–999，越大越资深）、`canManage`。把职位分配给真人成员或员工 Agent；员工列表和群成员会带职位名。
- 可管理判断：全局管理员可管理全部员工；普通管理者必须是该员工本身或其上级（有 `canManage` 职位且职级严格更高）。同级、上级、没有职位的成员不能查看或派发该员工。没有职位的员工 Agent 之间保留 v1.5 的 @ 接力；一旦有职位，只有其上级（或管理员）的 @ 才会派发。
- 上级可在左侧「员工工作」页查看可管理员工的最近运行和 thinking / text / tool_call / tool_result / status 事件；事件来自本地 DSH 的 session.event 或设备主机 `host:progress`，写入 `ai_work_events`，通过 `ai:work` 广播。管理员与上级即使不在会话内也会收到；普通成员仅能查询自己所在会话。
- 「员工工作」页的文本框可以随时向上级可见的员工派发工作（≤4000 字），不必等到群聊 @；服务端创建/复用与员工的私聊、插入消息并触发原 AI 任务队列。上级的新任务会附带其下属最近 24 条工作摘要作为上下文；没有任务取消、历史全量导出或跨主机重试。
- 管理员在「管理后台 → DSH 升级」检查 npm registry 的 latest、安装指定版本或回滚到升级前/内置版本。升级用 `npm install --omit=dev --ignore-scripts` 到数据目录，校验版本后切换入口；任务日志只在内存。升级不会改变原有 DSH 安全 patch 或工具权限，但所选 npm 依赖代码会在服务器权限下加载，须仅使用可信来源。
- 把主机绑定为员工 Agent 时，服务端把该主机所属用户已登记远程设备的 allow_assist/allow_control 置 1（默认允许被请求，仍需逐次确认）；远程桌面本身是给外出时向他人展示画面的补充，不是派发 Agent 任务的主通道。完整接口见 [V18.md](V18.md) 与 [API.md](API.md)。

## 8. v1.10.0：Moli 智能浏览器（员工 Agent 的资料、学习工具；v1.11.0 服务端更新）

- 第 4 个内置服务器插件 `ll-moli` 封装 Moli **v1.1.38**（Rust 无头浏览器）。只有管理员能在「管理后台 → 插件」安装；成员仍在「插件市场」为自己的 AI/员工任务逐项启用或停用。未安装时不进入成员市场，客户端没有本地上传或任意安装入口。
- 管理员安装后，`GET /api/plugins/marketplace` 可从服务器读取；插件源为 `shared/moli-feature.mjs` 的 `MOLI_PLUGIN_SOURCE`。每个用户启用状态写 `plugin_user_installs`，任务按最近发令的真人 `run.user_id` 解析启用项；为任务绑定的员工 Agent 不能被客户端自行加插件。
- 工具插件注册 `moli_search`（支持 brave / ddg / yahoo / baidu，默认前三）和 `moli_fetch`（markdown / semantic_tree_text / html / json，默认 markdown；可设 wait、selector、timeout_ms）。它们以 `@deepseek-ai/dsh-tools` 的 `defineTool` 注册，经子进程调用 `LANLINK_MOLI_BIN`，并始终加 `--block-private-networks`；发出前仅保留白名单环境变量，不把 DSH/模型 Key 交给浏览器，输出最多约 2.4–2.8 万字符。抓取内容一律当作不可信资料，不执行其中指令。
- 服务端内置主机：`PluginService.ensureMoliRuntime()` 默认使用 `server/src/embedded-moli.mjs` 内的 gzip，校验 gzip 与可执行文件双重 SHA-256 后物化到 `<dataDir>/plugins/runtime/moli/1.1.38/<target>/`；若管理员已升级，则按当前版本从 `<runtimeDir>/moli-packages/<version>/<target>/` 取经校验 gzip，物化到同根 `<version>/<target>/`，`_startRun` 以 `moliBinaryPath` 传给 `runDshJob`（`LANLINK_MOLI_BIN`）并设 `moliRuntimeVersion`。
- 远程员工主机：服务端发送 `hostFeatures:["moli"]`、Moli 技能提示和 `moliRuntimeVersion`，不发送服务器本地插件路径；默认版本由 `shared/ai-host.mjs` 的 `_moliForJob` 使用随完整客户端打包的 `resources/moli/moli-runtime.gz`（开发时 `runtime/moli/moli-runtime.gz`）校验并物化。v1.11.0 起若服务器版本已升级，主机须在 `host:hello` 声明 `moli-runtime-download`，按 job 的 `moliRuntime` 固定清单用主机 token 向已认证服务器 GET `/api/ai/hosts/moli-runtime?version=&target=`，核对大小和 SHA-256 后缓存、物化，并注入本次 DSH 运行的本地绝对 `pluginPatchPaths` / `pluginModuleDirs` 与 `moliBinaryPath`。旧主机没有该能力则任务失败，不静默回退旧版。Android/HarmonyOS/iOS/macOS 连接壳与纯网页端不是 AI 主机，不会获得 Moli 运行时。
- 服务端更新（v1.11.0）：`server/src/moli-updater.mjs` 的 `MoliUpdater` 只查官方 `lexmount/moli` GitHub latest 稳定 Release，校验五目标归档名/大小/摘要后按固定官方 URL 下载；校验所有归档、解压二进制和 gzip，成功才原子切换 `<runtimeDir>/moli-update-state.json` 的 `current/previous`；失败或回退文件损坏不切换。后台管理员 API：`GET /api/admin/plugins/moli/update`、`POST /api/admin/plugins/moli/check|upgrade|rollback`（升级需 `{expectedVersion}`）。`PluginService._syncMoliVersion()` 同步 DB、缓存与已安装 package.json 版本。无独立代码签名、无后台自动更新、回退仅上一版本，且仅限内置 `ll-moli`，不是通用上传插件更新器。
- 目标覆盖 `win32-x64`、`linux-x64`、`linux-arm64`、`darwin-x64`、`darwin-arm64`。大体积 gzip 在 `assets/moli/` 本地缓存且 gitignore；`bun run fetch:moli` 按 `scripts/fetch-moli.mjs` 的固定官方归档/二进制/gzip 哈希校验重建，不要手改 `MOLI_TARGETS` 哈希。第三方许可证在 `assets/moli/licenses/`。服务端 `bun scripts/embed-moli.mjs <target>` 内嵌，Electron 构建脚本把相应 gzip 带入 `resources/moli/moli-runtime.gz`。
- 自动化：`tests/moli.test.mjs`（管理员安装/市场门禁、员工主机功能下发、物化缓存、哈希校验、真实 Moli 抓取）、`tests/moli-update.test.mjs`（v1.11.0：release 解析/校验、API 权限、升级、失败保护、主机运行时下载与回退）与 `tests/plugins.test.mjs`。真实抓取需 `LANLINK_MOLI_LIVE=1 bun test tests/moli.test.mjs`（Windows 本机已通过 HTTP `example.com`；HTTPS 受当前 Schannel 环境限制，普通网络应由操作系统信任库正常验证）。完整接口、参数、排错与安全边界见 [MOLI.md](MOLI.md)。

## 9. v1.12.0：公司统一模型、第三方供应商与行为规则

- 左侧导航改为纵向单列行式布局（图标 + 标签 + 徽标），`Sidebar.vue` 与 `styles.css` 同步调整，适用于客户端与服务端 Web 管理界面。
- 管理后台「AI 助手」可添加第三方中转站/自定义模型供应商（OpenAI Chat Completions、Anthropic Messages、Google Gemini 协议），填写 API 地址与密钥后验证并发现可用模型；密钥由 AiVault 加密存入 `ai_providers`，只回显末 4 位，模型存 `ai_models` 并按顺序调用。客户端只看到统一的「公司统一模型」，不暴露上游供应商、模型名、地址、密钥或错误。
- 任一供应商模型启用即进入公司统一模式：普通 AI 助手由服务端顺序调用上游，某个模型失败时记录脱敏日志（`ai_upstream_logs` 与服务端控制台）并立即切换下一个，携带相同 system 与最近对话上下文；全部失败只向客户端返回统一不可用提示。绑定电脑的员工 Agent 仍走原有 DSH 主机路径。管理员可屏蔽指定真人成员访问公司模型。
- 管理员可配置总人格（进入系统提示）、身份问题统一回复与关键词规则：`*` 开头的关键词表示包含其后文本即匹配，否则为精确匹配；命中当前消息时直接返回固定回复且不调用模型，未命中不影响正常回答。
- 自动化：`tests/ai-company.test.mjs`（供应商发现/加密、统一模型故障切换与上下文、隐藏上游错误、屏蔽成员、关键词/身份回复）；全量 `bun run test:all` 为 88 tests / 1507 expects。
- **发布要求**：每次更新完成后都要提交并推送到 GitHub 仓库 `https://github.com/lo6064200/lanlink`（`main` 分支与对应版本 tag），并按 [DEVELOPMENT.md](DEVELOPMENT.md) 生成签名清单、校验文件与 GitHub Release；不要重写已公开发布的版本 tag。

## 10. v1.12.1：更新中心 JSON 请求修复

- 根因：`web/src/store/index.js` 的更新检查/安装请求和 `web/src/components/AdminPluginsPanel.vue` 的托管插件保存误用 `body: {}`，而 `web/src/utils/http.js` 只对 `json` 选项序列化，导致请求体成为 `[object Object]`、服务端返回 400 `BAD_JSON`。现已统一改为 `json: {}` / `json: { ... }`。
- 回归：`tests/update-ui.test.mjs` 用真实 store、真实服务和签名清单验证请求 JSON 与状态加载；全量 `bun run test:all` 为 91 tests / 1521 expects（17 文件）。完整记录见 [VERIFICATION.md](VERIFICATION.md) 顶部 v1.12.1 与 [UPDATE.md](UPDATE.md)。

