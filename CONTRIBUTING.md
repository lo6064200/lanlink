# 参与贡献 · Contributing

感谢愿意改进邻语 LANLink！本项目以 MIT 许可证发布。提交贡献即表示你同意以 MIT 许可证授权你的修改，并确认你有权提交这些内容。

## 开始之前

- 功能范围和已知边界见 [docs/FEATURES.md](docs/FEATURES.md)；架构与安全边界见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 和 [SECURITY.md](SECURITY.md)。
- 较大的功能或 API 行为变化请先开 Issue 讨论场景、权限和兼容性；小型 bug 修复可直接提 Pull Request。
- **安全问题不要提公开 Issue**，按 [SECURITY.md](SECURITY.md) 私下报告。
- 行为准则：尊重、建设性、对事不对人；不要发布他人的私人信息或凭据。

## 本地开发

Windows x64、Bun 1.5.x、Node.js 22+（本仓库验证 Node 26.13.1）可运行原有测试和 Windows 构建；macOS/Android/HarmonyOS/iOS 原生端的工具链与命令见 [docs/MOBILE.md](docs/MOBILE.md)。详见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

~~~powershell
bun install
bun run start          # 构建 Web 并启动源码服务端（默认 3210）
bun run test:all       # API/WS/AI/插件/远程/员工/FRP 测试 + happy-dom UI 冒烟
bun run test:client    # Electron main 的 Node mock 场景
bun run build          # 生成 release/LANLink-Server.exe 与 LANLink-Client.exe（Windows）
~~~

- 运行时数据在 `lanlink-data` / 测试临时目录，均已 gitignore；不要提交数据库、上传文件、`.env`、日志或打包输出。
- 改前端后必须 `bun run web:build` 再跑 `bun run test:ui`；改了 `client/main.cjs` / preload 后跑 `bun run test:client`，并重新 `build:client` 才会进入 exe。
- 改 `mobile/` 时按 [docs/MOBILE.md](docs/MOBILE.md) 构建；不要在未实际运行 macOS App、Android/HarmonyOS 真机或 Xcode 的情况下声称设备验证通过。
- UI 样式统一写 `web/src/styles.css`；Vue SFC 不要添加 `<style>`。Vue 使用带编译器的 `vue/dist/vue.esm-bundler.js`，而不是运行时-only 导入。
- 不要提交 token、真实账号密码、个人隐私截图、公司内部域名或未脱敏日志。

## 提交 Pull Request 前检查

- [ ] 说明**问题与动机**、实现方式、用户可见变化；关联 Issue。
- [ ] 服务端权限校验在 API 层完成，不依赖前端隐藏按钮。
- [ ] 新增/改变 API 时同步 `docs/API.md`、相关测试和必要的前端 `store` 处理。
- [ ] 用户可见功能/边界变化时同步 `docs/FEATURES.md`、`README.md`。
- [ ] `bun run test:all` 通过；如改动 Electron main，`bun run test:client` 通过。
- [ ] 未包含生成物（`web/dist`、`server/src/embedded-web.mjs`、`release`、`build-out`）、`node_modules`、`.cache`、`.tools` 或运行时数据。
- [ ] 如果改 UI 或依赖，说明实际验证的浏览器/系统；不能把 happy-dom 冒烟表述成真实 Chromium 测试。
- [ ] 更新文档时使用中文或中英双语均可；代码标识符用其原始大小写。

## 代码风格

- 没有强制格式化器配置；跟随周边代码。2 空格缩进、双引号为主、语句后分号；服务端使用 ESM `.mjs`，Electron 主/preload 使用 `.cjs`。
- 路由/权限代码保持直白；错误用 `HttpError(status, 中文 message, CODE)`，不要返回堆栈。前端使用 `ApiError` 并展示可读中文提示。
- 修复 bug 时尽量加回归测试；测试用 `mkdtemp` 独立数据目录、端口 0，并在 `finally` 中 `server.stop()`，不要共用开发数据库。
- 注释用来解释“为什么”，不要逐行复述显然的代码。提交信息建议使用祈使句（如 `fix: 修正文件下载 Range 响应`、`docs: 补充 API 说明`）。

## 许可

提交 PR 即你确认你的贡献可在 MIT 许可证下发布。现有第三方依赖（Vue、Electron、lucide 等）遵循各自许可证；打包 Electron 时请保留 `LICENSES.chromium.html` 等合规文件（electron-builder 已生成到 `build-out/win-unpacked`）。
