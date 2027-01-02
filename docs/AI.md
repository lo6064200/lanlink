# DeepSeek Harness（DSH）AI 助手集成

本文说明 LANLink 的 AI 助手（v1.2.0 起内置 DSH；v1.3.0 加入服务端插件；v1.10.0 加入 Moli 智能浏览器；v1.11.0 支持其服务端官方更新；**v1.12.0 新增公司统一模型、第三方中转站供应商与总人格/关键词规则**）：如何内置运行 DSH、配置人格与 API Key、让 Agent 看图 / 联网检索 / 深度思考，以及设备工作主机与安全边界。AI 助手基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 SDK Runtime。**从 v1.2.0 起 DSH 与 Node 运行时随服务端 exe 和桌面客户端一起分发，不需要管理员或用户另装 Node 或 `dsh`。** 不配置 API Key 时，原有即时通讯功能完全不受影响。

## v1.12.0：公司统一模型、第三方供应商与行为规则

### 1. 服务端第三方供应商与自定义模型 API

管理员在「管理后台 → AI 助手」顶部「公司统一模型与供应商」中添加第三方中转站或自建网关。表单字段：Provider ID（小写字母开头的 2–64 位标识，如 `acme-gateway`）、显示名称、API 协议、API 地址、API 密钥。支持三种协议：

| 协议 | 模型发现 | 对话调用 |
| --- | --- | --- |
| OpenAI Chat Completions（`openai`） | `GET {base}/models`，`Authorization: Bearer <key>` | `POST {base}/chat/completions` |
| Anthropic Messages（`anthropic`） | `GET {base}/models?limit=1000`，`x-api-key` + `anthropic-version: 2023-06-01` | `POST {base}/messages`（`max_tokens: 4096`） |
| Google Gemini（`gemini`） | `GET {base}/models?pageSize=1000&key=<key>` | `POST {base}/models/{model}:generateContent?key=<key>` |

- **API 地址**只接受 `http(s)`；裸域名会自动补默认版本路径（OpenAI/Anthropic 补 `/v1`，Gemini 补 `/v1beta`），填写完整路径（如 `.../v1` 或 `.../chat/completions`）时会剥离常见后缀后复用，不重复拼接。
- 点击「验证并获取可用模型」后，服务端用当前地址和密钥调用模型列表接口；**验证成功才能创建或保存供应商**。新建时可勾选要启用的模型（不勾选则采用全部发现模型），之后也可随时通过「管理模型 → 获取可用模型」追加。每个模型可单独启用/停用、删除；「模型调用顺序」用上移/下移调整，编号越小越先尝试。
- 供应商密钥使用 `AiVault`（AES-256-GCM，主密钥在数据目录 `ai-master.key` 或 `LANLINK_AI_SECRET`）加密存入 `ai_providers.api_key_enc`，页面和 API 只返回 `hasKey` 与末 4 位提示，不返回明文。验证/调用失败的错误文本会把密钥及 URL 编码形式替换为 `***`。
- **存在任一启用的供应商模型时进入公司统一模式**：所有普通 AI 助手由服务端统一调用所选供应商，不再向设备工作主机下发模型 Key，也不使用旧 DSH 单 Key 配置。客户端 `GET /api/ai/status` 只返回 `companyModel: { active, name: "公司统一模型", ready, blocked }`，`model`/`provider` 均为 `company`；AI 页面隐藏「我的 API Key」等上游配置，用户看不到供应商名称、协议、地址、模型名或上游错误。
- **屏蔽指定会员**：管理员在「总人格与关键词规则」卡片勾选不能访问公司 API 模型的真人成员。被屏蔽成员的 `companyModel.blocked=true`、`ready=false`，发送消息只收到「管理员已限制你使用公司 API 模型，请联系管理员」，不会请求上游。解除勾选后立即恢复。屏蔽只针对公司统一模型：统一模式启用期间普通 AI 对话全部走公司模型，被屏蔽成员不会回退到个人 Key；个人 Key 只在未启用统一模型的旧 DSH 路径中按原策略使用。
- **自动容错切换**：按模型调用顺序逐个尝试，遇到网络错误、超时、非 2xx（包括 400/401/429/5xx 等）或空响应时立即切换下一个模型，并携带同一份完整 system 提示和对话上下文重新提问；成功即返回。客户端只看到正常回答；全部失败时只显示「公司统一模型暂时不可用，请稍后重试」。每次上游失败都写入服务端 `ai_upstream_logs` 表并在服务端控制台输出 `[LANLink ai] 上游模型错误 …`（含 run、provider、model、protocol、HTTP 状态与脱敏后的错误摘要，密钥已脱敏），管理员可在供应商卡片下方「上游错误日志」查看最近 100 条。
- **上下文携带**：服务端从会话消息中取当前提问之前最近 24 条未撤回文本消息（每条最多 4000 字、总长最多 16000 字）作为 `system + 多轮 user/assistant` 发给上游；会过滤「⚠️ AI 助手运行失败」系统消息，群聊带发送者昵称。图片随当前提问以各协议的图片块格式发送（OpenAI data URL、Anthropic base64、Gemini inlineData）。

