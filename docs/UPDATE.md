# 在线更新（v1.9.0）

LANLink v1.9.0 让**已发布的新版本可以被发现、下载、校验，并在支持的安装形态上交给独立更新器替换和重启**。更新不是从论坛或任意 URL 推送可执行文件：清单使用 Ed25519 签名，公钥固定在发布构建中；更新包还必须在下载后匹配已签清单中的大小与 SHA-256。

## 1. 在哪里看到更新

- **Windows/Linux 完整 Electron 客户端**：登录并连上服务器后自动检查一次，之后每 30 分钟；左侧「更新中心」会显示当前版本、最新版本、发布说明、下载/安装进度。Windows 便携版 `LANLink-Client.exe` 支持一键安装；Linux 客户端是完整 Electron 目录归档，不能只替换一个主程序，因此提示新版本并给出官方发布页，手动下载完整 tar.gz。
- **Windows/Linux 服务端管理员**：启动后约 1.5 秒检查一次，之后每 30 分钟；发现新版本会广播 `update:notice`。管理员在「更新中心」看到安装按钮（非管理员只会收到普通提示，没有管理接口权限）。安装会下载并校验当前平台单文件服务端，写安装任务后启动更新器、等待服务端优雅退出并重启。
- **macOS 服务端**：可检查版本并看到发布说明与下载入口；macOS 服务端没有嵌入可替换单文件的可信 helper，不提供一键替换，需手动下载对应 zip。
- **macOS 轻壳、Android、HarmonyOS、iOS、网页**：只读提示与手动发布页入口。它们不是可以原地替换的单个受信 exe/ELF，v1.9.0 不提供这些端的自动安装；iOS 仍是需要自行签名构建的源码工程。
- 服务端与客户端各自判断自己的版本；一台旧服务端不妨碍新客户端先提示更新，反之亦然。升级期间会中断当前连接，服务端重启后客户端会自动重连。

## 2. 签名清单与更新包校验

发布清单由本地发布脚本 `scripts/build-update-feed.mjs` 用**发布私钥**签名，上传为 Release 资产 `update-manifest.json`。服务端与客户端默认读取：

`https://github.com/lo6064200/lanlink/releases/latest/download/update-manifest.json`

清单的 wire 格式是 `lanlink-update-v1` 签名信封：`body` 是包含 `schema=1`、`version`、`keyId`、`notes`、`releaseUrl`、`builtAt`、`packages` 的 JSON 字符串，`signature` 是对 body 原始字节的 Ed25519 签名。`keyId` 必须与内嵌公钥一致，公钥**不会从清单或下载包读取**。内嵌公钥文件 `server/src/embedded-update-keys.mjs` 由构建脚本根据本地私钥生成，已列入 `.gitignore`；客户端打包 `app.asar` 也带公钥。

校验规则（`shared/update-common.mjs` 与 `shared/update-protocol.mjs`）：

1. 先验签，再解析 JSON；签名错误、`keyId` 不匹配、未知 schema、重复包、包类型/格式不合法、非 HTTPS 包 URL、非法摘要或大小、清单版本不高于当前版本，都视为无可用更新，不下载任何内容。
2. 清单的 `packages` 按 `platform/arch/releaseType` 去重：`server` 是单文件服务端（`raw`），`portable` 是 Windows 便携客户端（`raw`），`download` 是完整手动下载归档（`zip`）。只选当前平台与架构的包；不会把一个平台的二进制装到另一个平台。
3. 下载使用清单里的 HTTPS URL，文件名经白名单校验；流式写入 `updates/packages/*.part`，限制不超过声明大小且不超过 512 MiB，同时显示百分比进度并支持取消。
4. 下载完成后核对**大小与 SHA-256**；不匹配则删除 `.part`，不会生成安装任务。通过后才把 staged 文件交给 helper。
5. helper 启动新进程前再次核对 staged 文件、当前原程序摘要；替换后再次核对新文件摘要。失败时尝试恢复原文件并按原参数重启旧版。

发布签名私钥只保存在发布者的本地 `.cache/release-signing-v19.json`，不提交仓库，也不进入发布包；只有公开 keyId 与公钥进入 `embedded-update-keys.mjs`。任何持有私钥的人都能签出被已安装版本接受的更新，因此发布者必须离线备份私钥并限制访问。轮换私钥需要同时发布带新公钥的新版本；旧版本不信任新钥，不能通过替换清单里的 keyId 绕过。

## 3. 哪些平台可以一键安装

