# 邻语 LANLink 验证记录

## v1.1.0 — 当前版本（2026-12-24）

验证目录：`E:\dsh model\lanlink`；环境：Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2、electron-builder 26.18.0、happy-dom 21.0.4。

### 结论

- `bun run test:all` 退出码 0：**20 通过、0 失败、311 条断言**（`tests/api.test.mjs` 13 + `tests/ai.test.mjs` 4 + `tests/ai-host.test.mjs` 3）；随后 **13 个 UI 冒烟流程全部通过**，0 条 console.error。
- `bun run test:ai-host`：3 通过、0 失败、49 条断言。`bun run test:client`：首次连接 LAN 地址后保存并重启、重启后带安全来源开关直接加载这两个分支均 PASS。
- v1.1.0 exe 已构建，并通过版本、哈希、内嵌前端、asar 内容和编译后服务端 HTTP 验证（见下）。
- **仍未验证**：真实 Chromium/Electron 窗口、真实麦克风/摄像头、WebRTC/通知、真实双机网络、真实模型调用成功。AI 的端到端 UI 测试使用真实 API/WS 和模拟设备主机结果；DSH 适配用**无效测试 key**只验证到 `initialize`，没有发出成功的模型调用。详见下文“边界”。

### AI 自动化覆盖

- `tests/ai.test.mjs`（4 个用例）：管理员 AI 设置、加密公司 Key、个人 BYOK；创建人格代理且为隐藏影子用户；设备主机带人格/用户 Key 执行任务、会话恢复与离线队列；吊销主机、清除个人 Key 和停用代理。
- `tests/ai-host.test.mjs`（3 个用例）：令牌仅保存磁盘不回传列表、连接/串行任务/单设备运行时路径覆盖；失败脱敏、登出暂停、恢复与移除吊销；加载持久化主机、拒绝畸形 URL/token。
- `tests/ui-smoke.mjs` 新增第 11–13 步：管理员配置 AI 设置、公司 Key 尾号不回显、创建人格代理；Alice 保存个人 Key、选用设备主机、发送文字并看到模拟主机返回的回复；退出后在第二设备登录恢复同一会话、提示与 AI 回复。UI 冒烟的第 12 步使用脚本控制的测试主机通过真实 `/api/ai/hosts/ws` 接收 `host:run` 并回发 `host:result`，**未启动真实 DSH 或真实模型**。
- DSH 适配探针：用真实 Node.js + `@deepseek-ai/dsh@0.3.0-rc.4`（外部测试依赖，不在锁文件）和无效测试 Key 成功完成 `initialize`；对 `sdk-minimal` 使用生成的 `--patch` 后，shell/terminal/文件工具与日志上传行被禁用（`initialize` 仍成功）。这不能证明真实提供商返回、多轮模型质量或长会话。
- DSH 成功路径、错误脱敏和主机管理只由注入的假 `runJob`/测试主机验证；自动重启与安全来源白名单仅由 Electron 主进程 mock 验证。

### v1.1.0 构建与产物

最终构建：`bun run web:build` → `bun run web:embed` → `bun run build:server` → `bun run build:client`。前端：`web/dist/assets/app.js` 466381 字节（SHA-256 `261853A0B6F5388E4B15AC9DA322066BF6D0C2E46440F302DB8A79149D6DBD2C`）、`web/dist/assets/app.css` 102723 字节（`9F3461FFCD72F4362BB9EC46788C0D65505E50DCD3A5924A89330EC08B3FE316`）、index.html 519 字节；嵌入 3 个文件、569623 字节。

| 产物 | 字节数 | SHA-256 | FileVersion |
| --- | ---: | --- | --- |
| `release\LANLink-Server.exe` | 163,185,152 | `B8493D850B4E8C5AF238259D99AA9C47EA76C23257C5B8B3C009CCEDA1C59CB4` | 1.1.0.0 |
| `release\LANLink-Client.exe` | 110,636,972 | `C3A894FD948DE91AD9C7D3BB110AF97F425203CC03D9EFFA58433151C38A6FDB` | 1.1.0 |
| `release\SHA256SUMS.txt` | 170 | 与上面两个 exe 哈希一致 | — |

