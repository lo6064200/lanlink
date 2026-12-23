# DeepSeek Harness（DSH）AI 助手集成

本文说明 LANLink v1.1.0 中 AI 助手的使用、部署、数据流与安全边界。AI 助手基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 SDK Runtime，是一个可选能力：不配置 DSH 与 API Key 时，原有聊天功能完全不受影响。

## 能做什么

- **管理员创建多个 AI 助手**：每位助手有名称、职责说明、人格提示词（Persona）、开场白，可单独启用 / 停用。人格提示词会成为 DSH 的系统提示词，因此不同助手可以用不同身份和规则工作。
- **公司统一发 Key，也允许自带 Key（BYOK）**：管理员可保存一个公司 API Key 供成员使用；开启个人 Key 开关后，每个成员也可以保存自己的 Key，并选择优先使用公司 Key 还是个人 Key。Key 不会明文回显给任何页面。
- **对话记录保存在服务器**：AI 与用户的每轮文字消息和运行状态都在 SQLite 中。同一账号换浏览器、换电脑或重新登录后，仍能看到原来的助手和对话，并接着聊。
- **可选设备工作主机**：默认可以由服务器内置的 DSH 运行时执行；也可以在已登录的 Electron 客户端登记一台“AI 工作主机”，由那台电脑运行 DSH。切换设备后，回复仍写回服务器上的同一会话。
- **可观察的运行状态**：聊天Header显示“等待 AI 工作主机… / AI 正在思考… / 上次运行失败”；失败原因以系统消息或错误提示展示。

## 用户怎么用

1. 用 v1.1.0 或之后的客户端登录，左侧导航打开 **AI 助手**。
2. 管理员启用功能并至少配置一种可用 Key 后，页面会列出已启用的助手卡片。点击 **开始对话**，就会与这位助手建立一对一的普通私聊会话；以后也能从会话列表直接进入。
3. 在 **我的 API Key** 区：
   - 查看公司 Key 是否已配置（只显示“尾号 ****”之类提示，不显示完整 Key）；
   - 保存 / 清除自己的 DeepSeek API Key；
   - 选择“优先使用公司 Key”或“优先使用公司 Key 还是个人 Key 的回退顺序”。若优先的那一种找不到，会自动使用另一种；个人 Key 必须由管理员允许。
4. 在 **AI 工作主机** 区选择“自动选择 / 服务器内置主机 / 已登记的设备”。选择某台设备后，该设备离线时任务会留在队列中等待，不会擅自换到其他主机；自动选择会先用在线的已登记设备，其次用服务器主机。
5. 在聊天框发送文字问题。AI 只回复纯文本；运行完成后回复会像普通消息一样出现在历史里，并实时推给所有已登录设备。

### 换设备继续

- 登录任意设备，AI 会话在会话列表中；所有助手可见，历史消息由服务器提供。
- DSH 自身的会话（session）是主机本地的 JSONL 存储：同一台主机且会话仍存在时，DSH 会 resume 同一会话；**切换到另一台主机、DSH 会话缺失或已过期时，会自动创建新 DSH 会话，并把本对话此前最近 24 条未撤回文字消息（最多 16000 字符）作为历史前缀一并发送**。因此人格和上下文可以接续，但跨主机的上下文窗口不等同于完整重放。
- 运行中不要退出执行它的主机账号。退出、退出其他设备、封禁、管理员重置密码会断开该用户的设备主机连接（WebSocket 关闭码 4002）；正在执行的任务会标记失败并提示，重新登录后可在 AI 页面点“恢复连接”。
- 设备主机已登记但本机未登录时，主机不会作为在线主机出现。

## 管理员配置

管理员登录 → 管理后台 → **AI 助手**。这里有“AI 引擎与运行”“公司 API Key”“AI 助手与人格”三块。

### 1. 引擎设置

| 设置 | 默认 | 说明 |
| --- | --- | --- |
| 启用 AI 助手功能 | 开 | 关闭后所有成员都看不到新回复；已有历史保留；给 AI 的新文字会收到“管理员已停用 AI 助手功能”的系统提示 |
| 允许成员使用个人 API Key | 开 | 关闭后成员不能再保存或使用个人 Key，仅能使用公司 Key |
| Provider | `deepseek-official` | 传给 DSH `initialize` 的 provider |
| 模型 | `deepseek-v4-flash` | 传给 DSH 的模型名；应与所配 Key / 网关支持的模型一致 |
| Base URL | 空 | 空使用 DeepSeek 官方地址；填写时作为 `DEEPSEEK_BASE_URL` 传入 DSH，兼容网关需支持 DSH 的 DeepSeek 协议 |
| 服务器内置 DSH 命令 / 入口 / Profile | `dsh` / 空 / `sdk-minimal` | 服务器主机如何启动 DSH，见下一节 |

