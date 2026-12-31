# 文档索引

这里汇总邻语 LANLink 的公开文档。新访客建议先读 [README](../README.md)；开发者按下面的顺序阅读。

| 文档 | 面向读者 | 内容 |
| --- | --- | --- |
| [README](../README.md) | 所有用户 | 项目简介、下载与启动、功能清单、管理后台、服务端参数、安全边界 |
| [AI](AI.md) | 管理员 / 成员 / 运维 | AI 助手人格、公司/个人 API Key、**内置 DSH 运行时**、图片理解/联网搜索/深度思考、设备主机、跨设备续作与安全边界 |
| [PLUGINS](PLUGINS.md) | 管理员 / 成员 / 插件作者 | v1.3.0 服务端插件市场：管理员安装/上传/卸载插件、成员市场与启用、DSH 工具与提示词技能、manifest 契约和信任边界 |
| [MOLI](MOLI.md) | 管理员 / 成员 / 开发者 | v1.11.0 Moli 智能浏览器：管理员安装 `ll-moli`、成员启用、员工电脑上的 `moli_search`/`moli_fetch`；管理员检查官方更新、校验升级/回退服务端运行时，员工主机按版本与摘要下载 |
| [REMOTE](REMOTE.md) | 用户 / 管理员 / 开发者 | v1.4.0 远程桌面：本机共享偏好与屏幕选择、逐次授权、多设备控制、截屏帧与输入协议、安全与隐私边界 |
| [AGENTS](AGENTS.md) | 管理员 / 成员 / 运维 | v1.5.0 一人公司 Agent 控制台：注册审核、电脑员工 Agent 绑定与人格技能、群 @ 指令与接力、FRP 公网接入 |
| [MOBILE](MOBILE.md) | 用户 / 开发者 | v1.6.0 原生客户端：macOS、Android、HarmonyOS 与 iOS（Xcode 工程自签名）连接任意 LAN/公网服务器，构建、签名与真机限制 |
| [LINUX](LINUX.md) | 用户 / 运维 / 开发者 | v1.7.0 新平台：Linux x64/arm64 Electron 客户端、Linux/macOS x64/arm64 单文件服务端、HarmonyOS PC Linux 兼容环境 arm64 服务端包；部署命令、跨目标构建和验证边界 |
| [UPDATE](UPDATE.md) | 管理员 / 成员 / 开发者 | v1.9.0：签名更新清单、大小与 SHA-256 校验、平台/安装形态边界、helper 替换重启与失败回滚、排查和发布 |
| [V18](V18.md) | 管理员 / 成员 / 开发者 | v1.8.0：服务端 DSH 在线升级与回滚、职位等级与向下管理、员工思考/工具工作流与随时派发、全端远程桌面（移动端只读）、新增 API 与边界 |
| [FEATURES](FEATURES.md) | 用户 / 产品 | 已实现的完整功能范围，明确未交付或未验证的能力 |
| [ARCHITECTURE](ARCHITECTURE.md) | 开发者 / 运维 | 模块关系、服务端路由生命周期、数据表、权限、WebSocket、通话信令、前后端与 Electron、安全边界 |
| [API](API.md) | 集成 / 前端 / 测试 | REST 接口、DTO、错误码、文件上传与 Range、WebSocket 事件、通话信令与远程桌面协议 |
| [DEVELOPMENT](DEVELOPMENT.md) | 贡献者 | 本地运行、前端构建流程、源码地图、测试、Electron、发布步骤、常见问题 |
| [VERIFICATION](VERIFICATION.md) | 评审 / 运维 | 本机真实执行的测试记录、exe 检查、哈希、未验证范围和限制 |
| [CONTRIBUTING](../CONTRIBUTING.md) | 贡献者 | 提 Issue / PR 的流程、检查清单和代码风格 |
| [SECURITY](../SECURITY.md) | 用户 / 报告者 | 安全模型、已知边界、私密报告漏洞的方法、部署加固 |

## 阅读路径

- **只想用起来**：README “下载与启动 → 功能一览”，或完整 [FEATURES.md](FEATURES.md)。到 Releases 下载 exe 或自行构建。
- **想集成或写脚本**：README 的“服务端参数与环境变量” + [API.md](API.md)。默认服务端 `http://<服务器>:3210`，登录接口换取 token，JSON + Bearer。
- **想用 AI 助手**：[AI.md](AI.md) 的内置 DSH 说明 → 管理员人格/公司 Key/深度思考强度 → 成员个人 Key 与工作主机选择 → 发文字或图片、使用联网搜索。需要扩展工具或技能时读 [PLUGINS.md](PLUGINS.md)：先由管理员安装，再由成员在我的 AI 启用。
- **想让员工 Agent 查资料学习**：[MOLI.md](MOLI.md) 的 Moli 插件安装与启用 → 员工主机/服务器主机路径 → `moli_search`/`moli_fetch` → 安全边界。
- **想更新 Moli 服务端运行时**：[MOLI.md](MOLI.md) 的管理员检查官方发布 → 摘要/版本校验 → 升级或回退 → 员工电脑固定清单下载（旧主机不支持时明确失败）。
- **想用远程桌面**：[REMOTE.md](REMOTE.md) 的共享偏好与屏幕选择 → 发起请求与逐次授权 → 仅查看/控制、多设备与安全边界。
- **想用一人公司 Agent 控制台**：[AGENTS.md](AGENTS.md) 的注册审核 → 电脑员工 Agent 绑定 → 群 @ 指令与员工接力 → 内置 frpc 公网接入。
- **想在手机或 Mac 上使用**：[MOBILE.md](MOBILE.md) 的支持矩阵 → 填写 LAN/公网服务器地址 → Android/HarmonyOS 安装与签名 → macOS 压缩包 → iOS Xcode 自签名。
- **想在 Linux 上使用或在 Linux/macOS/HarmonyOS PC 架设服务器**：[LINUX.md](LINUX.md) 的平台矩阵 → 解压/可执行位 → 启动参数、防火墙与 systemd → 兼容环境和服务端跨目标构建。
- **想用职位等级、员工工作台、DSH 升级或全端远程桌面**：[V18.md](V18.md) 的权限规则 → 管理后台入口 → 新增 API → 安全边界。
- **想了解在线更新**：[UPDATE.md](UPDATE.md) 的签名清单与平台矩阵 → 一键安装的支持形态 → 回滚与发布步骤。
- **想改代码**：[DEVELOPMENT.md](DEVELOPMENT.md) 的环境与命令 → [ARCHITECTURE.md](ARCHITECTURE.md) 的数据流与权限 → [API.md](API.md) → 对应源码。
- **想评估能不能上生产**：先读 [SECURITY.md](../SECURITY.md) 和 [VERIFICATION.md](VERIFICATION.md) 的边界；LANLink 定位为可信局域网内的小团队工具，不是公网安全 IM。

## 文档约定

- 当前文档与 **v1.11.0** 源码对应（仓库 tag `v1.11.0`）；v1.10.0、v1.8.0、v1.7.0、v1.6.0、v1.5.0、v1.4.0、v1.3.0、v1.2.0、v1.1.0、v1.0.0 的验证记录保留在 [VERIFICATION.md](VERIFICATION.md)。
- 版本号、接口、磁盘数据表可能随版本变化；以仓库文件为准并查看 Release Notes / `git log`。
- README 的架构图使用 GitHub 原生支持的 Mermaid 代码块（不参与本地构建）；其他文档使用纯文本图。
- 文档中涉及的具体测试结果只代表 [VERIFICATION.md](VERIFICATION.md) 所记环境，不是对所有部署的保证。