### 2. 总人格、身份回复与关键词固定回复

同一张「总人格与关键词规则」卡片（`PUT /api/admin/ai/settings`）包含：

- **总人格** `globalPersona`（≤8000 字）：作为「【公司统一设定】」放在每次上游调用的 system 最前面；在旧 DSH 路径中也拼入 `job.persona`。
- **身份问题统一回复** `identityReply`（≤4000 字）：当用户询问“你是谁 / 叫什么 / 是哪位 / 介绍一下你自己”等整句身份问题时，直接回复该固定内容，不调用模型。仅匹配整句身份问题，其他包含“你”的普通问题不会触发。
- **关键词规则** `keywordRules`（最多 200 条，每条 `{ keyword, reply, enabled }`）：按列表顺序匹配启用的规则；`keyword` 以 `*` 开头表示**包含**其后的文本（如 `*发票` 匹配“请问发票怎么开”），否则为整词精确匹配；匹配不区分大小写并去除首尾空白。命中后直接回复 `reply`，不请求上游；未命中（包括上下文无关的提问）不影响正常模型回答。规则可逐条启用/停用或删除；缺少关键词/回复或以 `*` 开头但内容为空白的规则会被忽略。
- 固定回复优先于模型调用，也适用于员工 Agent 的私聊/群聊（命中时不派发电脑主机），但仍作为助手回复保存在会话历史中。

### 3. 客户端界面

- 左侧主导航改为**纵向单列**图标+文字行，每个入口占一整行，徽标和更新提示靠右排列，不再把九个入口挤成一横排；聊天会话列表仍在导航下方。
- 公司统一模式启用后，AI 工作台展示「公司统一模型」状态卡（可用/已被管理员限制/正在准备），不再展示或允许配置个人 Key、供应商或具体模型；旧「我的 API Key」面板仅在未启用公司统一模型时保留。
- 管理后台新增供应商编辑弹窗（验证并获取模型、勾选模型）、模型管理弹窗（追加模型、已添加模型列表）、模型调用顺序列表、上游错误日志折叠面板与总人格/关键词/屏蔽成员卡片。

### 4. v1.12.0 安全与边界

- 上游模型调用由服务端发起，只接受管理员配置的 http/https 地址；不向普通成员暴露地址、模型名与错误详情。管理员仍可查看脱敏后的上游错误日志。
- 绑定电脑的**员工 Agent**仍走原有 DSH 主机路径（保留设备端 Moli/插件能力），不使用公司统一上游模型；其系统提示同样拼入 `globalPersona`。固定回复对员工会话也先生效。
- 自动切换只对同一轮请求按顺序重试，不改变历史消息，不做跨轮负载均衡、重试退避或按模型限流；每次失败尝试都可能产生上游费用。没有逐用户 token 配额/计费。
- 三种协议只覆盖文本/图片对话与模型发现，不实现流式输出、工具调用（function calling）、推理参数透传或 embeddings；需要联网搜索/文件工具时仍应使用旧 DSH 路径或兼容网关的相应能力。
- 测试见 `tests/ai-company.test.mjs`（7 个用例/171 条断言，使用注入的 mock fetch，不访问真实中转站）。

## 能做什么（v1.2.0）