所有设置通过管理接口写入并立即广播 `ai:update`；API Key 只会出现“已设置 / 未设置 + 后四位提示”的状态。

### 2. 安装服务器内置 DSH 运行时（可选）

AI 引擎**不打包在 LANLink exe 里**，需要运行 DSH 的机器自行安装 Node.js 与 `@deepseek-ai/dsh`：

1. 在服务器（或要做工作主机的电脑）安装 Node.js；当前 DSH 0.3.0-rc.4 要求 Node `^24.22.3` 或 `>=26.13.1`，本次验证使用 26.13.1。
2. 安装并检查 DSH：

   ```powershell
   npm install -g @deepseek-ai/dsh@0.3.0-rc.4
   dsh --version
   ```

3. 在管理后台“服务器内置 DSH 命令”填 `dsh`，Profile 保持 `sdk-minimal`。如果服务器进程的 PATH 找不到 npm 全局命令，可把“DSH 命令”填为 Node 可执行文件绝对路径（如 `C:/Program Files/nodejs/node.exe`），并在“DSH 入口”填 `node_modules/@deepseek-ai/dsh/lib/bin.js` 的绝对路径。
4. 保存设置并配置公司 Key（下文）。服务器内置主机是否可选还由“DSH 命令”是否为空决定。

LANLink 会在服务器数据目录下为每个用户创建独立 `ai/homes/<userId>/` 作为 `DSH_HOME`（DSH 会话 JSONL 存在这里），并为每个会话创建 `ai/workspaces/<userId>/<conversationId>/` 作为工作目录；每次运行的 API Key 只通过子进程环境变量 `DEEPSEEK_API_KEY` 传递，不写入命令行。

### 3. 员工电脑作为 AI 工作主机

服务器不必安装 DSH：在成员的 Windows 桌面客户端（Electron）中打开“AI 助手”→“AI 工作主机”，点击 **登记此设备为 AI 工作主机**。服务器返回一次性显示的主机 token，客户端把它保存在 Electron `userData/ai-hosts.json`，之后自动连接 `/api/ai/hosts/ws?token=…`。

- 该设备也必须能运行 DSH，并可在“本机 DSH 运行时设置”里填写该机器的命令 / 入口；本机设置优先于服务器下发的命令。
- 同一账号最多登记 20 台主机。主机一次只执行一个任务，同一会话串行；不同会话可以在不同主机并行。
- 只有 Electron 客户端能登记设备主机；普通浏览器可以看到/选择已有的主机，但不能把浏览器登记成主机。
- 主机可在 AI 页面暂停、恢复、移除；移除会断开连接并清空该用户的默认主机选择。

### 4. 公司 API Key

在“公司 API Key”输入框保存，或点击清除。**Key 规则：8–512 个字符，不能包含空白。** 保存后成员即可使用公司 Key。

- 服务器使用 **AES-256-GCM** 加密保存 Key；加密主密钥来自环境变量 `LANLINK_AI_SECRET`（存在时以其 SHA-256 作密钥），否则在数据目录生成 `ai-master.key`。**请把 `ai-master.key` 与 `lanlink.db` 一起备份**；丢失主密钥不会丢聊天记录，但所有已存 Key 都要重新录入。
- 修改 / 更换 `LANLINK_AI_SECRET` 会让旧密文无法解密，需要在后台重新保存 Key。不要把主密钥提交 Git 或发给成员。
- 页面只显示 Key 末四位提示，不提供任何取回完整 Key 的 API。

### 5. 创建 AI 助手与人格

点击 **新建 AI 助手**：名称（必填）、职责描述、**人格提示词（Persona，必填，最多 8000 字符）**、开场白（可选）、是否启用。保存后可立即在用户的 AI 页面看到。