| 平台 / 安装形态 | 提示新版本 | 下载并校验 | 一键替换重启 | 说明 |
| --- | --- | --- | --- | --- |
| Windows x64 便携客户端 `LANLink-Client.exe` | 是 | 是 | 是 | 使用同目录的 `LANLink-Client-Update.exe`；原文件必须仍是便携 exe |
| Windows x64 服务端 `LANLink-Server.exe` | 是 | 是 | 是 | 使用同目录的 `LANLink-Update.exe` |
| Linux x64/arm64 单文件服务端 | 是 | 是 | 已编译 Linux helper，未在 Linux 实机验证 | 产物是单个可执行 ELF；替换的是当前运行的那个文件 |
| Linux x64/arm64 客户端 tar.gz | 是 | 否 | 否 | 是 Electron 应用目录，手动下载完整归档替换 |
| macOS x64/arm64 服务端 zip | 是 | 否 | 否 | 手动替换服务端文件 |
| macOS x64/arm64 轻量客户端 zip | 是 | 否 | 否 | 手动下载安装包 |
| Android APK / HarmonyOS HAP / iOS Xcode 工程 / 网页 | 只读提示 | 否 | 否 | 手动下载对应发布包；iOS 需自行签名 |

**不受支持就明确降级**：`/api/updates/status` 的 `reason` 会区分 `not-packaged`、`not-checked`、`not-available`、`manual-client-archive`、`manual-install`；`canInstall` 只有当前安装形态确实能安全原地替换时才为 `true`。网页端不能调用安装接口。

## 4. 更新器如何避免半安装

更新器是随发布包编译的 Go 小工具（`updater/`），不是从网络下载的脚本。Windows 上服务端与客户端各自有 helper，Linux 服务端有对应架构 helper；helper 被压缩后嵌入对应可执行文件，首次需要更新时解压到原程序同目录。原程序先验证签名清单与包摘要，再写 `updates/job-<uuid>.json` 和 `updates/recovery.json`。

1. 原程序启动 helper：`<helper> <updatesDir> <jobId>`。
2. helper 校验 job 文件字段与摘要、等待父进程退出、把原文件备份为 `.previous`、原子替换为 staged 文件、再核对摘要并启动新程序。
3. 新程序启动后写 `LANLINK_UPDATE_READY_FILE` 指向的就绪 JSON（含 jobId、新程序 SHA-256、版本）；helper 检查后写 `status-<jobId>.json` 为 `success`。旧进程在下次启动时读取结果并在更新中心显示「已更新并重启」。
4. 新程序启动失败、就绪超时或摘要不一致时，helper 尝试恢复备份并重启旧版；若备份或回滚也失败，状态会是 `rollback-failed`，需要管理员按日志手动恢复。

任务和状态位于 `<dataDir>/updates/`（客户端是 Electron 的 userData 目录）。Windows 便携客户端没有固定安装目录，helper 被放到便携 exe 所在目录；要保留一键更新能力，请把 exe 放在可写目录，不要直接从只读介质运行。Linux 单文件服务端需要所在目录可写。

**限制与未覆盖验证**：

- helper 不会接管进程管理器的自动重启；systemd 等若配置了 `Restart=always`，应在更新窗口避免与 helper 同时拉起旧进程。替换时会短暂停止服务，正在上传/下载的文件或进行中的 AI 任务可能中断。
- helper 只验证受签名清单绑定的文件；不会更新外置数据、上传文件、插件、DSH 独立升级目录或本地数据库结构。数据目录位于原程序旁边或由 `LANLINK_DATA_DIR` 指定，升级程序不会清空数据；仍建议先备份 `lanlink-data`。
- 本版本没有分阶段灰度、强制更新、回滚到任意旧版本、断点续传、带宽限制、离线签名或后台静默安装。一次只允许一个下载/安装任务；取消只在下载阶段有效。
- Windows helper 已做本地替换/回滚自动化验证；Linux helper 仅交叉编译，未在真实 Linux 机器执行；macOS 没有自动 helper。没有用真实 GitHub Release 做完整在线升级 E2E，发布验证使用本地签名的 HTTPS 替身/本地文件源与真实 helper 进程。

## 5. 管理员与开发者操作

管理后台「更新中心」按钮实际调用：

```http
GET  /api/updates/status              # 公共，只读状态；网页端仅显示
GET  /api/updates/client?platform=&arch=&version=&kind=current  # 原生/桌面客户端查询自身可用更新
GET  /api/admin/updates               # 管理员，完整状态与当前任务
POST /api/admin/updates/check         # 管理员，验签并读取最新清单
POST /api/admin/updates/install       # 管理员，下载校验、写任务、启动 helper、退出旧服务端
POST /api/admin/updates/cancel        # 管理员，取消下载阶段任务
```