- `release\LANLink-Server.exe --version` 输出 `LANLink Server 1.1.0`。以它临时运行在 `127.0.0.1:3227`（随机临时的隔离数据目录）时，`/api/health` 返回 `{ok:true,name:"LANLink",version:"1.1.0"}`；`/api/public/config` 的 `version` 为 `1.1.0` 且包含 `ai:{enabled:true,allowPersonalKeys:true,model:"deepseek-v4-flash"}`；服务端实际返回的 `/assets/app.js` 与 dist/嵌入资源的 SHA-256 一致（466381 字节）。
- `build-out\win-unpacked\resources\app.asar` 含 `client/main.cjs`、`preload.cjs`、`connect.html`、`shared/ai-host.mjs`、`shared/dsh-proc.mjs`、`package.json`；内嵌 package version 为 1.1.0、main 为 client/main.cjs。解包检查的 main.cjs 含 `ensureAiHostManager` 与 `ai-host-status`，preload 含 `aiHostsList`，ai-host.mjs 12115 字节。`node --check client/main.cjs` 通过。两个 exe 均未签名。
- 验证临时服务端已停止，3227 端口已关闭；临时数据目录位于忽略的 `.tools`。

### 边界

- 本版本的 DSH 运行时**不是** npm 锁文件或 exe 内置依赖；管理员需安装兼容的 Node 与官方 `@deepseek-ai/dsh`（README/docs/AI.md 提供步骤）。AI 只接受文字消息、仅单聊；不支持群 AI、文件/图片理解、流式、取消、逐用户配额或真实搜索。DSH 工具在生成的 patch 中被禁用（只做对话型人格），不是多租户 OS 级沙箱；选择设备主机时该次解密的 Key 会随明文 ws 发送给该设备（可信设备约束见 SECURITY.md）。
- 真实 Chromium/Electron 窗口仍未在本沙箱启动成功，因此没有像素截图、真实点击、浏览器兼容性或真实设备主机 Electron UI 的验证。Vue 结论仅来自 happy-dom + 生产构建。
- 真实模型 API Key 成功调用、长对话、供应商错误、设备主机实际运行 DSH 子进程与模型成功回复、真实自动重启/系统通知/音视频均未端到端验证。
- 未做双机局域网、防火墙实机、长时间稳定性或签名验证。v1.0.0 的所有历史边界仍适用（见下）。

---

## v1.0.0 — 历史验证记录（2026-12-23）

验证日期：2026-12-23（UTC+8）
验证目录：`E:\dsh model\lanlink`
环境：Windows x64、Bun 1.5.0、Node.js 26.13.1、Electron 45.8.2、electron-builder 26.18.0、happy-dom 21.0.4。

## 结论

- 服务端 API / WebSocket 自动化测试：**13 通过、0 失败、154 条断言**。
- Vue 3 生产 bundle + 真实 HTTP/WebSocket 服务端的无浏览器 UI 冒烟：**10 个流程全部通过**，期间捕获到 **0 条** `console.error`。
- 两个最终 exe 已生成并通过基础检查：`release\LANLink-Server.exe` 能报告版本，能启动服务并返回内嵌的最新前端资源；`release\LANLink-Client.exe` 的 app.asar 包含最新 `client/main.cjs`、`preload.cjs`、`connect.html`。
- **尚未验证**：真实 Chromium / Electron 窗口的像素级界面、真实麦克风/摄像头录音、WebRTC 音视频通话、系统通知与多机局域网连接。当前执行沙箱阻止了 Chromium/Electron 窗口启动；相关结论与边界见下文。

## 1. API / WebSocket 测试

命令（在 `E:\dsh model\lanlink` 下，Bun 1.5.0）：

