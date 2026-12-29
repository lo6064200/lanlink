# Linux 客户端、Linux/macOS 服务端与 HarmonyOS PC 部署（v1.7.0）

v1.7.0 在 Windows、Android、HarmonyOS、iOS 与 macOS 之外补齐三块：**Linux 完整 Electron 桌面客户端**、**Linux x64/arm64 与 macOS x64/arm64 单文件服务端**，以及**面向 HarmonyOS PC Linux 兼容环境的 arm64 服务端包**。本文记录下载后的命令、系统边界和跨平台构建方法；实际验证范围以 [VERIFICATION.md](VERIFICATION.md) 为准。

> 本机没有可用的 Linux、macOS 或 HarmonyOS PC，因此 v1.7.0 新产物做了交叉编译、ELF/Mach-O 头、归档结构、内嵌 DSH 归档哈希与版本字段检查，但**没有在这三类系统上真正启动或完成双机连接**。下面的运行命令是交付后的正常使用路径，不等同于已在该系统验证。

## 1. 平台矩阵

### 客户端

| 系统 / 架构 | 发布附件（v1.7.0） | 形态与边界 |
| --- | --- | --- |
| Windows x64 | `LANLink-Client.exe` | 完整 Electron 45.8.2 桌面客户端；含 AI 工作主机与远程桌面主机/控制 |
| Linux x64 / arm64 | `LANLink-Client-Linux-x64.tar.gz`、`LANLink-Client-Linux-arm64.tar.gz` | 由 `client/` 完整桌面客户端打包的便携目录（不是手机 WebView 壳）；共用 IM、AI 工作主机入口与同一套界面。远程桌面能力被平台门禁限制为仅 Windows |
| macOS x64 / arm64 | `LANLink-macOS-1.7.0-x64.zip`、`LANLink-macOS-1.7.0-arm64.zip` | `mobile/macos` 精简 Electron 连接壳，提供连接页与响应式 Web UI；不是含 Windows 原生能力的完整桌面二进制 |
| Android | `LANLink-Android-1.7.0.apk` | Java WebView 壳，minSdk 26 / target 34，调试签名 |
| HarmonyOS 手机/平板 | `LANLink-HarmonyOS-1.7.0.hap` | ArkUI/ArkWeb 未签名 HAP，SDK 26.0.0；不是 2in1 服务端，也不包含原生 Node 运行时 |
| iOS | `LANLink-iOS-1.7.0-source.zip` | SwiftUI + WKWebView Xcode 工程源码，不是 IPA；需自行签名构建 |

Linux 客户端是 **x64 与 arm64 两个独立 tar.gz**，均内置 Linux 版 DSH 运行时（`resources/dsh-runtime.tar.gz`）。Linux 版登录后走与 Windows 相同的 `client/main.cjs` AI 主机管理路径；当前源码没有按平台禁用这条路径，但本次**未在 Linux 桌面实际验证**。Linux 客户端**不能**作为远程桌面控制端或被控端：`client/main.cjs` 里 `remoteDesktop.supported` 与 `ensureRemoteInputProc()` 仅对 `win32` 生效，输入注入辅助 `remote-input.ps1` 也只在 Windows 可用。

### 服务端

| 系统 / 架构 | 发布附件 | 说明 |
| --- | --- | --- |
| Windows x64 | `LANLink-Server.exe` | 与原版本相同的单文件服务端（构建产物 322,330,108 B） |
| Linux x64 | `LANLink-Server-Linux-x64` | ELF 64-bit x86-64，可直接执行；361,551,690 B |
| Linux arm64 | `LANLink-Server-Linux-arm64` | ELF 64-bit AArch64，可直接执行；339,153,399 B |
| macOS x64 | `LANLink-Server-macOS-x64` | Mach-O 64-bit x86-64，可直接执行；316,620,487 B |
| macOS arm64 | `LANLink-Server-macOS-arm64` | Mach-O 64-bit arm64（Apple Silicon），可直接执行；299,944,435 B |
| HarmonyOS PC arm64 | `LANLink-Server-HarmonyOS-PC-arm64.tar.gz` | 含 Linux arm64 服务端、`start-lanlink.sh` 和说明；**要求 HarmonyOS PC 提供可执行 Linux ELF 的兼容环境**，不是原生 HAP 服务 |