- **管理员创建多个 AI 助手**：每位助手有名称、职责说明、人格提示词（Persona）、开场白，可单独启用 / 停用。人格提示词会成为 DSH 的系统提示词，不同助手可以用不同身份和规则工作。
- **公司统一发 Key，也允许自带 Key（BYOK）**：管理员可保存一个公司 API Key 供成员使用；开启个人 Key 开关后，每个成员也可以保存自己的 Key，并选择优先使用公司 Key 还是个人 Key。Key 不会明文回显给任何页面。
- **对话记录保存在服务器**：AI 与用户的每轮消息和运行状态都在 SQLite 中。同一账号换浏览器、换电脑或重新登录后，仍能看到原来的助手和对话，并接着聊。
- **两种工作主机**：默认由**服务器内置 DSH** 执行；也可在已登录的 Electron 客户端登记“AI 工作主机”，由那台电脑执行。服务器与客户端自带同一个内置 DSH 运行时。
- **图片理解**：可直接向 AI 助手发送图片消息（PNG、JPEG、WebP、GIF，单次最多 4 张、单张 ≤12 MB；聊天编辑器一次附带一张图片，可配文字说明）。图片会作为 DSH image content block 发给模型，不是只把文件名告诉模型。
- **联网搜索与读取网页**：DSH 的 `web_search` 与 `web_fetch` 工具已启用。模型可以搜索网络资料、读取网页正文（最多 60 秒搜索超时），再结合人格与对话回答。
- **可调深度思考**：管理后台可设 `off` / `low` / `high` / `max`（默认 `high`）；非 `off` 时向 DSH 传入 `reasoningEffort`，模型请求会带 thinking 与 effort 配置。
- **可观察的运行状态**：聊天页显示 AI 助手横幅与“等待 AI 工作主机… / AI 正在思考… / 上次运行失败”；失败原因以系统消息和错误提示展示。
- **服务端插件（v1.3.0；v1.10.0 加 Moli）**：管理员可以在“管理后台 → 服务端插件”安装内置的团队时钟（DSH 工具）、会议纪要 / 文字润色（提示词技能）、Moli 智能浏览器（`ll-moli` DSH 主机功能），或上传符合清单的 `.tgz`。成员在“插件”页只看到服务器已安装的插件，并按账号启用/停用。v1.10.0 起，启用 Moli 后你的 AI 助手或你派发任务的员工 Agent 都能用 `moli_search` / `moli_fetch` 查资料和读网页，详见 [MOLI.md](MOLI.md) 与 [PLUGINS.md](PLUGINS.md)。v1.11.0 起，管理员可在「服务端插件」检查官方更新、升级到新版并回退一个版本；服务器与员工主机使用同一有效版本。

## 内置 DSH 运行时（不需要另装）

发布的两个 exe 各自带同一份 `runtime/dsh-runtime.tar.gz`（约 150 MB；解压后约 348 MB）：

| 运行位置 | 运行时从哪里来 | 解压到哪里 |
| --- | --- | --- |
| 服务端内置主机（`LANLink-Server.exe`） | 追加在服务端 exe 末尾的归档（带 `LLDSH001` 尾标、长度与 SHA-256） | `lanlink-data/ai/homes/runtime/dsh-<sha前12位>/` |
| 桌面设备主机（`LANLink-Client.exe`） | 安装包资源的 `resources/dsh-runtime.tar.gz` | Electron `userData/ai-host/homes/runtime/dsh-<sha前12位>/` |

- 归档内是 Windows x64 的 `node.exe`、`@deepseek-ai/dsh@0.3.0-rc.4` 及 `sdk-minimal`、搜索/网页读取插件所需的依赖（299 个包）。运行时内容寻址、校验 SHA-256，并只在首次需要时解压；之后复用缓存。
- 解压使用 Windows 自带的 `System32/tar.exe`。首次运行可能需要几十秒；请保证数据目录所在磁盘有足够空间和写权限。
- 管理后台的 DSH 启动命令、入口、Profile 默认均为空 / 空 / `sdk-minimal`，即使用内置运行时。只有高级用户做自定义调试时才需要填自定义命令 / 入口；自定义值不会影响普通运行，除非你明确改了它。设备主机的本机运行时设置里留空同样表示用客户端内置运行时。
- 固定使用内置 DSH **0.3.0-rc.4**。升级服务端 / 客户端请使用同一个 LANLink 版本，避免两边内置协议不一致。自定义外部运行时不是必需，且不在自动化测试的保证范围内。

## 用户怎么用

