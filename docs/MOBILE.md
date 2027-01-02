# 原生客户端：Android、HarmonyOS、iOS（自签名）与 macOS（v1.6.0 引入；v1.12.0 重建）

v1.6.0 在原有 Windows Electron 桌面端和浏览器 H5 之外，增加了四个客户端工程；v1.9.0、v1.11.0、v1.12.0 曾将四端版本统一重建，v1.12.0 统一更新为 1.12.0（v1.7.0 曾新增 Linux 完整 Electron 客户端与 Linux/macOS/HarmonyOS PC 服务端，见 [LINUX.md](LINUX.md)）。这四个轻量壳**没有新的服务端协议**：本质上都是连接到现有 LANLink 服务器的壳，登录、消息、文件、AI 等功能均由服务器下发的同一套响应式 Web UI 提供。服务器仍可部署 Windows 的 `LANLink-Server.exe`，也支持 Linux/macOS 服务端与 HarmonyOS PC 兼容包；客户端兼容连接 1.9.0 服务器。

## 1. 客户端矩阵

| 平台 | 工程 / 技术 | 最低版本 | 发布产物 | 真实构建状态（本机） |
| --- | --- | --- | --- | --- |
| macOS | `mobile/macos`，Electron 45.8.2 + 独立连接页 | macOS 13+ | `LANLink-macOS-1.12.0-x64.zip`、`LANLink-macOS-1.12.0-arm64.zip` | v1.12.0 两架构 zip 已用跨平台打包脚本重建并通过 ASAR/包结构检查；未在 Mac 上启动 |
| Android | `mobile/android`，Java + AndroidX WebView 1.12.1 | Android 8.0（API 26），target 34 / compile 35 | `LANLink-Android-1.12.0.apk` | v1.12.0 Gradle assembleDebug 成功，APK 的 versionCode=202、versionName=1.12.0 |
| HarmonyOS | `mobile/harmony`，ArkUI + ArkWeb | compatibleSdk 26.0.0 | `LANLink-HarmonyOS-1.12.0.hap` | v1.12.0 hvigor assembleHap 成功（未签名）；versionCode=2000002、versionName=1.12.0 |
| iOS | `mobile/ios`，SwiftUI + WKWebView，Xcode 工程 | iOS 15.0 | `LANLink-iOS-1.12.0-source.zip`（源码工程，不是 IPA） | 未在 Mac/Xcode 上编译或签名；需用户自签名构建 |

Windows x64 的 `LANLink-Server.exe` / `LANLink-Client.exe` 仍由原有构建脚本生成；v1.9.0 起另有 Linux/macOS 单文件服务端、Linux 完整客户端与 HarmonyOS PC 兼容包（v1.12.0 随其余产物重建，见 [LINUX.md](LINUX.md)）；这些轻量壳不带 Moli 浏览器主机资源。macOS zip 是未做开发者签名与公证的 app；Android 的 `app-debug.apk` 使用调试签名；HarmonyOS HAP 没有签名配置。发布前或安装前请核对 `SHA256SUMS.txt`。

## 2. 连接与使用

所有原生壳首次打开都会显示连接页，填管理员提供的服务器地址：

- 局域网：`http://192.168.1.20:3210`；
- 公网 IPv4 / 域名：`http://<公网IPv4>:3210` 或 `https://<域名>`（例如管理员在「管理后台 → 公网接入」里配置 FRP 后给出的地址）；
- 按页面提示填写，不要带路径、查询参数或 `user@` 这类用户信息。Android/HarmonyOS 连接页支持常见的 `http://` 与 `https://` 地址；macOS 连接页与 Windows 端一样也接受省略协议头的地址。

连接成功后壳会保存服务器地址，下次启动直接打开该服务器并显示登录页（不再重复显示连接页）。壳本身只保存服务器地址；登录 token/密码由服务器下发的 Web UI 按原有方式管理。网络或服务器地址变化会导致页面加载失败，请使用页面或菜单的“重试 / 重新连接 / 更换服务器”。macOS 连接页还可更换服务器。

连接任意自建 LANLink 服务器时，请确保该服务器能访问客户端所在网络：局域网要求同一网段、防火墙允许 3210，公网要求 FRP/反向代理与安全组可达。登录仍由该服务器的用户、注册审核与权限规则控制。

## 3. 各端能力与权限

### 3.1 macOS