```powershell
bun test tests
```

结果：`13 pass / 0 fail / 154 expect() calls / Ran 13 tests across 1 file. [831.00ms]`，退出码 0。
测试启动真实 `createLanLinkServer`（临时数据目录、端口 0），用 `fetch` 与真实 WebSocket 客户端走 HTTP API 和 `/ws`。

`tests/api.test.mjs` 的 13 个用例：

1. health and public config — 健康检查、公开配置不泄露敏感词、鉴权。
2. admin builds departments and users — 部门树、管理员创建员工、通讯录返回部门名。
3. registration gated, then community registration works — 注册受后台开关控制、社区注册、重名 409。
4. passwords, profile, preferences and session logout — 多设备会话、改密、资料、通知偏好、退出其他设备/全部设备。
5. direct conversation, text, censor, reply, read receipts — 单聊、文字、敏感词掩码、回复、已读回执。
6. group creation, members, mentions, permissions, mute and roles — 建群、成员、@提及、权限、禁言、群管理员角色。
7. search, history pagination, admin group overview — 历史分页、搜索、管理员群总览。
8. file upload, inline preview headers, range, media message — 上传、内联预览响应头、Range 请求、媒体消息。
9. friendships and friend-only-group restriction — 好友申请/接受/删除、仅同群成员可加好友限制。
10. ban blocks login and existing tokens; unban restores login — 封禁使 token 失效并禁止登录，解封恢复。
11. websocket presence, message events, read receipts, calls — WebSocket 在线状态、消息事件、已读、通话信令。
12. owner leaving transfers ownership; group disband and create-group setting — 群主退出转让、解散、普通成员建群开关。
13. departments cycle protection and cleanup — 部门循环父子保护与删除约束。

## 2. Vue UI 冒烟测试（happy-dom）

命令：`bun run test:ui`（即 `bun tests/ui-smoke.mjs`）。
方式：启动真实服务端（临时数据目录、随机端口），在 happy-dom 窗口加载**生产构建** `web/dist/assets/app.js`，使用真实 HTTP API 和真实 WebSocket，再通过 DOM 事件驱动界面。仅对 happy-dom 缺少的布局 API（如 `scrollIntoView`、`getBoundingClientRect`）提供最小 stub，并 stub 了 `confirm` 为同意。**它不是真实浏览器渲染测试**。

最终一次结果：`UI SMOKE PASSED: 10 steps`，退出码 0，`no Vue/app console.error calls during UI flow (got 0)`。

覆盖的 10 个流程：

1. 首次启动、登录页、admin 登录；验证标题、设备名输入、首次登录强制改密提示、账号安全页签自动打开、WebSocket 已连接。
2. 在 ProfileDialog 中修改初始管理员密码；验证校验与 `mustChangePassword` 清零。
3. 在 AdminView 保存站点名称、社区模式、开放注册；验证 `state.config` 与文档标题同步更新。
4. 通过管理员 API 创建部门与 Alice/Bob 两名员工；目录状态实时更新。
5. DirectoryView 搜索 Alice，点“发消息”进入单聊，发送文字，DOM 显示消息；发送含敏感词内容后自动掩码。
6. NewChatDialog 选择两名成员创建群聊，发送带 `@Alice 陈` 的消息，验证 mention id、群成员 3 人、群出现在会话列表。
7. 管理员群聊管理页显示新群及成员详情。
8. 退出管理员，登录 Alice，强制首次改密；验证可见群聊、与管理员单聊、未读数。
9. Alice 打开与管理员单聊，看到历史及被掩码消息，通过 Composer 回复。
10. 退出 Alice，在开放注册后由登录页自助注册 Charlie；验证社区模式与 member 角色。

`bun run test:all` 在 2026-12-23 15:42:38 合并运行了以上两套测试，退出码 0。

## 3. 构建与产物检查