1. 用 v1.2.0 或之后的客户端登录，左侧导航打开 **AI 助手**。
2. 管理员启用功能并至少配置一种可用 Key 后，页面会列出已启用的助手卡片。点击 **开始对话**，就会与这位助手建立一对一的普通私聊会话；以后也能从会话列表直接进入。
3. 在 **我的 API Key** 区：
   - 查看公司 Key 是否已配置（只显示“尾号 ****”之类提示，不显示完整 Key）；
   - 保存 / 清除自己的 DeepSeek API Key；
   - 选择“优先使用公司 Key”或“优先使用个人 Key”；若优先的那一种找不到，会自动使用另一种。个人 Key 必须由管理员允许。
4. 在 **AI 工作主机** 区选择“自动选择 / 服务器内置主机 / 已登记的设备”。选择某台设备后，离线时任务会留在队列中等待，不会擅自换到另一台；自动选择会先用在线的已登记设备，其次用服务器主机。
5. 在聊天框发送文字，或点击图片按钮发送一张图片（可带说明）。**AI 仅支持文字和图片**；语音、普通文件、视频、通话会收到系统提示。运行完成后回复是普通文本消息，会出现在历史里并实时推给所有已登录设备，目标不是流式逐字输出。

### 换设备继续

- 登录任意设备，AI 会话和所有历史消息在会话列表中，由服务器提供。
- DSH 自身的会话（session）是主机本地的 JSONL 存储：同一台主机且会话仍存在时，DSH 会 resume 同一会话；**切换到另一台主机、DSH 会话缺失或已过期时，会自动创建新 DSH 会话，并把本对话此前最近 24 条未撤回文字消息（最多 16000 字符）作为历史前缀一并发送**。跨主机重播只带文字历史，不重发早先的图片二进制。
- 运行中不要退出执行它的主机账号。退出、退出其他设备、封禁、管理员重置密码会断开该用户的设备主机连接（WebSocket 关闭码 4002）；正在执行的任务会标记失败并提示，重新登录后可在 AI 页面点“恢复连接”。
- 设备主机已登记但本机未登录时，主机不会作为在线主机出现。

## 管理员配置

管理员登录 → 管理后台 → **AI 助手**。这里有“AI 引擎与运行”“公司 API Key”“AI 助手与人格”三块。

### 1. 引擎设置

| 设置 | 默认 | 说明 |
| --- | --- | --- |
| 启用 AI 助手功能 | 开 | 关闭后所有成员都看不到新回复；已有历史保留；给 AI 的新消息会收到“管理员已停用 AI 助手功能”的系统提示 |
| 允许成员使用个人 API Key | 开 | 关闭后成员不能再保存或使用个人 Key，仅能使用公司 Key |
| Provider | `deepseek-official` | 传给 DSH `initialize` 的 provider |
| 模型 | `deepseek-flash` | DSH 0.3.0-rc.4 内置模型目录中支持图片输入的 DeepSeek-V4.1-Flash；与所配 Key / 网关支持的模型一致。注意：不在目录中的 id 会被 DSH 视为纯文本模型，图片会被省略；`deepseek-v4-pro` 在该目录中也不带图片模态 |
| 深度思考强度 | `high` | `off` / `low` / `high` / `max`；`off` 关闭 thinking，其余会传入 `reasoningEffort` 并把 `output_config.effort` 发给模型 |
| API Base URL | 空 | 空使用 DeepSeek 官方地址；填写时作为 `DEEPSEEK_BASE_URL` 传入 DSH。该地址必须兼容 DSH 的 DeepSeek **Messages API**（`POST …/v1/messages`），并非所有 OpenAI 兼容网关都可用 |
| DSH 启动命令 / 入口 / Profile | 空 / 空 / `sdk-minimal` | 留空 = 使用安装包内置的 Node + DSH；填了则作为高级覆盖 |

所有设置通过管理接口写入并立即广播 `ai:update`；API Key 只会出现“已设置 / 未设置 + 后四位提示”的状态。

### 2. 公司 API Key 与个人 Key

在“公司 API Key”输入框保存，或点击清除。**Key 规则：8–512 个字符，不能包含空白。** 保存后成员即可使用公司 Key。成员在 AI 工作台保存自己的 Key（管理员允许时），并可切换优先顺序。

