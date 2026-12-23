# 更新日志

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