- `mobile/macos/main.cjs` + `preload.cjs` + `connect.html` 是独立 Electron 主进程，使用与 Windows 客户端相同的 Web 资源。窗口尺寸与菜单按 macOS 习惯设置，支持关闭后重新打开窗口。
- 通过 Electron session 权限处理通知、摄像头/麦克风、全屏、剪贴板与扬声器选择；`Info.plist` 文案说明了摄像头、麦克风、本地网络用途，并配置了局域网 HTTP 访问声明。
- macOS 这一版的壳**不包含** Windows 桌面端独有的远程桌面共享/输入注入、AI 工作主机和系统级额外能力；它只作为聊天、文件、AI Web 界面等客户端使用。

### 3.2 Android

- 单 Activity `MainActivity` + `WebView`：启用 JS、DOM Storage、数据库；`allowFileAccess=false`、`allowContentAccess=true`；允许混合内容兼容模式；UA 追加 `LANLinkMobile/1.7.0 Android`。
- 应用清单声明 INTERNET、ACCESS_NETWORK_STATE、POST_NOTIFICATIONS、CAMERA、RECORD_AUDIO、MODIFY_AUDIO_SETTINGS；摄像头和麦克风被标为可选硬件。`usesCleartextTraffic=true` 以支持局域网 HTTP 服务器，正式公网建议 HTTPS。
- 首次页面加载后，Android 13+ 会请求通知权限。页面脚本的 `Notification` 被壳注入的 Shim 替换，调用原生通知频道 `lanlink_messages`；`window.LanLinkAndroid` 桥接连接页的保存、探测与连接状态。
- WebChromeClient 收到页面的摄像头/麦克风请求时，先向 Android 运行时申请权限，再决定 `grant` 或 `deny`；文件选择（`onShowFileChooser`）调用系统文件选择器。
- 点击 HTTP/HTTPS 下载链接会交给 Android `DownloadManager` 保存到 Downloads（API 29+ 公共目录；更早版本写入应用外部下载目录）。非当前服务器的 HTTP(S) 链接和未知 scheme 交给系统浏览器/外部处理。
- 返回键行为、菜单提供刷新/后退/更换服务器；主页加载失败会显示重试页面。

### 3.3 HarmonyOS

- `entry/src/main/ets/pages/Index.ets` 使用 ArkUI `Web` 组件，启用 JS、DOM Storage，`fileAccess(false)`，混合模式为 `Compatible`；注入 JS 代理 `lanlinkHarmony`（`notify`、`requestPermission`）。
- 在 `onPageEnd` 注入通知 Shim，通过 `notificationManager.requestEnableNotification` 与 `publish` 发出基础文本通知；应用退到后台或关闭后不保证收到。
- `onPermissionRequest` 请求 `ohos.permission.CAMERA` / `ohos.permission.MICROPHONE`，用户允许后授予 Web 资源；`onShowFileSelector` 调用 `DocumentViewPicker`（最多 5 项）。
- 菜单提供“刷新页面 / 后退 / 更换服务器”；加载失败覆盖层提供“重试 / 更换服务器”。
- 当前**没有** Android 那样的系统下载管理器接管；页面下载在 HarmonyOS WebView 中可能无效或受限，需在真实设备上验证。手机壳不会在后台保活，也不提供离线推送。

### 3.4 iOS

- `mobile/ios` 是用户自签名的 SwiftUI + WKWebView 工程：`ContentView.swift` 包含服务器连接/切换页，`WebViewContainer.swift` 承载 WKWebView、JS 通知 Shim、导航/弹窗/权限处理和媒体采集权限，`LanLinkApp.swift` 是入口。
- `Info.plist` 设置了 iOS 15 部署依赖、允许局域网/HTTP、相机/麦克风/相册用途说明、`ITSAppUsesNonExemptEncryption=false`，并支持 iPhone/iPad 方向。
- `window.Notification` 被替换为运行期 Shim，通过 JS 消息桥在应用进程运行时调用 `UNUserNotificationCenter`；没有 APNs 离线推送。页面错误可重试或换服务器。
- 该工程在本机（Windows）**没有 Swift 编译器/Xcode，未编译过**；未生成未签名或已签名的 IPA。用户需按第 4.4 节在 Mac 上构建并用自己的 Team 签名。

### 3.5 共同边界

- Android/HarmonyOS/iOS/macOS 壳复用 Web UI，所以聊天、文件基础能力与服务器上的 UI 一致，但 WebRTC 通话、麦克风录音、系统通知、相机扫码等要依赖具体系统的 WebView 实现与用户授权。**未做真机通话、录音、屏幕旋转、前后台切换、弱网或推送验证。**
- 手机与 macOS 轻量壳**不会自动登记为电脑员工 Agent**。完整 Electron 桌面客户端（Windows 已验证；Linux 共用入口但未实机验证）才有 AI 工作主机能力；远程桌面主机/输入注入仍只支持 Windows。手机和 macOS 仍可登录进群、查看员工状态、用 Web 界面发消息（包括在允许时 @ 员工），但不能被绑定为员工电脑或接受远程屏幕控制。
- 没有 UniPush / APNs / FCM 离线推送，也没有独立原生聊天 UI 或微信小程序包。