- 服务器使用 **AES-256-GCM** 加密保存 Key；加密主密钥来自环境变量 `LANLINK_AI_SECRET`（存在时以其 SHA-256 作密钥），否则在数据目录生成 `ai-master.key`。**请把 `ai-master.key` 与 `lanlink.db` 一起备份**；丢失主密钥不会丢聊天记录，但所有已存 Key 都要重新录入。
- 修改 / 更换 `LANLINK_AI_SECRET` 会让旧密文无法解密，需要在后台重新保存 Key。不要把主密钥提交 Git 或发给成员。
- 页面只显示 Key 末四位提示，不提供任何取回完整 Key 的 API。设备主机执行时，服务器必须把本次解密的 Key 经主机 WebSocket 下发（LANLink 默认明文局域网传输），因此设备必须是你信任的机器。
- 图片也可能包含敏感信息：它随任务下发给实际执行的主机，并交给所配置的模型服务商处理。

### 3. 员工电脑作为 AI 工作主机

在成员的 Windows 桌面客户端（Electron）中打开“AI 助手”→“AI 工作主机”，点击 **登记此设备为 AI 工作主机**。服务器返回一次性显示的主机 token，客户端把它保存在 Electron `userData/ai-hosts.json`，之后自动连接 `/api/ai/hosts/ws?token=…`。

- 设备主机默认使用**客户端内置 DSH**；可在“本机 DSH 运行时设置”里留空，或用自定义命令 / 入口覆盖。
- 同一账号最多登记 20 台主机。主机一次只执行一个任务，同一会话串行；不同会话可以在不同主机并行。
- 只有 Electron 客户端能登记设备主机；普通浏览器可以看到/选择已有的主机，但不能把浏览器登记成主机。
- 主机可在 AI 页面暂停、恢复、移除；移除会断开连接并清空该用户的默认主机选择。
- 服务端主机不依赖任何客户端在线，开箱即可运行内置 DSH。

### 4. 创建 AI 助手与人格

点击 **新建 AI 助手**：名称（必填）、职责描述、**人格提示词（Persona，必填，最多 8000 字符）**、开场白（可选）、是否启用。保存后可立即在用户的 AI 页面看到。

- 人格提示词会成为 DSH 的 `DSH_SYSTEM_PROMPT`，系统还会附加身份说明（助手名字与职责）。它是“系统提示词”，不是安全沙箱，管理员仍应只填入可信文本。
- 人格可以要求助手“用表格总结”“每次先检索再回答”“用最大思考强度”等，但**深度思考强度是全局引擎设置**，不是每位助手单独字段。
- 编辑人格只影响之后的回复，不改历史；停用助手后历史仍保留，成员不能再开始它的新对话。
- 每位助手内部是一个 `users.is_agent=1` 的影子账号，用于复用私聊、消息、已读和未读机制。影子账号不能用密码登录，不出现在通讯录、好友候选、管理员员工列表与建群候选里。
- **AI 只能在成员与该助手的 1:1 私聊中工作**；不支持把 AI 拉入群、@AI、AI 与 AI 互聊，也不支持在 AI 私聊中发语音/文件/视频。通话按钮对助手隐藏。

## 一次请求的执行流程