每个非 Windows 服务端都是 Bun `--compile` 单文件：HTTP API、WebSocket、SQLite、Vue 3 Web UI、DSH 运行时与对应平台的 frpc 都在文件内/尾部归档中；用户不需要另装 Node、Bun、DSH 或数据库。Linux 构建使用 glibc 用户态；没有 musl/Alpine 专用包。所有新服务端均为 **1.7.0**，健康接口 `/api/health` 与 `--version` 返回相应版本。

## 2. Linux 客户端

```bash
tar -xzf LANLink-Client-Linux-x64.tar.gz          # arm64 则换 arm64 文件
cd LANLink-Linux-x64/                               # arm64 目录名为 LANLink-Linux-arm64
./LANLink
```

- 需要 x86-64 或 AArch64 Linux 图形桌面（X11 或 Wayland）；不需要另装 Node。Electron 45.8.2 的典型发行版依赖包括 `libnss3`、`libgtk-3-0`、`libgbm1`、`libasound2` 等，可用系统包管理器补缺；本机未实际验证任何发行版列表。
- 解压要保留可执行位和 `chrome-sandbox` 的 setuid 位（发布的 tar 里为 `4755`）。如果文件经不理解权限的介质复制后 Chromium 报 SUID sandbox 错误，请重新解压；在**可信内网机器**上也可见 [客户端包内 README] 的 `./LANLink --no-sandbox` 兜底，后者降低 Chromium 隔离，不应作为公网默认。
- 首次连接可填 `http://<服务器IP>:3210`（也可以省略 `http://`）或 `https://域名`。客户端与 Windows 版使用同一套连接、登录、群聊、文件、AI 功能界面；Linux 暂不支持远程桌面。
- 压缩包还有 `lanlink.desktop`；复制到 `~/.local/share/applications/` 后可把 `Exec=` 改为解压目录里的绝对路径。

## 3. Linux 服务端

```bash
chmod +x LANLink-Server-Linux-x64          # arm64 用对应文件
./LANLink-Server-Linux-x64 --port 3210 --data-dir ./lanlink-data --no-open
```

- 默认监听 `0.0.0.0:3210`。没有桌面时加 `--no-open` 防止尝试启动浏览器；命令行参数和环境变量与 README 的服务端参数表相同。
- 数据放在 `--data-dir`（或 `LANLINK_DATA_DIR`）：`lanlink.db`、`uploads/`、`ai-master.key`、`plugins/`、`frp/`。第一次运行创建管理员 `admin` / `admin123` 并强制改密；初始化前可设置 `LANLINK_ADMIN_PASSWORD`。
- 防火墙：Ubuntu 可 `sudo ufw allow 3210/tcp`；firewalld 系统可 `sudo firewall-cmd --permanent --add-port=3210/tcp && sudo firewall-cmd --reload`。只允许必要网段/VPN，公网接入优先经 HTTPS 反代或 VPN，再按 [AGENTS.md](AGENTS.md) 配 FRP。
- 系统服务可在 `/etc/systemd/system/lanlink.service` 配 `WorkingDirectory=/opt/lanlink`、`ExecStart=/opt/lanlink/LANLink-Server-Linux-x64 --data-dir /var/lib/lanlink --no-open`、`Restart=on-failure` 与专用 `User=`；把敏感环境变量放在仅该用户可读的 `EnvironmentFile=`，不要写进 world-readable 文件。
- 内置的 `frpc` 对 Linux 解压到 `<dataDir>/frp/bin/frpc` 并设置可执行位；`LANLINK_FRPC_PATH` 可指定受信任的二进制。FRP 的 frps 仍需你另备公网 IPv4 服务器运行。
- 未在 Linux 上实测 frps/frpc 隧道、屏幕、录音、WebRTC 或服务重启自恢复；不要将“本机 Windows 上通过测试”外推为 Linux 运行已验收。

## 4. macOS 服务端

