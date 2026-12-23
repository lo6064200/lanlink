# 架构设计

邻语 LANLink 的目标是在可信局域网中**零外部依赖**地运行即时通讯：一台机器上的单个 Bun 进程同时提供 API、WebSocket、SQLite 持久化和内嵌的 Vue 3 Web 界面；Windows 用户也可以用 Electron 便携客户端连接它。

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
- 部署形态为一个 Windows x64 可执行文件服务端 LANLink-Server.exe，前端资源已内嵌。

## 服务端组件

| 文件 | 职责 |
| --- | --- |
| server/src/index.mjs | 解析命令行 / 环境变量，启动 HTTP 服务，打印本机与局域网地址，初始化数据目录 |
| server/src/app.mjs | createLanLinkServer：路由表、鉴权、权限、DTO、文件存取、WebSocket 与通话信令 |
| server/src/db.mjs | bun:sqlite 打开、PRAGMA、SCHEMA、默认设置、初始 admin 账号 |
| server/src/security.mjs | scrypt 密码哈希与 timingSafeEqual 校验、随机令牌、SHA-256 token 摘要、UUID |
| server/src/util.mjs | HttpError、JSON 响应、设置读取、敏感词掩码、输入校验等 |
| server/src/embedded-web.mjs | 由 scripts/embed-web.mjs 从 web/dist 生成，不提交到 Git |

createLanLinkServer 返回 { server, db, port, hostname, dataDir, uploadDir, bootstrap, stop, version }；测试使用 port: 0 让系统分配空闲端口。编译产物由 scripts/build-server.mjs 调用 Bun 的 --compile 生成。

### 请求生命周期