1. 用户给 AI 影子账号发文字或图片。消息先按普通消息记入 `messages`；`AiService.onUserMessage` 判断这是不是与某个已启用助手的私聊。图片消息会从服务端 `uploads/` 读取附件，校验图片类型（PNG/JPEG/WebP/GIF）和 12 MB 限制，并准备为 base64 content block。
2. 写入一条 `ai_runs` 任务（`queued`），通过 WebSocket `ai:run` 告诉会话参与者。非文字/图片、功能停用、缺 Key 或图片不可用时不会调用模型，而是插入系统消息说明。
3. 调度器选择主机：绑定电脑的员工 Agent 始终只用其专属在线主机（离线排队/提示，不回退服务器）；普通 AI 助手如果当前用户至少启用了一个服务器插件，强制选服务器主机（服务器忙就排队，不发给设备主机）；其他情况按指定设备主机 → `server` →「自动」设备优先的规则。选定后状态 `running`；会话级与主机级各最多同时一个任务，其余排队。
4. 服务器组装 job：当前提示词、**images（type:image, data:base64, mimeType, name）**、助手人格/职责/名称、模型/provider/base URL、**reasoningEffort**、API Key（按偏好回退）、历史与续聊信息。v1.10.0 起 job 总是带 `skillPrompt` 与 `hostFeatures`：启用的提示词技能文本可进入员工主机的系统提示词，`hostFeatures:["moli"]` 表示员工主机应物化 Moli 运行时和固定工具插件；默认版本来自完整客户端自身资源，管理员升级后则从服务器下载哈希校验过的对应运行时（`moliRuntimeVersion`、`moliRuntime` 清单；旧客户端无 `moli-runtime-download` 能力会明确失败）。服务器本地 job 还带 `pluginPatchPaths` / `pluginModuleDirs` 以及 `moliBinaryPath`。经已认证主机 WebSocket 的 `host:run` 只发 skillPrompt/hostFeatures/固定校验清单，不含服务器本地路径或上传的 DSH 工具代码。也可以通过服务器直接启动 DSH 子进程。
5. 若没有外部运行时覆盖，`runDshJob` 首次会调用 `ensureBundledDshRuntime` 解压并校验内置归档。DSH 经 SDK JSON-RPC：`initialize`（带 provider、model、reasoningEffort、cwd，关闭审批/互动提问）→（可选）`session/resume` → `session/prompt`（文字 + image contentBlocks）→ `session/wait`，收集 `session.event` 中该 session 的 assistant 文本和结束原因 → 优雅 `shutdown`。运行超时约 10 分钟后由 LANLink 判失败并终止主机上的子进程。
6. 运行 patch 会在 `sdk-minimal` 上禁用 terminal/shell、持久 shell、tool-fs、日志上传，同时插入 DSH 的 web-search、web-fetch 插件与 `tool-web`。若用户启用了服务器插件，服务端先把该用户的 DSH 补丁加载、再加载基础安全补丁，并将提示词技能追加到系统提示词。默认工具是 `web_search` 与 `web_fetch`；启用团队时钟还会多出 `lanlink_server_time`。图片由 DSH 的 attachment 层验证并规范化，再随 Messages API 请求发给模型。
7. 成功后把回复作为助手影子账号发送的普通文本消息写入 `messages`，更新 `ai_sessions`（记住 DSH session ID 与主机 ID）和 `ai_runs.status=done`，广播 `message:new` 与 `ai:run`。失败时 `status=failed`，插入一条 `⚠️ AI 助手运行失败：…` 的系统消息。
8. 服务重启：未完成任务会被标记失败，防止永远停在 queued / running；新消息仍可通过新的运行继续。

### 数据表（`server/src/db.mjs` 与 `plugins.mjs` 建立）

| 表 / 设置 | 作用 |
| --- | --- |
| `ai_agents` | 助手配置：关联 `user_id`、name、description、persona、greeting、enabled、created_by |
| `ai_credentials` | `user_id=0` 存公司 Key 密文/提示、其他存用户个人 Key 密文/提示与 prefer（company/personal）；不存明文 |
| `ai_sessions` | 每个会话对应的 DSH session id、agent_id、user_id、host_id、时间 |
| `ai_runs` | 每次运行的状态、提示消息 id、host_id、detail、error、起止时间 |
| `ai_hosts` | 设备主机 id、名称、所属用户、token 的 SHA-256、平台/版本、last_seen_at；明文 token 只在登记响应出现一次 |
| `ai_user_prefs` | 用户选择的主机 id（空为自动） |
| `settings` 新键 | `ai_enabled`、`ai_model`、`ai_provider`、`ai_reasoning_effort`、`ai_dsh_command`、`ai_dsh_entry`、`ai_dsh_profile`、`ai_api_base_url`、`ai_allow_personal_keys`；迁移标记 `ai_runtime_version` / `ai_model_version` |
| `users.is_agent` | 1 表示 AI 影子账号 |
| `plugins`（plugins.mjs） | 服务端插件记录、服务器安装状态、来源、原始包名与摘要、提示词/清单 JSON |
| `plugin_user_installs`（plugins.mjs） | 成员对某个服务器已安装插件的个人启用状态 |

从 v1.1.0 升级：旧数据库中一次性的默认值 `ai_dsh_command=dsh` 会迁移为空（改用内置运行时）；旧的默认模型 `deepseek-v4-flash`（DSH 0.3.0-rc.4 目录中不存在，会被当成纯文本）会迁移为 `deepseek-flash`。只迁移未被管理员改过的旧默认值。

完整 REST/WS 契约见 [API.md](API.md)；实现见 `server/src/ai-service.mjs`、`server/src/ai-vault.mjs`、`server/src/plugins.mjs`、`shared/dsh-proc.mjs`、`shared/dsh-bundle.mjs`、`shared/ai-host.mjs`。