WebSocket 登录后及状态变化时向在线连接广播 `update:notice`；管理员连接拿到详细状态，普通成员只拿到只读公共字段。管理员对服务端的「一键安装」要求更新服务端进程与其数据目录可写、原服务端是可识别文件名的已编译单文件。开发模式（`bun run server`）只提示、不替换源码。

发布步骤：

1. 将 `package.json` 与 `server/src/app.mjs` 的 `VERSION` 同步为发布版本（当前 v1.12.1），构建各平台产物。
2. 设置 `LANLINK_UPDATE_SIGNING_KEY` 指向本地私钥 JSON，运行构建脚本生成嵌入 helper 与内嵌公钥。不要提交生成的 `server/src/embedded-update-keys.mjs`、`embedded-update-helpers.mjs` 或私钥。
3. 将构建好的产物放入 `release/`，写 `release-notes` 文本，运行 `node scripts/build-update-feed.mjs --notes <文件>`；脚本计算产物大小/SHA-256、签名清单并自检，写出 `release/update-manifest.json`。
4. 上传全部产物、`update-manifest.json` 与 `SHA256SUMS.txt` 到同一个 GitHub Release，并把它设为 latest；默认更新源读取 `releases/latest/download/update-manifest.json`。清单内的包 URL 必须指向该 tag 的实际下载地址。

环境变量：`LANLINK_UPDATE_URL` 可让管理员/运维指定另一个签名清单地址（HTTPS、localhost HTTP 或本地文件路径，用于隔离测试）；`LANLINK_UPDATE_PUBLIC_KEY` 可指定测试公钥文件，仅供本地验证，不应在生产中改写信任根。`LANLINK_UPDATE_HELPER_PATH` 可覆盖 helper 路径，`LANLINK_UPDATE_ORIGINAL` 用于便携启动器指向真实 exe；`LANLINK_UPDATE_READY_FILE` 与 `LANLINK_UPDATE_JOB_ID` 由 helper 注入给新进程，不要手动设置。

## 6. 验证

- `tests/update-core.test.mjs`：签名信封与包封装校验、错误密钥、篡改、重放/降级拒绝。
- `tests/update.test.mjs`：`UpdateService` 验签清单、下载与 SHA-256、取消、任务文件字段、启动 helper、平台边界与客户端查询。
- `tests/update-api.test.mjs`：管理员权限、公开状态、WebSocket 广播、验签更新后 `canInstall` 的真实 API 流程。
- `tests/update-ui.test.mjs`（v1.12.1）：真实 store 请求路径 + 真实服务端 + 签名清单，验证检查/安装请求发送合法 JSON（`json: {}`，不是 `body: {}`），并验证托管插件保存使用 JSON 选项。
- `tests/helper` 对应的 Go 测试与本地 e2e：真实 Windows helper 对临时目录执行替换、就绪确认、失败回滚、父进程等待等场景。Linux helper 仅编译验证。
- 详见 [VERIFICATION.md](VERIFICATION.md) 的 v1.12.1 与 v1.9.0 记录；真实 GitHub 发布下载、跨版本线上升级、Linux 实机更新未实测，不要将其视为已验证。

## 7. 故障排查

- 更新中心提示「请求数据不是有效的 JSON」：这是 v1.12.0 及更早版本的已知问题（请求误用 `body: {}` 被 fetch 转为 `[object Object]`），v1.12.1 已修复为 `json: {}`；请升级到 v1.12.1 或更新服务端到该版本。若仍出现，检查是否有反向代理改写了 `POST /api/admin/updates/check`、`/install` 的请求体或 `Content-Type`。
- 更新中心提示「签名无效或版本不高于当前版本」：确认服务器能访问 GitHub release、清单来自带相同 keyId 的当前签名密钥，且当前版本号低于清单版本。
- 有 `available` 但 `canInstall=false`：看 `reason`。`manual-client-archive` 与 `manual-install` 是平台/安装形态边界；`not-packaged` 是当前进程无嵌入公钥或不是桌面已编译形态。
- 下载失败：检查 HTTPS 访问、防火墙、代理、剩余磁盘；失败后 `.part` 会清理，可重试。不要手工把未验证文件改成 staged。
- 重启后仍在旧版或提示回滚：查看 `<dataDir>/updates/status-<jobId>.json` 与 helper 的 `logFile`；`rollback-failed` 时从 `.previous` 备份恢复。
