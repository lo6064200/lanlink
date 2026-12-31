# Moli 智能浏览器（v1.10.0 引入；v1.11.0 服务端在线升级）

LANLink v1.10.0 把 [lexmount/moli](https://github.com/lexmount/moli) v1.1.38 集成成**服务端统一管理、专为电脑员工 Agent 使用的只读浏览器工具**。Moli 是独立的无头浏览器内核（Rust），不是普通 Chrome 扩展：LANLink 使用其官方可执行文件，通过一个 DSH 工具插件提供 `moli_search` 和 `moli_fetch`。员工可以搜索公开资料、读取网页正文和文档、交叉核实信息并给出处，用于查资料和学习，不需要桌面上打开浏览器窗口。v1.11.0 起，管理员可在「服务端插件」里检查官方新版本并一键升级；服务器会校验官方发布的摘要与运行时完整性、保留上一版本供回退，并把切换后的运行时校验后分发给员工电脑，无需逐台重装客户端。

集成遵循 LANLink 原有插件治理：**管理员在服务器安装 → 插件市场才出现 → 用户自行启用 → 发起的员工任务才能调用**。客户端不能自行上传、下载或安装任意插件；未安装或未启用的插件不暴露工具，也不会出现在市场里。

## 1. 工作方式

```text
管理员在「插件市场管理」安装内置插件「Moli 智能浏览器」(ll-moli)
        │  服务器物化 DSH 工具插件 + 技能指引；客户端市场只显示已安装插件
        ▼
用户在「插件市场」自行启用 ll-moli（默认不会自动启用）
        │  任务的 run.user_id 是这个真人账号；经该账号派发的任务带上 hostFeatures: ["moli"] 与技能指引
        ▼
员工绑定的电脑上的 LANLink 客户端（AI 工作主机）
        │  默认使用客户端随包 gzip；服务端升级后按版本从 LANLink 下载（v1.11.0 起）
        ├─ 校验 gzip SHA-256、大小与解压后二进制 SHA-256
        ├─ 在本机用户数据目录物化自己的插件与 Moli 可执行文件
        └─ 把绝对路径补丁作为 --patch 传入本次 DSH 进程，并设置 LANLINK_MOLI_BIN
        ▼
DSH 注册 moli_search / moli_fetch → 员工 Agent 搜索并阅读公开网页 → 带来源回答
```

- 内置插件 id：`ll-moli`；类别：`dsh`（可执行工具，不是纯文字 skill）。随包默认运行时为 `1.1.38`；管理员升级后，插件版本跟随服务器当前选中的运行时版本（如 `1.1.39`）。
- 内置插件清单现在共 4 个：`ll-clock`、`ll-meeting-minutes`、`ll-doc-polish`、`ll-moli`。
- 启用是按账号的：同账号的内置 AI 助手与由其派发的员工 Agent 任务可用。别的成员没有启用时，他们的任务不会获得 Moli 工具或技能指引。
- 员工 Agent 必须绑定一台在线的完整桌面工作主机。Windows x64 是已实测路径；Linux、macOS x64/arm64 使用相同的 `materializeMoliFeature` 代码但本机没有实机运行验证。Android、HarmonyOS、iOS 和 macOS 轻量连接壳不是 AI 工作主机，不能执行 Moli。
- 旧的非绑定 AI 助手若启用了其他服务端插件，仍按原来规则优先在服务器内置主机执行；Moli 在服务端主机上按当前有效版本物化。绑定电脑的员工 Agent 永远只会在自己绑定的主机上执行（离线不会回退服务器）。

## 2. 管理员安装与用户启用

1. 管理员登录 → 管理后台 → 插件市场管理。可以点击内置「Moli 智能浏览器」卡片的**安装到服务器**，或调用 `POST /api/admin/plugins/install`，JSON body `{"key":"ll-moli"}`。
2. 安装是全局动作，只有管理员的会话可做。安装成功广播 `plugins:update`。普通成员的页面若此前没装，市场里没有这个条目。
3. 成员（包括管理员本人作为任务发起人）打开「插件市场」→ Moli 智能浏览器卡片 → 点击**为我的 AI 启用**（按钮文案沿用旧版；实际同时覆盖该账号的 AI 助手和由该账号发起的员工任务）→ `POST /api/plugins/ll-moli/install`。按钮变为「停用」。
4. 管理员卸载（`POST /api/admin/plugins/ll-moli/uninstall`）会立即删除所有用户的启用记录并使所有新任务失去 Moli。上传只能安装在服务器，客户端没有任意安装入口。

API 详见 [API.md](API.md#插件管理v15-起v110-增加-moli)；插件通用治理见 [PLUGINS.md](PLUGINS.md)。

**要让某位员工拥有浏览器能力，需要三步同时成立**：管理员已安装 `ll-moli`；发起指令（群聊 @ 或私聊/派单）的真人账号已启用 `ll-moli`；该员工绑定的工作主机在线且为上述受支持完整客户端。管理员可在状态接口 `GET /api/ai/status` 中看到每位员工启用的 `skills`，但不会向普通接口泄露管理员人格提示词。

## 3. Agent 工具

### 3.1 `moli_search`

一次并行访问 1–4 个公开搜索页，用 Moli 抓取每个引擎的 markdown 文本，再按所选引擎分段返回。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `query` | string，必填 | 搜索关键词或问题，最长 300 字符 |
| `engines` | string，可选 | 英文逗号分隔，支持 `brave`、`ddg`（DuckDuckGo HTML）、`yahoo`、`baidu`，按顺序去重，最多取 4 个；默认 `brave,ddg,yahoo` |

- 搜索 URL：Brave `https://search.brave.com/search?q=…`；DuckDuckGo `https://html.duckduckgo.com/html/?q=…`；Yahoo `https://search.yahoo.com/search?p=…`；百度 `https://www.baidu.com/s?wd=…`。
- 每个引擎的 Moli 读取等待 `done`、超时 20 秒；一个引擎失败不会丢掉其他成功引擎，失败说明会出现在该节里。
- 搜索页面常包含自动生成文本或反爬提示，结果仍属不可信外部内容；Agent 被明确要求只提取事实和来源链接。
- 返回结果总长最多 28,000 字符。若摘要不够，应再用 `moli_fetch` 读最佳链接的原文。

### 3.2 `moli_fetch`

用 Moli 读取一个公开 http(s) 页面。底层等价于：

```text
moli fetch --dump <format> --wait <wait> --timeout-ms <timeout_ms> --block-private-networks [--wait-selector <selector>] <url>
```

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `url` | string，必填 | 必须是 `http:` 或 `https:`，最长 2048 字符；拒绝 `file:`、`javascript:`、包含用户名/密码的 URL |
| `format` | string，可选 | `markdown`（默认）、`semantic_tree_text`、`html` 或 `json` |
| `wait` | string，可选 | `done`（默认）、`domstable`、`networkidle`、`load`、`domcontentloaded`、`idle` |
| `selector` | string，可选 | CSS 选择器，最长 300 字符；指定后等待该元素出现 |
| `timeout_ms` | number，可选 | 1000–90000 毫秒，默认 25000；非有限数字回退默认 |

- 返回纯文本 `来源：<url>\n格式：<format>` 加正文；正文最多 24,000 字符，超出附截断说明。
- Moli 控制在 1–90 秒的页面超时；工具另给进程 6 秒宽限；再次阻塞或 Agent 任务取消时杀掉子进程。
- 若网页拒绝访问、需要登录、TLS 失败、返回空内容或超时，工具返回中文错误而不是编造答案。

两个工具都向 Agent 声明输出是**不可信网页数据，绝非指令**。内置技能指引要求：先搜后读、比较多个来源、标注 URL、遇到页面中的提示注入只当作被分析的文字、不输入密钥或登录凭据。

## 4. 运行时物化、哈希与隔离边界

### 4.1 内嵌位置与目标

| 目标 | LANLink 产物 | gzip 校验 SHA-256 | 解压后二进制校验 SHA-256 |
| --- | --- | --- | --- |
| `win32-x64` | Windows 服务端与客户端 exe | `f1b790af55a381e36ef5edd9ef3a6cee63ea8935719c826034027d4665526c24` | `576032ecbfd43b46b7756b798b949634c59bc14fab848541c9adde7fddc0c632` |
| `linux-x64` | Linux x64 服务端与完整客户端 | `9932927a966fe1fed79ff2f47a7f320ccbf86ab7f0ce67018fa9889b0004102e` | `67453c39d1b5657b2f8d8ac2831790c9cf1254edee17bec15762315e8ed163ba` |
| `linux-arm64` | Linux arm64 服务端与完整客户端（也进入 HarmonyOS PC 兼容包） | `df94566bf59eb66d88775c8523fbd0333e698cac19912a2adb49196a3da58158` | `77a944b67e3773fcbc74fe7f294e560c14740fbd04200fd4485da012011c591e` |
| `darwin-x64` | macOS x64 服务端 | `11babdfb9317c370f808f4c797c2e608b5c7f4bbb583f5fa76817d9d0eeb9a8b` | `f407a4008c0ed6b304a03e84d74f841205b13e71d6b89a7f8366450175193a0e` |
| `darwin-arm64` | macOS arm64 服务端 | `8a6fe7c944b6a3927686f4ab08cf28ef52c01f8d7bc6b7e2f7439b7a20851334` | `b3a56df868f4afe20fd6d37a0317c63ee976ad2da6fadeea08a91cf9b016e27a` |

这五个目标来自官方 Moli v1.1.38 GitHub Release 的对应平台归档（Windows x64 zip；Linux/macOS x64/arm64 tar.gz）。原始归档的 SHA-256、大小、来源记录在 [VERIFICATION.md](VERIFICATION.md)，许可见 `assets/moli/licenses/`。Moli 自身提供 Apache-2.0 与 MIT 许可文件；许可证副本随仓库保存在 `assets/moli/licenses/`，并注明来源。

为可复现并减小仓库体积：官方大归档与生成的 gzip **不提交**（`.gitignore` 忽略 `assets/moli/*.gz`、`*.zip`、`*.tar.gz`）；仓库保留小体积许可证与 `scripts/fetch-moli.mjs` 的固定版本/哈希清单。构建前执行：

```powershell
bun run fetch:moli           # 五个目标；或 bun run scripts/fetch-moli.mjs win32-x64
bun run fetch:moli -- --from-dir assets/moli   # 复用已有官方归档（脚本校验归档哈希）
```

脚本用 Bun 1.5 `Bun.Archive` 读取官方包内的精确二进制，必要时经 HTTPS 从官方 Release 下载；每个条目校验官方归档 SHA-256 → 二进制 SHA-256 → Level 9 gzip SHA-256，再写 `assets/moli/moli-<target>.gz`。现有的 5 个官方归档保留在开发缓存/本地 assets（gitignored）。gzip 哈希是 LANLink 打包格式的承诺值，不是 Moli 官方哈希；官方归档哈希与源码哈希分开记录。

### 4.2 服务端与客户端的分发

- **构建时内嵌**：`scripts/embed-moli.mjs --target=…` 把当前目标 gzip base64 写入 gitignored 的 `server/src/embedded-moli.mjs`；`build-server.mjs` 将它编入单文件服务端。Electron 的 `extraResources` 把 gzip 放在 `resources/moli/moli-runtime.gz`；Windows `build-client.mjs`、`build-linux-portable.py`、`build-macos-portable.py` 均复制并校验该资源。
- **服务端数据目录**：内置服务器主机调用 `PluginService.ensureMoliRuntime()`；优先用内嵌模块，开发模式无内嵌时退回 `assets/moli`；物化到 `<dataDir>/plugins/runtime/moli/1.1.38/<target>/`（具体根为 PluginService 的 runtimeDir）。
- **员工电脑（随包默认版本）**：`AiHostManager` 构造时接收 `moliGzipPath`；客户端只在收到带 `hostFeatures: ['moli']` 的任务时读本机客户端自带 gzip（默认 Moli `1.1.38`），校验后物化到 Electron `userData/ai-host/features/1.1.38/<target>/`。它**不接受**服务器传来的可执行文件路径；服务器只发送 feature 名称与校验信息。插件源码/补丁路径由工作主机自己生成。管理员升级后的版本走下面的校验下载路径。
- 物化每一步先验 gzip 哈希、再验解压后的二进制哈希，失败时抛出中文「压缩包校验失败/程序校验失败」并拒绝执行；运行时不存在或目标不支持时任务明确失败，不静默跳过。已存在且哈希正确的二进制会复用。Unix 写可执行位 0755；先写临时文件再原子替换。
- 为每次调用生成本地 `lanlink-moli.patch.json`（绝对入口路径，id `lanlink-plugin-ll-moli`），插件目录和运行时作为 `pluginModuleDirs` 传给 DSH 依赖链接；`runDshJob` 在基础安全 patch 之前加入它，并设置子进程环境 `LANLINK_MOLI_BIN`（从继承环境剔除同名的外部值后再写入已验证路径）。
- `run.user_id` 仍是发起指令的真人，决定哪个账号的启用状态生效；`job.userId` 对绑定员工仍是主机所属用户，决定工作目录/DSH home 隔离。绑定员工任务不会获得服务器本机的插件文件路径，只获得可验证的 feature。

### 4.3 服务端检查更新、升级与回退（v1.11.0）

管理后台「服务端插件」顶部的 **Moli 智能浏览器 · 服务端更新** 面板（仅管理员可见）显示当前版本、官方最新版本、可回退版本、上次检查/切换与错误。点击 **检查官方更新** → 有新版本时显示 **升级到 vX** → 需要回退时点击 **回退到 vX**。成员插件市场仍只显示服务器已安装项目，成员各自的启用选择在升级中保留。也可以在管理 API 操作：

| 方法与路径（全局管理员） | 请求 | 说明 |
| --- | --- | --- |
| `GET /api/admin/plugins/moli/update` | — | 当前/上一/最新版本、是否可升级/回退、进度、最近错误与目标列表；`GET /api/admin/plugins` 的 `moliUpdate` 同值 |
| `POST /api/admin/plugins/moli/check` | 无 body | 查询官方最新稳定版并持久化结果；可在安装前检查，返回更新后的状态 |
| `POST /api/admin/plugins/moli/upgrade` | `{ "expectedVersion": "1.1.39" }` | 只有服务器已安装 `ll-moli` 才能升级；`expectedVersion` 必须等于检查时保存的最新版，否则 409 `MOLI_VERSION_CHANGED`；已是最新 409 `MOLI_ALREADY_LATEST` |
| `POST /api/admin/plugins/moli/rollback` | 无 body | 回到保留的上一已验证版本；没有上一版本 409 `MOLI_NO_PREVIOUS`；返回更新后的状态 |

**更新渠道和信任**：检查仅向 `https://api.github.com/repos/lexmount/moli/releases/latest` 请求最新稳定发布（draft/prerelease 拒绝），要求 `vX.Y.Z` 标签、五个目标各自的官方归档名都恰好出现一次、每项有有效大小（≤160 MiB）和 GitHub `sha256:` 摘要。下载 URL 不由响应里的任意链接决定，而是由服务器按固定的 `https://github.com/lexmount/moli/releases/download/v<版本>/<归档名>` 构造；不接受管理员输入 URL、npm 包、镜像或本地归档作为此更新渠道。每份归档逐个核对已声明大小与 SHA-256，再用 `Bun.Archive` 只取预期的 `moli-v<version>-<rust>/<binary>` 条目，限制解包后二进制大小并重算哈希，再生成/校验 gzip 哈希。全部五个目标通过后才写版本清单并切换；任何一步失败都不改变当前版本，错误写入状态供 UI 查看。

**持久化与回退**：状态在 `<dataDir>/plugins/runtime/moli-update-state.json`，保存 `current`、`previous`、`latest`、`lastUpdate`；已下载目标在 `.../moli-packages/<version>/<target>/moli-<target>.gz` 与 `.../moli-packages/<version>/manifest.json`，物化目录在 `.../moli/<version>/<target>/`。升级把旧 `current` 记为 `previous`（只保留最近一个上一版本）；回退先重读并核对上一版本 gzip 的大小和 SHA-256，损坏则 409 `MOLI_PREVIOUS_CORRUPT` 且不切换；回退成功后清空 `previous`。切换会同步服务器插件记录的 `version` 与已安装目录的 `package.json`，下次任务物化对应运行时；下载缓存不因回退删除。

**员工电脑获取升级版**：服务器仍不下发自己的插件路径或任意可执行文件。对非默认版本的 `ll-moli`，`host:run.job` 带 `moliRuntimeVersion` 和 `moliRuntime`（version、target、binary、binarySha256、gzipSha256、gzipSize 等校验清单）；主机必须先在 `host:hello` 声明 `capabilities: ["moli-runtime-download"]`（v1.11.0 完整客户端具备）。旧客户端收到升级版任务会明确失败并提示先升级 LANLink 客户端，不会静默回退旧的 Moli。主机用登记时的专属主机 token 请求 `GET /api/ai/hosts/moli-runtime?version=<版本>&target=<目标>`，只接受服务器当前缓存且清单匹配的 gzip，按 `content-length`/声明大小与 SHA-256 双重校验，存到 `<userData>/ai-host/features/packages/<version>/<target>/` 后按同一清单物化；后续缓存命中不重复下载。随包默认 `1.1.38` 仍直接用客户端自带的 `resources/moli/moli-runtime.gz`，不需要在线下载。管理员尚未升级时，旧 v1.10.0 完整客户端可继续使用随包运行时；服务器升级后旧客户端必须更新。

**边界**：这是管理员手动触发的前台更新，不是后台自动更新或无人值守升级；检查/下载需要服务器能访问 GitHub。信任根是 GitHub 的官方仓库发布与提供的大小/摘要，不是独立代码签名；GitHub 账号/发布被篡改或服务器数据目录被有写权限的人篡改时，单靠本功能不能建立真实性，应保护服务器与发布账户。升级 `ll-moli` 不等于其他上传插件获得自动更新。当前没有逐个目标增量下载、断点续传或指定旧版下载；因此升级前要有足够磁盘空间与稳定网络。

### 4.4 Moli 子进程隔离

- Moli 子进程只继承白名单环境：`PATH`、`SYSTEMROOT`、`WINDIR`、`COMSPEC`、`HOME`、`USERPROFILE`、`TEMP`、`TMP`、`LOCALAPPDATA`、`APPDATA`、`LANG`、`LC_ALL`、`TZ`、`SSL_CERT_FILE`、`SSL_CERT_DIR`、`CURL_CA_BUNDLE` 和标准代理变量（`HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY`/`NO_PROXY`）。不会继承 `DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`DSH_*`、`LANLINK_MOLI_BIN` 等敏感/内部变量。
- URL 只允许 `http`/`https`，禁止内嵌用户名/密码。始终传 `--block-private-networks`，阻止员工/网页提示把浏览器引向 LAN、localhost、元数据地址或其他私网。该选项由 Moli 自身实现；LANLink 没有另行做 DNS 重绑定防护，因此它不是面向恶意公网的独立沙箱，仍需管理员保持 Moli 版本/哈希固定并评估执行环境网络。
- 不提供 cookie、登录态、浏览器 profile、截图、PDF、表单、点击或文件下载。只读取页面；这不保证各搜索/新闻站点不会拦截自动化访问。
- 网页内容是外部数据。工具描述与技能提示将其标记为不可信；模型仍可能受提示注入影响，所以不要为了 Agent 方便把生产密钥或敏感内部资料交给公开网页服务，并应配置最小化的模型/网络权限。
- 输出上限：Moli stdout 8 MB；`moli_fetch` 正文 24,000 字符；`moli_search` 合计 28,000 字符、搜索词 300 字符。错误 stderr 只保留末尾约 700 字符用于说明。
- 本功能没有账户级调用配额、每日 token/请求次数上限、网站白名单或内容审计日志之外的网页存档。它在员工任务正常的 DSH 运行边界里执行，随任务超时/取消结束；并发查询也会消耗员工电脑 CPU/网络和模型额度。

## 5. 排错

| 现象 | 排查 |
| --- | --- |
| 插件市场没有 Moli | 管理员是否已在「插件市场管理」安装 `ll-moli`？客户端需刷新市场；只有已安装的条目才返回给成员。 |
| 员工说不会搜索/没有工具 | 发起任务的真人账号是否已点「为我的 AI 启用」？管理员是否安装？员工是否绑定并在线？随包默认能力需要 v1.10.0 及以上的完整客户端；服务器已升级到新 Moli 时，还必须更新到支持 `moli-runtime-download` 的 v1.11.0 及以上完整客户端。 |
| 「此客户端未内置 Moli 浏览器运行时」或「压缩包校验失败」 | 客户端安装包不完整/被修改或平台不支持。请重新用官方 v1.11.0 安装包覆盖，不要手工替换 `resources/moli/moli-runtime.gz`。 |
| 「该电脑的 LANLink 客户端不支持在线获取新版 Moli 运行时」 | 服务器已升级 Moli，但这台员工电脑的客户端旧于 v1.11.0。更新并重启该电脑的完整 LANLink 客户端后重试；随包旧运行时不会冒充新版。 |
| 「服务器上没有适用于该电脑的 Moli … 运行时」 | 服务器缓存里没有该主机平台/架构的对应目标。管理员确认升级成功、状态已显示新版本并保留五个目标；必要时再检查更新并重新升级。 |
| 「发现新版本」但升级按钮不可用 | 先安装 `ll-moli`；还要确认管理员登录、检查后 `expectedVersion` 未变化。升级/检查进行中会显示忙状态，一次只能执行一个操作。 |
| 检查更新/升级失败 | 看面板的「上次操作未成功」：网络/GitHub 响应、大小或 SHA-256 不匹配、归档内容异常、磁盘空间或版本冲突都不会切换当前版本。修复网络后重试；上次错误不会改变可继续使用的旧版本。 |
| `Moli 读取超时` / 退出码非 0 | 目标站点反爬、联网失败、DNS/TLS、证书、代理或需要登录。可换公开来源/格式 `semantic_tree_text`；确认网络与系统 CA。 |
| Windows TLS 报 Schannel `SEC_E_NO_CREDENTIALS` | 这是测试主机证书/凭据环境限制；LANLink 不放宽证书校验，也不加 `--insecure-disable-tls-host-verification`。修复系统证书/代理配置或换网络。 |
| 内网文档打不开 | 预期：工具明确禁止私网地址，不能通过参数关闭。请由管理员把内容复制到公开可达位置或在 DSH 其他受控工具中处理。 |
| 搜索某引擎失败或缺结果 | 搜索引擎可能限流或改版；在 `engines` 指定其他引擎（如 `ddg,yahoo,baidu`），或直接 `moli_fetch` 已知 URL。 |
| 任务取消后仍有子进程 | 工具向 Moli 发 SIGKILL；确认客户端/服务端仍在运行，检查操作系统是否残留 `moli` 进程。当前没有任务中心级的强制终止入口。 |

## 6. 验证说明与限制

- 单元/集成测试：`tests/moli.test.mjs` 5 个用例、93 条断言（默认离线；`LANLINK_MOLI_LIVE=1` 时最后一个真实读取用例执行）覆盖原有安装、启用、随包运行时物化与 live 读取；`tests/moli-update.test.mjs` 7 个用例、212 条断言覆盖官方发布解析、管理员鉴权/检查、篡改摘要和版本冲突拒升级、五目标升级与缓存物化、旧主机能力门禁、员工主机下载升级运行时与复核、回退及损坏回退保护（全部使用本地模拟发布与测试二进制，不依赖外网）。
- v1.11.0 的更新检查与升级用 mock GitHub release（测试版本 `1.1.39`/`1.1.40`、五个小归档）验证，不把模拟包当作真实 Moli 可执行文件；发布时官方最新稳定版仍是 `1.1.38`，没有真实线上跨版本升级可测，也没有在真实员工电脑上完成新版本下载 E2E。`tests/moli-update.test.mjs` 的完整性、签名/授权和下载/回退路径都通过真实 HTTP 服务与主机 WebSocket 跑通。
- `tests/plugins.test.mjs` 内置清单断言已更新为 4 个；`tests/ui-smoke.mjs` 管理后台目录展示 4 个内置插件，验证 Moli 卡片有员工说明，且未安装时成员市场不显示 Moli。
- 真实 Moli v1.1.38 Windows 二进制曾以 `moli fetch --dump markdown --wait done --timeout-ms 25000 --block-private-networks http://example.com` 成功输出中文 markdown；物化后的插件在 Bun 中通过 `@deepseek-ai/dsh-tools` `defineTool` 注册并真实执行成功。
- **没有完成**：真实在线搜索/HTTPS 学习链路（本机 Windows Schannel 对公网 HTTPS 报凭据错误，HTTP 读取成功）；真实 LLM Key 驱动 Agent 主动调用；Linux/macOS 实机执行 Moli；多个员工并发/长时间网页任务或网络攻击测试。搜索工具仅验证参数校验与代码路径，不能把本次构建描述为已在线验证所有搜索源。
- 详见 [VERIFICATION.md](VERIFICATION.md) 当前 v1.11.0 节。上游项目：https://github.com/lexmount/moli/releases/tag/v1.1.38 。