## 安全边界与已知限制

- **基础启用的工具是 `web_search` 与 `web_fetch`；管理员可选装其他可信工具**：DSH 的 `sdk-minimal` 原本带 shell / 文件 / 终端工具，LANLink 的基础 patch 明确停用 `terminal-bash`、`terminal-pwsh`、`persistent-bash`、`persistent-pwsh`、`tool-fs`，同时禁用 DSH 的会话日志上传插件（`session-log-deepseek`、`plugin-package-inventory-deepseek`）。网页工具会让模型向互联网发请求、读取网页；不要把它当成完全离线或只读本地数据的封闭环境，也不要让模型访问你不愿暴露的内部地址。管理员安装并由成员启用的服务端 DSH 插件可以注册额外工具；这些是受信任的代码，不是沙箱内的第三方隔离进程。v1.10.0 内置的 Moli 浏览器则会在绑定员工电脑上以独立进程运行，必须由客户端内置资源校验分发。
- **服务端插件的信任边界（v1.3.0；v1.10.0 更新；v1.11.0 加 Moli 官方更新）**：管理员上传的 `.tgz` 不签名、不扫描、不沙箱执行；插件代码权限与服务端进程相同，也能改变 AI 行为。只安装可信且已审阅的来源。成员无上传或任意安装入口，只可启用服务器目录里的已安装项；卸载会清除全部个人启用，重装不会恢复。对于普通 AI 助手，启用任一插件仍强制在服务器主机执行，服务器本地插件路径不会下发给设备主机。绑定员工的电脑是受控例外：它会收到 `skillPrompt`（启用的提示词技能文本）和固定 `hostFeatures:["moli"]`；Moli 工具源码、提示词与默认运行时来自客户端自身，升级后的运行时由服务器按官方发布校验清单下发并由主机核验缓存，不是服务器上传或任意指定的可执行文件；服务器任意上传的其他 DSH 工具补丁/代码不会发给电脑，不能在那里执行。详见 [PLUGINS.md](PLUGINS.md) 与 [MOLI.md](MOLI.md)。
- **不是操作系统级沙箱**：`workspace-write` 沙箱策略、独立 DSH_HOME 与工作区只是纵深防护；DSH 是管理员信任的本地代码，工具禁用不是内核隔离。目前未开放任意代码执行或本地文件工具。
- **API Key 的保护是“服务器上的静态加密”**：运行时会解密并通过进程环境传给 DSH；若选用员工设备主机，Key 与本次图片会经已认证的局域网 WebSocket 消息体下发给该主机，且现有部署默认是明文 HTTP/WS。请只在可信私有局域网使用，别把端口暴露到公网；高敏公司可以关闭个人 Key 并分批轮换公司 Key。
- **管理员是信任根**：能改人格、看到所有会话、配置 Key；没有针对 AI 对话的独立审计/合规日志或按部门隔离。当前任意已登录用户都可以使用已配置的公司 Key；没有每用户额度、计费、速率限制或成本统计。
- **输入输出边界**：支持与单个助手的 1:1 私聊文字 / 图片输入，非流式文本回复；不支持群 AI、@、多 Agent 协作、语音/视频/文件输入、运行中取消、逐 token 流式输出或查看 token 用量。图片受 PNG/JPEG/WebP/GIF 与 12 MB 限制，单次最多 4 张（当前聊天 UI 一次发一张）；DSH 可能重采样/转码。
- **依赖模型与网关能力**：内置 DSH 目录里 `deepseek-flash` 支持 image + tools；未收录的模型 id 会被 DSH 视为 text-only，从而省略图片。选择 `deepseek-v4-pro` 或自定义模型前需确认其输入模态与工具支持。网页搜索/读取和推理强度最终由所配 API Key、模型和 Base URL 网关决定。
- **DSH 运行时已随 exe 分发，但模型服务仍需联网 + API Key**：不需要另装 Node 或 `dsh`；首次解压需要磁盘空间。默认只验证 `sdk-minimal` + 上述 patch 与 DSH 0.3.0-rc.4；升级 DSH 可能改变协议或 profile。
- **设备主机的状态依赖登录**：主机连接与运行队列在服务进程内存中；服务器重启后未完成任务标失败、设备需要重新连接。主机离线时任务排队等待，手动指定的主机不会自动回退到另一台（可改回“自动选择”）。
- **跨主机上下文有限**：只有同一台主机的 DSH JSONL 可以原生续聊；换了主机后会用最近 24 条文字消息（最多 16000 字符）重新播种，不重发历史图片，也不保留推理/工具上下文。
- **验证范围**：自动化测试覆盖 AI 管理/权限/Key 不回显/队列/设备主机回复/跨设备历史与图片 job；真实内置 DSH 运行时用本机模拟 DeepSeek Messages 服务验证了 initialize → prompt → wait、图片块、web_search/web_fetch 工具声明与 max 推理强度。没有用真实可用 DeepSeek API Key 做在线模型回答/搜索质量测试，也没有真实 Electron 窗口与多机 WebRTC 测试；细节见 [VERIFICATION.md](VERIFICATION.md)。

