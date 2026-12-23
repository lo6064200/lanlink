# HTTP 与 WebSocket API

本文件描述邻语 LANLink v1.0.0 的 HTTP JSON API、文件传输接口和 WebSocket 事件。功能背景见 [FEATURES.md](FEATURES.md)，内部实现与权限模型见 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 约定

- 默认服务地址：`http://<服务器>:3210`。REST 前缀为 `/api`；Web UI 与 API 同源，无 CORS 配置、无需单独配置前端地址。
- JSON 请求使用 `Content-Type: application/json`。普通 JSON body 最大 2 MB；上传接口另算（默认 50 MB，可配 1–200 MB）。
- 除“公开接口”外，REST 请求需要 `Authorization: Bearer <token>`。登录/注册返回的 `token` 即此处令牌。`?token=<token>` 仅限于文件内容 `GET /api/files/:id/content` 和 WebSocket `/ws`。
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
         title, banned, online, createdAt, lastSeenAt }
AdminUser = User + { banReason }                        // 仅管理员目录/管理接口
Self = User + { notifySound, notifyDesktop, mustChangePassword }

Department = { id, name, parentId, sortOrder, createdAt }
File = { id, name, mime, size, duration, uploaderId, createdAt }

Member = { id, role, joinedAt, mutedUntil, lastReadId, pinned, muted,
           username, nickname, avatar, signature, title, departmentId, departmentName,
           globalRole, banned, online, lastSeenAt }    // role = owner|admin|member
Conversation = { id, type, name, ownerId, announcement, mutedAll, createdAt, updatedAt,
                 myRole, pinned, muted, lastReadId, unread, lastMessage, peer,
                 memberCount, onlineCount, lastActivityAt }  // type = direct|group

Message = { id, conversationId, senderId, sender, type, content, fileId, file,
            replyToId, replyTo, mentions, filtered, createdAt, revokedAt, revokedBy, readCount }
Message.sender = { id, nickname, username, avatar, role } | null    // 系统消息为 null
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

## 公开接口

| 方法与路径 | 请求 | 响应 |
| --- | --- | --- |
| GET /api/health | — | `{ ok, name: "LANLink", version, time }`；探测服务器时校验 `name` |
| GET /api/public/config | — | `{ siteName, mode, allowRegistration, allowUserCreateGroup, friendOnlyGroupMembers, maxUploadMb, version }`（不含 `sensitiveWords`） |
| POST /api/auth/login | `{ username, password, deviceName? }` | `{ token, user: Self }`；错误 401 `BAD_CREDENTIALS`、403 `BANNED` |
| POST /api/auth/register | `{ username, password, nickname?, deviceName? }` | `{ token, user: Self }`；需 `allowRegistration`，否则 403 `REGISTRATION_CLOSED`；重名 409 `USERNAME_TAKEN` |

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

通讯录默认不返回被封禁账号；管理员请求 `/api/org` / `/api/users` 时能看到封禁账号的 `banReason`。用户列表会带 `departmentName`、`online`。

## 管理后台（均需全局管理员）

除 `GET /api/admin/groups` 外，请求和响应均见下表。