```bash
chmod +x LANLink-Server-macOS-arm64        # Intel Mac 用 macOS-x64
./LANLink-Server-macOS-arm64 --port 3210 --data-dir ./lanlink-data --no-open
```

- 默认监听所有接口的 3210，控制台打印本机/局域网地址。macOS 防火墙首次可能询问；请只允许专用网络，若提示未签名开发者/无法验证，按 Gatekeeper 的“仍要打开”流程操作。下载自浏览器的文件必要时可 `xattr -d com.apple.quarantine <文件>`（确认 SHA-256 后），不要全局关闭 Gatekeeper。
- `--port`、`--host`、`--data-dir`、`--web-dir`、`--no-open`、`--quiet`、`--version` 与 Windows 相同。首次启动同样创建 `admin/admin123`。
- 这是一个命令行单文件服务端，不是 .app GUI 程序；没有在 Mac 上实机启动、Gatekeeper 放行或防火墙弹窗验证。arm64 包针对 Apple Silicon，x64 包针对 Intel Mac；不要混用。

## 5. HarmonyOS PC arm64 服务端包（Linux 兼容环境）

```bash
tar -xzf LANLink-Server-HarmonyOS-PC-arm64.tar.gz
cd LANLink-Server-HarmonyOS-PC-arm64/
./start-lanlink.sh --port 3210
```

- 包内三个文件：`LANLink-Server`（ELF 64-bit ARM aarch64，权限 0755，与 `LANLink-Server-Linux-arm64` 同一构建）、`start-lanlink.sh`（0755，等待参数并传 `--no-open`）、`README.md`。脚本默认把数据放 `$HERE/lanlink-data`，可用 `LANLINK_DATA_DIR=/path ./start-lanlink.sh` 改变；也接受 `--host`、`--port` 等参数。
- **重要边界**：HarmonyOS 的纯原生应用沙箱不能直接运行 Node/任意 ELF 子进程，所以本包不等同于原生 HarmonyOS PC HAP 服务端。它面向提供 **Linux 兼容环境（Linux 子系统 / 融合开发引擎）**、且能执行 ARM64 Linux ELF 的 HarmonyOS PC。请在该环境里解压并运行；网络可达性、文件共享权限、开机自启、防火墙和电源策略取决于华为系统与你的环境配置。本机没有 HarmonyOS PC 硬件，未做实际运行/联网/安装验证。
- `mobile/harmony` 下的 HAP 仍只是手机/平板 WebView 客户端（`deviceTypes: ["default", "tablet"]`），既不是服务端，也不能替代上述 PC 兼容环境。若需要在纯 HarmonyOS NEXT 沙箱中原生起 HTTP 服务，需要独立的原生 Node/ArkWeb 服务移植，本版本没有交付也没有宣称支持。
- 包内 `README.md` 写有同样的启动和 FRP 说明；`--help` 可看服务端参数。x86 HarmonyOS PC 如提供兼容环境，可在有相应 Linux x64 服务端时自行以同一方式运行 `LANLink-Server-Linux-x64`，但发布包只提供 arm64 HarmonyOS PC 组合。

## 6. 从源码重建 v1.7.0 跨平台产物

Windows 默认构建仍为 `bun run build`（Web → 嵌入 Web → 服务端 exe → 客户端 exe）。跨平台脚本统一从 `shared/platform.mjs` 取目标名：`win32-x64`、`linux-x64`、`linux-arm64`、`darwin-x64`、`darwin-arm64`。构建机需要相应的 Bun 目标运行时、Node 26.13.1 目标二进制和每目标安装的 DSH 依赖树；这些大型依赖不提交仓库。