- 人格提示词会成为 DSH 的 `DSH_SYSTEM_PROMPT`，系统还会附加身份说明（助手名字与职责）。它是“系统提示词”，不是独立的安全沙箱，管理员仍应只填入可信文本。
- 编辑人格只影响之后的回复，不改历史；停用助手后历史仍保留，成员不能再开始它的新对话。
- 每位助手内部是一个 `users.is_agent=1` 的影子账号，用于复用私聊、消息、已读和未读机制。影子账号不能用密码登录，不出现在通讯录、好友候选、管理员员工列表与建群候选里。
- **AI 只能在成员与该助手的 1:1 私聊中工作**；不支持把 AI 拉入群、@AI、AI 与 AI 互聊，也不支持在 AI 私聊中发图片/文件/语音/视频（发送后系统提示“目前仅支持文本消息”）。通话按钮对助手隐藏。

## 一次请求的执行流程

1. 用户给 AI 影子账号发文字。消息先按普通消息记入 `messages`；`AiService.onUserMessage` 判断这是不是与某个已启用助手的私聊。
2. 写入一条 `ai_runs` 任务（`queued`），通过 WebSocket `ai:run` 告诉会话参与者。非文字、功能停用或缺 Key 时不会调用模型，而是插入系统消息说明。
3. 调度器选择主机：指定的设备主机在线且空闲 → 用它；指定 `server` → 用服务器主机；「自动」→ 按最近在线的设备主机优先，其次服务器主机。选定后状态 `running`，会话级与主机级各最多同时一个任务，其余排队。
4. 服务器组装 job：当前提示词、助手人格/职责/名称、模型/provider/base URL、模型 Key（按偏好回退）、历史与续聊信息。通过已认证主机 WebSocket 发送 `host:run`，或在服务器上直接启动 DSH 子进程。
5. DSH 经 SDK JSON-RPC：`initialize` →（可选）`session/resume` → `session/prompt` → `session/wait`，收集 `session.event` 中该 session 的 assistant 文本和结束原因 → 优雅 `shutdown`。运行超时约 10 分钟后由 LANLink 判失败并终止主机上的子进程。
6. 成功后把回复作为助手影子账号发送的普通文本消息写入 `messages`，更新 `ai_sessions`（记住 DSH session ID 与主机 ID）和 `ai_runs.status=done`，广播 `message:new` 与 `ai:run`。失败时 `status=failed`，插入一条 `⚠️ AI 助手运行失败：…` 的系统消息。
7. 服务重启：未完成任务会被标记失败，防止永远停在 queued / running；新消息仍可通过新的运行继续。

### 数据表（由 `server/src/db.mjs` 建立）

| 表 | 作用 |
| --- | --- |
| `ai_agents` | 助手配置：关联 `user_id`、name、description、persona、greeting、enabled、created_by |
| `ai_credentials` | `user_id=0` 存公司 Key 密文/提示、其他存用户个人 Key 密文/提示与 prefer（company/personal）；不存明文 |
| `ai_sessions` | 每个会话对应的 DSH session id、agent_id、user_id、host_id、时间 |
| `ai_runs` | 每次运行的状态、提示消息 id、host_id、detail、error、起止时间 |
| `ai_hosts` | 设备主机 id、名称、所属用户、token 的 SHA-256、平台/版本、last_seen_at；明文 token 只在登记响应出现一次 |
| `ai_user_prefs` | 用户选择的主机 id（空为自动） |
| `settings` 新键 | `ai_enabled`、`ai_model`、`ai_provider`、`ai_dsh_command`、`ai_dsh_entry`、`ai_dsh_profile`、`ai_api_base_url`、`ai_allow_personal_keys` |
| `users.is_agent` | 1 表示 AI 影子账号 |