| 产物 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `release\LANLink-Server.exe` | 163,063,808 | `CA08F460A372AE31F8A71AFC9BE3B73C8A19DDF1269493E356E83C796125FBFE` |
| `release\LANLink-Client.exe` | 110,626,125 | `84C0133F4B3F4138E955D7B83666C31C6E0B88FF89D330CF107C9B62F85B5F60` |

- `release\LANLink-Server.exe --version` 输出 `LANLink Server 1.0.0`，退出码 0。
- 以 `release\LANLink-Server.exe` 在 `127.0.0.1:3210` 运行后，`GET /api/health` 返回 `{ok:true,name:'LANLink',version:'1.0.0'}`；服务端实际返回的 `/assets/app.js` SHA-256 为 `D4FB09BA2628593E7DD0CE34DBE6E36E60FFEEF47B09F06FAAED188836A346FD`，与 `web/dist/assets/app.js` 及 `server/src/embedded-web.mjs` 中内嵌资源完全一致。
- `LANLink-Client.exe` 的 `app.asar` 已确认包含更新后的 `client/main.cjs`（含安全来源白名单逻辑 `needsLanMediaFlag`）、`preload.cjs`、`connect.html`；exe 文件版本 1.0.0，ProductName 为 LANLink-Client。
- `node --check client/main.cjs` 通过。
- Electron 主进程的局域网安全上下文逻辑用 Electron mock 验证了两个分支（`bun run test:client`，即分别执行 `node scripts\verify-client-main.cjs first` 与 `node scripts\verify-client-main.cjs saved`）：
  - 首次连接 `http://192.168.50.20:3210`：保存地址，`connect` 返回 `{ok:true,url,restarting:true}`，调用 `app.relaunch({execPath: PORTABLE_EXECUTABLE_FILE})` 后 `app.exit(0)`；
  - 已保存该地址后启动：启动阶段为 `unsafely-treat-insecure-origin-as-secure` 加入该来源，并直接 `loadURL('http://192.168.50.20:3210/')`，不重启。

## 4. 未能验证的部分（重要）

1. **真实 Chromium / Electron 窗口没有启动成功。** 当前沙箱下 Electron 启动后出现 `FATAL:mojo\public\cpp\platform\platform_channel.cc:112 Check failed: . : 拒绝访问 (0x5)` 等沙箱访问错误（含 `--no-sandbox` 尝试），Edge 的自动化访问也未获授权。因此没有做真实像素级截图检查、实际点击遍历或浏览器兼容性验证。UI 结论仅来自 happy-dom + 生产 bundle 的冒烟测试。
2. **真实媒体与系统能力未做端到端测试。** 麦克风/摄像头采集、MediaRecorder 语音、WebRTC SDP/ICE 建链与实际音视频、Electron 的系统通知、提示音、通知权限弹窗均未在真实设备上验证；仅 API 层覆盖了通话信令与文件 Range。
3. **客户端自动重启与安全来源白名单只经过 mock 验证**，尚未在真实便携版 exe 上完成首次连接 → 重启 → 登录的实测。首次在真机运行 `LANLink-Client.exe` 时建议确认这一点。
4. **没有做真实双机局域网连接、Windows 防火墙放行或长时间稳定性测试**；HTTP/WS 测试都在 `127.0.0.1` 的临时端口完成。
5. 两个 exe 均**未做代码签名**（electron-builder 日志显示 signing skipped），Windows SmartScreen 可能提示；文件哈希见上表。
6. 其他范围边界见 `README.md` 的“安全边界与已知限制”：仅 Windows x64 exe、无移动推送、无 HTTPS 配置、WebRTC 无 TURN、通话 1 对 1 等。

## 5. 复现

```powershell
cd 'E:\dsh model\lanlink'
bun run test:all
node scripts\verify-client-main.cjs first
node scripts\verify-client-main.cjs saved
Get-FileHash .\release\LANLink-Server.exe, .\release\LANLink-Client.exe -Algorithm SHA256
```

测试使用临时目录与随机端口，不会改动 `release\` 下的交付文件。