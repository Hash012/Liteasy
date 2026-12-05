# Windows 与 macOS 桌面兼容性验收

2026 年 12 月 5 日的开发验证使用 `e11a310479b498f6d302d2906f4c00fe38e50604` 上的兼容性改动和工作区已有的应用版本 `0.2.1`。Windows 实测在原生 Windows 11 x64（10.0.26100.2605）、NTFS 和 WebView2 `158.0.4370.45` 上运行，使用 Rust `1.95.0` 和 Node `24.15.0`。Linux 前端使用 `.nvmrc` 的 Node `22.23.2`。记录的是本地调试构建，交付提交仍需使用仓库 CI 指定的工具链检查。

## 复现步骤

在原生 Windows 11 x64 和有图形登录会话的 Apple Silicon Mac 上使用相同代码。Mac 覆盖 macOS 15 和下一台较新系统，分别记录 `sw_vers` 和 `uname -m`。准备隔离资料目录、合成 PDF 和测试账号。Git 工作区干净后运行 `npm run ci:contracts`。

在 `products/liteasy/apps/desktop` 执行以下命令。最后一条用真实原生驱动导出中英文多页 PDF，核对保存回执的 SHA-256，并报告实际驱动、大小和哈希。Windows 脚本使用 Cargo 同时构建的 `liteasy-agent.exe`。 [原生导出验证脚本](../../../products/liteasy/apps/desktop/scripts/verify-native-document-export.mjs)

```text
npm ci
npm run ci:smoke
npm run build
cargo check --locked --all-targets --no-default-features --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo build --locked --manifest-path src-tauri/Cargo.toml
node scripts/verify-native-document-export.mjs
```

Windows 的开发验证使用 Playwright 经 CDP 驱动同一台 Windows 上运行的 WebView2。Mac 的命令行导出可用上述脚本。完整窗口自动化可使用只在测试构建启用的 `@wdio/tauri-service` 内嵌驱动，桌面选择器、输入法和触控板需人工操作。 [Tauri WebDriver 文档](https://v2.tauri.app/develop/tests/webdriver/)

## 实际验证与待验收项

| 场景 | 实际证据 | 仍需执行 |
| --- | --- | --- |
| 文献文件冲突 | Windows 真实 Tauri 导入在 NTFS 保留 `Native-Case.pdf`，为不同内容的 `native-case.pdf` 分配 `native-case (2).pdf`。另在文件进入回收站后用外部进程占用原路径的大小写别名，恢复时保留了外部文件和被恢复的 PDF 原字节及条目 ID。原生 Rust 回归覆盖独占移动、恢复冲突和旧事务预检。 | 在两种 APFS 卷分别检查大小写规则，并补齐跨卷缓存转入、最终移动瞬间的外部进程竞争、索引写入失败和中断后的真实文件及条目 ID 核对。 |
| PDF 导出 | Windows 控制台入口经 WebView2 导出并保存了可搜索的中英文多页报告。脚本产物 25,217 字节，SHA-256 为 `8e7e3656f712a76e9c315a501947fb67552d0aa1e8e656e39dd12e8578657083`。WebView2 的 A3 横向 PDF MediaBox 为 `1191.12 × 841.91998 pt`。 | macOS 原生编译、报告和 A3 图集，以及两端实际导出窗口的预览/保存哈希、图片、长表、公式、取消、超限和重试。 |
| Agent 与 Review | Windows 实际桌面进程通过登录会话命名管道响应 CLI、MCP 初始化和未共享时的 `review_not_shared`。实际 PDF 窗口保存测试评论并主动共享，Review MCP 的 STDIO 进程经 SDK 返回评论原文。点击「停止共享」后再次读取返回错误。Review 服务测试在 Windows 和 Linux 上通过。 | 第二个 Windows 登录会话、Mac socket、账户切换和重启后重新发现端点。 |
| PDF 云上传 | 实际 WebView2 通过 Tauri 二进制 IPC 分块读取 PDF，再用 `File` 上传到隔离的 dev-cloud。回读 SHA-256 与源字节一致，为 `78fdf5641811f6b941d936913b28a89e0c2a2a3408d7164277be98a43608d326`。另修改已经读取 512 KiB 的 PDF，下一次读取被拒绝。Vitest 覆盖资料转移控制器的请求参数和结果处理。 | 两端从 UI 走推荐、本地单篇和目录到个人库和授权组织库，覆盖重复、取消、账号切换、断网及接近 256 MiB 时的内存峰值。 |
| 现有桌面操作 | Windows 实际窗口验证覆盖新建目录、右键新建笔记、保存、双击打开、排版正文、笔记回收站预览和恢复，以及白板回收站筛选、预览和独立确认窗口的永久删除。 | Windows 补测滚轮、快捷键、真实中文输入法、笔记永久删除、白板恢复和原生文件选择。Mac 重复上述操作并检查 Finder 定位。 |

Windows `liteasy-agent.exe --agent-cli capabilities` 和 `liteasy-agent.exe --agent-mcp` 使用同一登录会话运行的桌面实例。在 PDF 批注栏保存一条合成文字评论，选择「共享本篇评论」，用 Review MCP SDK 读取当前快照及文字后停止共享，再核对旧快照返回错误。在 Mac 重复上述读取，另外验证原有 `LITEASY_AGENT_SOCKET` 自定义路径。 [Review MCP 运行说明](../../../products/liteasy/services/review-mcp/README.md)

PDF 云上传每份文件上限 256 MiB。导出的排版 HTML、PDF 和页面数上限分别为 2 MiB、64 MiB 和 300 页。超限时缩减图片、拆分文件或改用 HTML/DOCX。原生验证范围为 Windows 11 x64 和 Apple Silicon Mac。后续安装包另行验收，本次兼容性改动的服务端范围为独立的本地 dev-cloud CORS。

Linux 和 Windows 的 `cargo check` 均通过，Rust 测试分别通过 260 和 242 项，各有 4 项标记为忽略。桌面 Vitest 全量通过 4,689 项，跳过 11 项，随后调整的评论栏和上传模块各自重新运行相关用例。`npm run ci:smoke`、前端构建、dev-cloud `server.test.mjs` 的 116 项及 Review MCP 的 5 项通过。Tauri 资源已核对 Git 跟踪状态，共享 schema 生成结果无差异。`ci:contracts` 的完整门禁留到干净交付提交执行。