完整 REST/WS 契约见 [API.md](API.md#ai-助手-v110)；实现见 `server/src/ai-service.mjs`、`server/src/ai-vault.mjs`、`shared/dsh-proc.mjs` 与 `shared/ai-host.mjs`。

## 安全边界与已知限制

- **当前只启用“人格对话”，不开放工具执行**：DSH 的 `sdk-minimal` 配置原本带 shell / 文件工具。LANLink 传入的 patch 明确停用 `terminal-bash`、`terminal-pwsh`、`persistent-bash`、`persistent-pwsh`、`tool-fs`，同时禁用 DSH 的会话日志上传插件（`session-log-deepseek`、`plugin-package-inventory-deepseek`），并使用 `workspace-write` 沙箱的隔离 DSH_HOME/工作区。也就是说它不会替成员读文件、跑命令、上网或使用 MCP。这是一个**功能边界**，不要把它宣称为完整的 DSH 能力；未来开放工具前必须重新评估权限隔离。
- **API Key 的保护是“服务器上的静态加密”**：运行时会解密并通过进程环境传给 DSH；若选用员工设备主机，Key 会经已认证的局域网 WebSocket 的消息体下发给该主机，且现有部署默认是明文 HTTP/WS。请只在可信私有局域网使用，别把端口暴露到公网；高敏公司可以关闭个人 Key 并分批轮换公司 Key。
- **管理员是信任根**：能改人格、看到所有会话、配置 Key；没有针对 AI 对话的独立审计/合规日志或按部门隔离。当前任意已登录用户都可以使用已配置的公司 Key；没有每用户额度、计费、速率限制或成本统计。
- **只支持文字输入、非流式文本回复**：不能给 AI 发图片/语音/文件，不支持 AI 群聊、@、多个 AI 协作、工具调用、代码沙箱输出、网页搜索、按次取消或查看 token 用量。
- **DSH 运行时需要另装**：不随 LANLink exe 分发；`dshEntry` / Node 路径填错会运行失败。默认仅验证了 `sdk-minimal` profile 与 DSH 0.3.0-rc.4；升级 DSH 可能改变协议或 profile。
- **设备主机的状态依赖登录**：主机连接与运行队列在服务进程内存中；服务器重启后未完成任务标失败、设备需要重新连接。主机离线时任务排队等待，手动指定的主机不会自动回退到了另一台（可改回“自动选择”）。
- **跨主机上下文有限**：只有同名主机的 DSH JSONL 可以原生续聊；换了主机后会用最近 24 条文字消息（最多 16000 字符）重新播种，而不是完整历史重放，之前的工具状态/推理上下文不保留（当前也无工具）。
- **验证范围**：自动化测试覆盖了 AI 管理/权限/Key 不回显/队列/设备主机发来回复/跨设备历史恢复；没有用真实可用的 DeepSeek API Key 跑真实模型回答，也没有真实 Electron 窗口的多机 WebRTC 测试。细节见 [VERIFICATION.md](VERIFICATION.md)。

## 常见问题

| 现象 | 检查 |
| --- | --- |
| 一直“等待 AI 工作主机” | 看 AI 助手页主机列表是否在线；手动指定的主机是否已登录并连接；服务器内置的 DSH 命令是否配置；是否同一用户已有任务在跑 |
| “尚未配置可用的 AI 密钥” | 管理员保存公司 Key，或开启个人 Key 后自己保存；检查个人 Key 格式（8–512 字符、无空白） |
| “AI 调用失败：Authentication Fails…” | Key 错误 / 已撤销 / 余额或配额不足；换有效 Key 重试；兼容网关要选对 Base URL 与模型 |
| 服务器主机报 DSH 找不到 | 用运行 exe 的同一环境执行 `dsh --version`；改为绝对 Node 路径 + `lib/bin.js` 入口；服务器需要 Node 24.22.3+ 或 26.13.1+ |
| 设备主机显示“已暂停” | 账号被登出或会话被撤销；重新登录后在 AI 页面点“恢复连接”，或重新登记 |
| 换电脑后 AI 忘了更早的上下文 | 新主机只有最近 24 条文字消息做前缀，这是设计边界；确认选中主机仍在线，继续发一条消息即可 |
| 群里找不到 AI、通讯录搜不到 | AI 只在「AI 助手」页出现，只支持 1:1 私聊；不会出现在员工目录或群成员候选 |

## 相关文件

- `server/src/ai-service.mjs`：助手/Key/主机/队列与运行状态机
- `server/src/ai-vault.mjs`：AES-256-GCM 静态加密与掩码提示
- `shared/dsh-proc.mjs`：DSH SDK JSON-RPC 子进程适配与工具禁用 patch
- `shared/ai-host.mjs`：Electron 设备主机管理器（重连、串行执行、日志脱敏）
- `client/main.cjs`、`client/preload.cjs`、`web/src/components/AiView.vue`、`web/src/components/AdminAiPanel.vue`
- 测试：`tests/ai.test.mjs`、`tests/ai-host.test.mjs`、`tests/ui-smoke.mjs`（步骤 11–13）

DeepSeek Harness 项目：<https://github.com/deepseek-ai/deepseek-harness>。LANLink 只通过其 npm SDK Runtime 调用，不复制也不修改 DSH 源码。