## 4. 从源码构建

以下命令均以仓库根目录为当前目录。构建产物通常写入 `release/`（Android/Harmony 的 Gradle/hvigor 产物先位于自己的 `build` 目录，再复制并改名）。所有脚本适用于受信任的开发机；请只从官方地址下载 Electron/SDK。

### 4.1 macOS：Mac 上原生脚本或跨平台脚本

Mac 上有 Node.js 22+、Xcode Command Line Tools（`ditto`、`sips`、`iconutil`、`codesign`）时：

```bash
bash mobile/macos/build-macos.sh
# 输出 release/LANLink-macOS-1.6.0-x64.zip 与 -arm64.zip
```

脚本从 Electron 官方 release 下载对应架构的 45.8.2 zip（或命中缓存），改名并补丁 Info.plist、helper bundle、图标、ASAR 完整性，然后做 ad-hoc `codesign --force --deep --sign -` 并压缩。

在 Windows/Linux 上可用的等价打包辅助脚本（v1.6.0 实际发布 zip 即由此生成）：

```powershell
python scripts/build-macos-portable.py --arch both
# 可选 --electron-dir <存放 electron-v45.8.2-darwin-*.zip 的目录>，--out <目录>，--version 1.7.0
```

该脚本需要 Python 3.10+ 与 Pillow（用于生成 `.icns`），从官方 GitHub/Electron release 获取两架构 zip；它不会调用 `codesign`，因此输出是未签名包。生成的 zip 保留 Unix 权限与符号链接，并写入 ASAR 完整性信息。

安装：解压 zip，将 `LANLink.app` 拖入“应用程序”。首次打开若被 Gatekeeper 拦截，可在确认哈希与来源后右键选择“打开”，或仅在信任该文件时移除隔离属性：

```bash
xattr -dr com.apple.quarantine /Applications/LANLink.app
```

不建议全局关闭 Gatekeeper。`mobile/macos/build-macos.sh` 在本环境只能做静态审查，未在 Mac 上实际运行；其 ad-hoc 签名也不是 Apple 开发者签名/公证。

### 4.2 Android：Gradle

需要 JDK 17+（本机用 JDK 21）、Android SDK 35 与 Build Tools 35、Gradle 8.11.1（AGP 8.9.1；仓库不附 Gradle wrapper）。在 `mobile/android/app/build.gradle` 里 `compileSdk 35`、`minSdk 26`、`targetSdk 34`、`versionCode 170`、`versionName 1.7.0`。