1. Bun.serve 的 fetch 处理器解析 URL，先匹配 /ws 升级；其余请求按路由表正则匹配 /api/*。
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
| settings | key / value 文本，存站点名称、模式、注册与群开关、最大上传、敏感词 |
| departments | id、name、parent_id、sort_order、created_at |
| users | id、username UNIQUE NOCASE、password_hash、nickname、signature、avatar、role、banned、ban_reason、department_id、title、notify_sound、notify_desktop、must_change_password、last_seen_at、created_at |
| sessions | id、user_id、token_hash UNIQUE、device、last_seen_at、created_at；登录令牌有效直到登出、改密、重置或封禁 |
| conversations | id、type（direct / group）、name、owner_id、announcement、muted_all、direct_key UNIQUE、created_at、updated_at |
| conversation_members | 复合主键 (conversation_id, user_id)；role（owner/admin/member）、joined_at、muted_until、last_read_id、pinned、muted |
| messages | 自增 id、conversation_id、sender_id（NULL 为系统消息）、type（text/image/voice/video/file/system）、content、file_id、reply_to_id、mentions JSON、filtered、created_at、revoked_at、revoked_by；索引 (conversation_id, id) |
| files | 文本 UUID 主键、name、mime、size、storage_name（uuid.bin）、uploader_id、duration、created_at |
| friendships | id、requester_id、addressee_id、status（pending / accepted）、created_at、responded_at；要求二者组合唯一 |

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

## WebSocket 与实时状态

- 连接地址 ws://<server>:3210/ws?token=<token>。升级前同样通过 session token 校验；失败返回 HTTP 400 JSON。
- socketsByUser: Map<userId, Set<WebSocket>> 支持同一账号多设备；wsMeta 记录每个连接的 userId、sessionId。
- 首个连接上线时向所有连接广播 presence:update online=true；最后一个连接关闭时写入 last_seen_at 并广播 online=false、lastSeenAt。
- 每个连接打开时收到 hello { onlineUserIds: [...] }。客户端发送 ping，服务端回 pong。
- 服务端广播事件包括：message:new、message:update、conversation:new、conversation:update、conversation:read、conversation:deleted、presence:update、directory:update、user:update、settings:update、friend:update、session:revoked。客户端收到事件后局部更新状态，必要时重新拉取。
- 退出、退出其他设备、密码修改、封禁等会向被撤销的设备发送 session:revoked 并关闭其 WebSocket（封禁 code 4001，登出 code 4002）。WebSocket 不可用或断开时，客户端重连并做增量 / 全量同步。

## 1:1 通话信令

- 通话状态保存在服务端内存 Map（callId -> 参与者、mode、status、createdAt）；服务端不处理媒体，媒体通过 RTCPeerConnection 在两端 P2P 传输（iceServers 为空，无 STUN/TURN）。
- 客户端通过 WebSocket 发送：call:invite（toUserId、mode audio/video）、call:accept、call:decline、call:end、call:offer（sdp）、call:answer（sdp）、call:ice（candidate）。
- 服务端发送：call:ringing、call:invite（含 fromUser 摘要）、call:accepted、call:declined、call:unavailable、call:ended；仅在 accepted 后转发 offer / answer / ice。
- 未接通的邀请 60 秒后由每 15 秒的 sweep 清理并通知双方 timeout；未在内存中的 callId 得到 call:ended reason=not_found；同一账号其他设备在接听后收到 call:ended reason=answered_elsewhere；连接断开时结束该用户的通话。
- 服务端重启会丢失进行中的通话；这是纯内存设计，不持久化 call 记录。

## Web 前端

- 源码：web/src/main.js、App.vue、components/*.vue、store/index.js、utils/http.js、utils/notify.js、utils/format.js、styles.css。
- 用一个 Vue reactive 状态 store（不引入 Vue Router / Pinia）；各组件读取 state 并调用 store 导出的动作。state 中包括会话列表、当前会话与成员、消息、通讯录、好友、管理后台数据、在线表、通知与弹窗 UI 状态。
- HTTP 封装在 utils/http.js：TOKEN_KEY = lanlink.token，token 存在浏览器 localStorage；附 Bearer 头；文件 URL 携带 ?token= 供图片、音频、视频、下载使用；uploadFile 用 XHR 显示上传进度。
- 登录后 boot() 拉取设置 / org / conversations / friends 并 connectWS；token 失效处理为清除本地会话回到登录页。
- 消息渲染：MessageItem 按 type 渲染文本、图片（灯箱）、语音（VoiceBubble）、视频、文件卡片；支持回复引用、@ 高亮、撤回、右键/按钮操作。Composer 负责文本输入、表情面板、图片、文件、语音录制、粘贴截图和拖拽上传。
- 窗口为窄屏时，Sidebar 和主内容之间使用移动端 pane 切换；手机浏览器直接使用同一 H5。
- Web 构建：scripts/build-web.mjs 用 Bun.build，对每个 .vue 使用 @vue/compiler-sfc 编译 template 与 script，再交由 vue/dist/vue.esm-bundler.js 运行时编译 / 挂载；没有单独 Vite 开发服务器。

## Electron 桌面外壳

- client/main.cjs：BrowserWindow、菜单、IPC、服务器地址保存、探测与导航；contextIsolation: true、nodeIntegration: false、sandbox: true，并只通过 contextBridge 暴露受限 API。
- client/preload.cjs：暴露 window.lanlinkDesktop 的 getConnectState、probeServer、connect、openConnect、openExternal 等；不暴露 Node / ipcRenderer 本身。
- client/connect.html：首次连接页面；输入服务器地址（可省略 http://），调用 /api/health 校验 name=LANLink；
- 服务器地址保存在 Electron userData 下的 lanlink-desktop.json，不保存 LANLink 密码。支持单实例锁、记住服务器、Ctrl+Shift+S 切换服务器。
- Chromium 要求 HTTPS 或 localhost 才允许麦克风 / 摄像头 / 通知。对局域网 HTTP 地址，主进程在成功探测后把该 origin 加入 unsafely-treat-insecure-origin-as-secure 并 app.relaunch() / app.exit(0) 一次；重启后按保存的服务器直接打开页面。
- 桌面版只分发 Windows x64 便携包；electron-builder 配置在 package.json 的 build 字段，产物为 build-out / release 的 LANLink-Client.exe。

## 构建与部署

~~~text
web/src  ──(scripts/build-web.mjs)──▶  web/dist  ──(scripts/embed-web.mjs)──▶  server/src/embedded-web.mjs
                                                                                       │
                                                                           scripts/build-server.mjs
                                                                                       ▼
                                                                               release/LANLink-Server.exe

client/ + electronDist ──(scripts/build-client.mjs)──▶ release/LANLink-Client.exe
~~~

- 两个 exe 均为未签名构建；release/、build-out/、web/dist、embedded-web.mjs 是生成物，被 .gitignore 排除，发布时由 GitHub Releases 附件或本地构建提供。
- 服务端单进程：Bun HTTP + WebSocket + SQLite；适合小型团队 / 可信局域网。没有多实例水平扩展、外部消息队列、Redis 或对象存储适配。
- 数据持久化在本地目录；部署者负责备份与文件系统权限。只有 HTTPS/TLS 反向代理是部署者选项，程序本身不管理证书。

## 安全边界与已知限制

- 传输为明文 HTTP/WS；消息没有端到端加密；请只在可信内网使用，不要把 3210 直接暴露到公网。
- 密码使用 scrypt 加盐存储，登录 token 只保存 SHA-256 摘要；但令牌由前端 localStorage 保存，XSS 风险需由部署和代码审查共同管理。
- 没有登录限流、MFA、单点登录、审计日志或合规报表；安全配置后的公开部署需额外评估。
- 文件接口的成员校验缺口（见上文“文件”）以及没有 HTTPS，是当前版本的实际边界。
- 无离线移动推送、无群通话、无 TURN、无屏幕共享；浏览器媒体权限受安全上下文限制。
- 真实 Chromium 窗口和双机 WebRTC 的实网测试未在当前验证环境执行；参见 [VERIFICATION.md](VERIFICATION.md)。