| 方法与路径 | 请求 body | 响应 |
| --- | --- | --- |
| GET /api/admin/settings | — | `{ siteName, mode, allowRegistration, allowUserCreateGroup, friendOnlyGroupMembers, maxUploadMb, sensitiveWords }` |
| PUT /api/admin/settings | 上述设置字段任意子集；`mode` 为 `enterprise/community`，`maxUploadMb` 1–200，`sensitiveWords` 为 ≤5000 字符字符串（按换行、逗号、顿号、分号分隔） | 更新后的管理设置；广播 `settings:update`（只含公开字段） |
| POST /api/admin/users | `{ username, password, nickname?, role?, departmentId?, title? }`；`role` 为 `admin/member`，新账号 `mustChangePassword=1` | `{ user: AdminUser }`；409 `USERNAME_TAKEN`；部门不存在 400 `BAD_DEPARTMENT` |
| PUT /api/admin/users/:id | `{ role?, departmentId?, nickname?, title? }`；`departmentId` 传 `null` 或 `""` 可清空；`role` 为 admin/member | `{ user: AdminUser }`；不能降级最后一名管理员 400 `LAST_ADMIN` |
| POST /api/admin/users/:id/ban | `{ banned: true|false, reason? }`；`reason` ≤200 | `{ user: AdminUser }`；封禁会删除目标所有会话并断开 WebSocket；不能封禁自己 `SELF_ACTION`；不能封禁最后一名管理员 `LAST_ADMIN` |
| POST /api/admin/users/:id/reset-password | `{ newPassword }` | `{ ok: true }`；设置新密码、强制改密、撤销该用户所有会话 |
| POST /api/admin/departments | `{ name, parentId? }`；`name` 1–30 | `{ department: Department }` |
| PUT /api/admin/departments/:id | `{ name?, parentId? }`；`parentId: null` 清空上级 | `{ department: Department }`；不得成为自己的上级或形成循环（`BAD_DEPARTMENT`） |
| DELETE /api/admin/departments/:id | — | `{ ok: true }`；用户的 `departmentId` 置空、子部门 `parentId` 置空 |

成功修改用户/部门后会广播 `directory:update` 和/或 `user:update`。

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
| POST /api/conversations/group | `{ name, memberIds: [], announcement? }` | `{ conversation }`；`name` 1–40，`announcement` ≤1000；`memberIds` 不含自己，自动去重、忽略封禁账号，至少还要 1 位其他成员；普通成员建群受 `allowUserCreateGroup` 限制，否则 403 `GROUP_CREATE_DISABLED` |
| GET /api/conversations/:id | — | `{ conversation, members: Member[], myRole }`；不在会话中 403 `FORBIDDEN`（总管理员可读，`myRole` 为 `null`） |
| PUT /api/conversations/:id | `{ name?, announcement?, mutedAll? }` | `{ conversation }`；仅群聊；群主/群管理员/总管理员可修改；公告变动会插入系统消息 |
| DELETE /api/conversations/:id | — | `{ ok: true }`；解散群聊（仅群主或总管理员，私聊不能解散）；删除成员关系和消息 |

### 群成员、禁言与个人偏好

| 方法与路径 | 请求 | 响应 / 说明 |
| --- | --- | --- |
| POST /api/conversations/:id/members | `{ userIds: [] }` | `{ conversation, added: User[] }`；仅群主/群管理员/总管理员；忽略已有成员与封禁账号；无新人 400 `NO_MEMBERS` |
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
| `pong` | 回应 ping |
| `presence:update` | 用户上下线：`userId`、`online`、可能 `lastSeenAt` |
| `message:new` / `message:update` | 新消息 / 消息撤回后的更新，含完整 `message` |
| `conversation:new` / `conversation:update` / `conversation:deleted` | 会话变化，通常含 `conversationId`；deleted 还带 `reason`：left / removed / disbanded |
| `conversation:read` | 某成员已读位置更新：`conversationId`、`userId`、`lastReadId` |
| `directory:update` / `user:update` / `settings:update` / `friend:update` | 通讯录/资料/设置/好友变更；客户端可重新拉取相关列表 |
| `session:revoked` | 当前设备的会话被撤销（退出、登出其他设备、改密、封禁等） |
| `call:unavailable` | 对方不在线或不可接听 |
| `call:invite` / `call:ringing` / `call:accepted` / `call:declined` / `call:ended` | 通话邀请、振铃、接听、拒绝、结束；发给参与者的定向信令 |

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

## 限制与版本

- 版本号在 `GET /api/health`、`GET /api/public/config` 的 `version` 和两个 exe 的文件版本中。当前为 `1.0.0`；API 尚无独立版本前缀。
- 服务端为单进程本地服务，无外部数据库、无 Redis。所有状态以本机 SQLite 与 uploads 文件为准；通话表是内存态。
- 文件下载鉴权、无 HTTPS/TLS、无速率限制等已知边界请见 [ARCHITECTURE.md](ARCHITECTURE.md) 与根目录 [README.md](../README.md) 的“安全边界与已知限制”。