```powershell
# 1) 每目标 DSH 运行时：使用 --modules 指向该目标安装的 node_modules，--node 指向该目标的 Node
node scripts/build-dsh-runtime.mjs --target=linux-x64 --modules=.tools/v17-runtime/linux-x64/node_modules --node=.cache/v17/node/linux-x64/node-v26.13.1-linux-x64/bin/node --node-version=v26.13.1
node scripts/build-dsh-runtime.mjs --target=linux-arm64 --modules=.tools/v17-runtime/linux-arm64/node_modules --node=.cache/v17/node/linux-arm64/node-v26.13.1-linux-arm64/bin/node --node-version=v26.13.1
node scripts/build-dsh-runtime.mjs --target=darwin-x64 --modules=.tools/v17-runtime/darwin-x64/node_modules --node=.cache/v17/node/darwin-x64/node-v26.13.1-darwin-x64/bin/node --node-version=v26.13.1
node scripts/build-dsh-runtime.mjs --target=darwin-arm64 --modules=.tools/v17-runtime/darwin-arm64/node_modules --node=.cache/v17/node/darwin-arm64/node-v26.13.1-darwin-arm64/bin/node --node-version=v26.13.1
# 目标默认写入 runtime/v17/<target>/dsh-runtime.tar.gz 与 .json；Windows 仍写 runtime/dsh-runtime.tar.gz

# 2) 四平台单文件服务端（builder 会读取目标运行时并嵌入目标 frpc）
bun scripts/build-server.mjs --target=linux-x64 --bun-runtime=.cache/v17/bun/linux-x64/package/bin/bun
bun scripts/build-server.mjs --target=linux-arm64 --bun-runtime=.cache/v17/bun/linux-arm64/package/bin/bun
bun scripts/build-server.mjs --target=darwin-x64 --bun-runtime=.cache/v17/bun/darwin-x64/package/bin/bun
bun scripts/build-server.mjs --target=darwin-arm64 --bun-runtime=.cache/v17/bun/darwin-arm64/package/bin/bun

# 3) Linux 客户端：需要 .cache/electron/electron-v45.8.2-linux-{x64,arm64}.zip
python scripts/build-linux-portable.py --arch both
# 4) HarmonyOS PC 服务端包：读取 release/LANLink-Server-Linux-arm64
python scripts/build-harmony-pc-server.py --arch arm64
```

说明：`--target` 决定生成的嵌入 frpc 文件名、DSH 归档位置与发布文件名；默认仍是 `win32-x64`，所以原有 `bun run build` 不受影响。Linux 的 `frpc` 资源为 `assets/frp/frpc-v0.72.1-linux-amd64.gz` / `-linux-arm64.gz`，macOS 为 `-darwin-amd64.gz` / `-darwin-arm64.gz`，均从官方 frp v0.72.1 源码以 Go 1.27.5、`-tags noweb -trimpath`、`CGO_ENABLED=0` 交叉编译后 gzip；Windows 的 `assets/frp/frpc.exe.gz` 保持原样。`scripts/embed-frp.mjs --target=<id>` 可单独刷新 `server/src/embedded-frp.mjs`，正常由构建脚本调用即可。

`python scripts/build-macos-portable.py` 和 `scripts/build-linux-portable.py` 依赖 Python 3.10+ 与 Pillow；macOS 的 Electron 压缩包需先在 `.cache/electron/` 中或用构建脚本的网络下载取得。本仓库没有把大型 `.tools` 依赖缓存入库；重建请按 [DEVELOPMENT.md](DEVELOPMENT.md) 与各脚本参数准备。

验证：`bun test tests/v17.test.mjs` 检查目标名映射、四个运行时清单/哈希/大小、非 Windows 服务端 ELF/Mach-O 头和 `LLDSH001` 尾标偏移与哈希；有构建产物时才运行后两类断言。`bun run test:all` 与 `runtime:verify` 在 Windows 完成业务回归和 Windows 内置 DSH 验证（见 [VERIFICATION.md](VERIFICATION.md)）。

## 7. 相关文档

- [VERIFICATION.md](VERIFICATION.md)：v1.7.0 构建结果、哈希、自动化与未验证项；
- [README.md](../README.md)：下载表、Windows 启动步骤、功能与安全边界；
- [MOBILE.md](MOBILE.md)：Android/HarmonyOS HAP/iOS/macOS 原生工程构建与签名；
- [AGENTS.md](AGENTS.md)：员工 Agent 与公网 FRP 接入；
- [SECURITY.md](../SECURITY.md)：公网部署与平台边界。