## 常见问题

| 现象 | 检查 |
| --- | --- |
| 一直“等待 AI 工作主机” | 看 AI 助手页主机列表是否在线；手动指定的主机是否已登录并连接；服务器主机是否正忙；是否同一会话已有任务在跑 |
| 首次 AI 回复慢 | 首次使用内置 DSH 要解压约 150 MB 归档到缓存目录（约 348 MB），之后复用；再慢则查看是否是模型本身耗时 |
| “尚未配置可用的 AI 密钥” | 管理员保存公司 Key，或开启个人 Key 后自己保存；检查个人 Key 格式（8–512 字符、无空白） |
| “AI 调用失败：Authentication Fails…” | Key 错误 / 已撤销 / 余额或配额不足；换有效 Key 重试；兼容网关要选对 Base URL 与模型 |
| 图片说“不支持”或被忽略 | 确认发送的是 PNG/JPEG/WebP/GIF 且 ≤12 MB；确认模型为默认 `deepseek-flash`（DSH 内置目录中的图片模型）；不要在本地 Base URL 下使用未收录的模型 id |
| 服务器主机报找不到 DSH / 运行失败 | 清空“DSH 命令 / 入口”以使用内置运行时；确认 exe 完整（不是被截断的下载）、数据目录可写且磁盘空间足够。自定义命令出错时重新留空 |
| 设备主机显示“已暂停” | 账号被登出或会话被撤销；重新登录后在 AI 页面点“恢复连接”，或重新登记 |
| 换电脑后 AI 忘了更早的上下文 | 新主机只有最近 24 条文字消息做前缀，这是设计边界；确认选中主机仍在线，继续发一条消息即可 |
| 群里找不到 AI、通讯录搜不到 | AI 只在「AI 助手」页出现，只支持 1:1 私聊；不会出现在员工目录或群成员候选 |

## 相关文件

- `server/src/ai-service.mjs`：助手/Key/主机/队列与运行状态机
- `server/src/ai-vault.mjs`：AES-256-GCM 静态加密与掩码提示
- `shared/dsh-proc.mjs`：DSH SDK JSON-RPC 子进程适配、图片/推理参数、工具 patch
- `shared/dsh-bundle.mjs`：内置归档定位（追加尾标 / resources）、SHA-256 校验、解压缓存
- `scripts/build-dsh-runtime.mjs`：生成内置 Node + DSH 依赖闭包归档
- `scripts/verify-dsh-runtime.mjs`：离线 mock Messages API 验证（`bun run runtime:verify`）
- `shared/ai-host.mjs`：Electron 设备主机管理器（重连、串行执行、日志脱敏）
- `client/main.cjs`、`client/preload.cjs`、`web/src/components/AiView.vue`、`web/src/components/AdminAiPanel.vue`
- 测试：`tests/ai.test.mjs`、`tests/ai-host.test.mjs`、`tests/ai-v120.test.mjs`、`tests/ai-company.test.mjs`（v1.12 公司统一模型/供应商/关键词规则）、`tests/ui-smoke.mjs`（步骤 11–13）
- `server/src/ai-upstream.mjs`：v1.12 第三方上游协议适配（OpenAI Chat Completions / Anthropic Messages / Gemini）、模型发现与错误脱敏

DeepSeek Harness 项目：<https://github.com/deepseek-ai/deepseek-harness>。LANLink 通过其 npm SDK Runtime 的子进程协议调用，不修改 DSH 源码。