```powershell
# 示例：路径按你的 SDK/缓存位置修改
$env:JAVA_HOME = 'C:/Program Files/Eclipse Adoptium/jdk-21.0.13.9-hotspot'
$env:ANDROID_HOME = 'C:/Android/android-sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:ANDROID_USER_HOME = (Join-Path (Get-Location) '.android-build-home') # 默认用户目录不可写时必填
$env:GRADLE_USER_HOME = (Join-Path (Get-Location) '.gradle-home')
gradle -p mobile/android --no-daemon --console=plain assembleDebug
# 产物：mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

本机验证时 Gradle 使用 `.tools/gradle-8.11.1`，并设置 `ANDROID_USER_HOME` 指向可写的仓库本地缓存；首次失败是默认 `C:/Users/.../.android/debug.keystore.lock` 权限问题，改用本地 `ANDROID_USER_HOME` 后构建成功。该 APK 是**调试签名**，适合侧载/验证；正式发布请自行配置 release signingConfig 并重新签名。

### 4.3 HarmonyOS：DevEco Studio / hvigor

需要 DevEco Studio 与 HarmonyOS SDK 26.0.0（本地验证用 API 26 SDK；仓库不含 SDK 与签名证书）。可以直接在 DevEco Studio 中导入 `mobile/harmony` 后构建。命令行示例（SDK 与 hvigor 路径按本机实际安装修改）：

```powershell
cd mobile/harmony
$sdk = (Resolve-Path '<HarmonyOS-SDK 根目录>').Path
$env:DEVECO_SDK_HOME = $sdk
$env:OHOS_BASE_SDK_HOME = $sdk     # SDK 根目录，不是 26.0.0 那一层
$env:NODE_PATH = (Resolve-Path '<hvigor 工具目录>/node_modules').Path
& <hvigor-js 的路径> --mode module -p product=default -p module=entry@default -p buildMode=debug -p compileResInc=true assembleHap --no-daemon --info
# 产物：entry/build/default/outputs/default/entry-default-unsigned.hap
```

本机实际使用仓库本地缓存 `.tools/ohos-sdk-7`（SDK 26.0.0.38 Beta）和 `.tools/hvigor-tool-6268` 的 hvigor 6.26.8；由于本机文件沙箱对 Node 子进程有限制，最终用 Bun 1.5.0 运行 hvigor.js 得到 BUILD SUCCESSFUL。普通开发机应优先用 DevEco Studio 自带 run/hvigor。HarmonyOS 安装包必须由用户自己的签名配置签名（可在 DevEco 的 Project Structure → Signing Configs 中配置自动签名）；当前 HAP 是未签名状态，不能直接安装。

### 4.4 iOS：Xcode 自签名（在 Mac 上）

`LANLink-iOS-1.7.0-source.zip` 只包含 `mobile/ios/LANLink.xcodeproj` 与 Swift 源码/Info.plist，不包含 IPA 或签名证书。步骤：

1. 在 Mac App Store 安装当前 Xcode，解压源码包；
2. 打开 `mobile/ios/LANLink.xcodeproj`，选择 `LANLink` target → Signing & Capabilities → 勾选 Automatically manage signing，选择你的 Team（个人 Apple ID 的 Personal Team 也可用于设备自签），并把 `Bundle Identifier` 从 `com.lanlink.mobile` 改成你拥有的唯一值；
3. 连接 iOS 15+ 设备，在 Xcode 选择该设备运行（首次需在设备上信任开发者证书；iOS 16+ 还需打开开发者模式）；也可以 Product → Archive 后在 Organizer 选择 Development / Ad Hoc 分发方式导出到设备；
4. 自签名证书通常有效期有限、更换 Team 后要重新安装。项目没有配置 App Store 分发、推送 entitlement 或品牌 AppIcon 资源目录；这些需自行补充。

仓库在 Windows 上无法运行 `xcodebuild`，所以这个工程未经编译器验证。仓库另附 `docs/mobile-ci.yml` 工作流模板（包含 macOS 构建与未签名 iOS 编译/打包 app 的任务）供有权限的人在 GitHub Actions 中启用；本版本发布没有运行该模板，也未生成 IPA。

## 5. 验证结果与边界

- 自动化：v1.8.0 下 `bun run test:all` = 62 个服务端/WS 测试、973 条断言通过 + 26 步 UI smoke 通过（0 console.error）；`bun run test:client` 仍通过。v1.8.0 另有 4 个 `tests/v18.test.mjs` 用例覆盖职位等级、员工工作事件与 DSH 升级面板，11 个 `tests/v17.test.mjs` 用例覆盖目标运行时/服务端结构。详见 [VERIFICATION.md](VERIFICATION.md)。
- 本机重新构建并核验：Windows Server/Client exe（FileVersion 1.8.0）、Android APK（versionCode 180 / versionName 1.8.0）、HarmonyOS HAP（versionCode 1800000 / versionName 1.8.0）和 macOS x64/arm64 zip（1.8.0）。macOS zip 检查了 ASAR 与包结构；没有 Mac 启动日志；Linux/macOS 服务端和 Linux 客户端仅作结构/哈希/头检查，未实机启动。
- 未验证：iOS 编译/签名/运行、macOS app 实际启动、Android/HarmonyOS 真机安装与运行、真机摄像头/麦克风授权、通知权限/点击、文件选择、WebRTC 语音视频通话、后台/弱网/多端同步、系统 DownloadManager 和 Harmony 文件下载。我们也不声称 iOS 工程一定能无改动编译。
- 若要接入公网，先按 [AGENTS.md](AGENTS.md) 配置 FRP；客户端连接地址与端口必须可达。公网 HTTP/WS 为明文，建议再加 HTTPS 反向代理或 VPN。

## 6. 相关文档

- [README.md](../README.md)：下载清单、功能矩阵与快速启动；
- [LINUX.md](LINUX.md)：v1.7.0 Linux 完整客户端、Linux/macOS/HarmonyOS PC 服务端、跨平台构建与限制；
- [VERIFICATION.md](VERIFICATION.md)：v1.7.0 实际命令、测试结果与哈希；
- [AGENTS.md](AGENTS.md)：注册审核、员工 Agent、群聊指令与 FRP 公网接入；
- [REMOTE.md](REMOTE.md)：远程桌面仅支持 Windows Electron 主机；
- [DEVELOPMENT.md](DEVELOPMENT.md)：本地开发、测试、版本发布。
