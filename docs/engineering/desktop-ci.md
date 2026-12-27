# PR 检查和手动构建

## 日常协作

先开草稿，准备好后点 **Ready for review**。维护者审核代码，确认当前合并候选的 **CI ready** 已通过再合并。贡献者无需添加标签、填写特殊提交消息或选择平台。

| 操作 | 自动检查 |
| --- | --- |
| 只推普通开发分支、更新草稿 | 不启动验证任务 |
| 打开、更新、重新打开正式 PR，草稿转正式，改目标分支 | 验证完整 PR 与目标分支的合并候选。同一 PR 只保留最新一轮 |
| 仅改标题、正文或标签 | 不触发测试，不打断在跑的候选 |
| 转回草稿或关闭 | 取消该 PR 的旧一轮 |
| 合并队列 | 检查队列的组合提交 |
| 合入 main | 从已验证的主线祖先累计差异。只有相同基线和文件树、可信规则及对应 PR 门禁实际通过时才复用。直推或证据不足时补验，首次运行或历史不可用时扩大检查 |

[CI 入口](../../.github/workflows/desktop-ci.yml)先检查 Git 差异、文件格式和普通文档的相对链接，再调用[范围选择器](../../.github/scripts/ci-scope.mjs)。改名包含原路径和新路径。只改说明文档时没有产品任务，仍会产生独立的轻量汇总结论。必需任务失败、跳过、取消、报告缺失时不能放行。PR 只读，无发布凭据。工作流本身不会配置远端分支保护。需要强制合入规则时，选择 `CI ready`，并要求候选与目标分支保持最新或启用合并队列。

主线按第一父提交逐次累计改动。上次成功以来改过再撤回的路径也会补验。主线查不到已通过的祖先时，会扩大到全部任务，并从启用这套规则前的主线版本 `f8cba2a8` 重算累计差异，包括此前取消的任务涉及的文档和额外浏览器文件。若该版本也不在当前历史中，`CI ready` 会报告基线不完整，避免后续把这次运行当作已验证起点。

## 本地预览与复现

在仓库根执行以下命令。`--base` 指向本地已核实的目标引用。预览使用共同祖先到工作区的差异，GitHub 还会核对实际合并候选。

```bash
node development/scripts/agent-check.mjs ci --base origin/main --json
bash .github/scripts/lint-workflows.sh
node --test .github/scripts/*.test.mjs
```

准备好对应应用的依赖后，运行 `node development/scripts/agent-check.mjs ci --base origin/main --run`。这会按同一个计划检查文档和差异，运行选中的桌面和移动端测试、Windows 配置单测及 CI 或 Agent 工具测试。桌面套件在本地一次运行选中范围。查看每项的 `passed`、`failed`、`skipped` 或 `error`。完整的 `ci:contracts`、独立服务和原生宿主等未执行项仍需另验。本地结果不会上传，也不能替代 GitHub 的 `CI ready`。

需要 Chromium 时先在应用目录执行 `npx playwright install chromium`。本地预检会从子进程环境中移除外部模型开关、`PLAYWRIGHT_BASE_URL`、`PW_TEST_CONNECT_*` 和 `SELENIUM_REMOTE_*`，保留本机浏览器缓存路径。桌面和移动端的 Vite 端口分别为 1425、1423，被占用时会中止。两端的 CI 运行器只比对截图，缺失或不匹配都会失败，不会在源码目录补图或更新基线。

### 生产构建中文 PDF 阅读

预览中的 `scope.ci.desktop.reading` 给出触发原因、场景和执行任务。应用入口、PDF 加载与提取、阅读界面、打包资源、相关依赖和验证器会触发检查。只影响 Windows 嵌入时复用 Windows 宿主构建。混合变更保留所有原任务，生产阅读只在其中一处执行。普通文档不启动浏览器。

选中时，`ci --run` 会将共享契约的生成结果与磁盘上的 `*.schema.json` 比对，缺失或不一致时停止本次构建，保留文件和删除状态。核对通过后会重建并覆盖桌面 `dist`。手动执行 `npm run build` 和各项 `npm run schema:*` 仍会写入契约，请先保存本地修改。

每次生产构建都将字符映射、字体、WebAssembly 和工作线程与锁定依赖逐字节比对。阅读检查在独立的离线浏览器中从文献库导入中文 PDF，按文件名搜索，打开第一页并拖选高亮。正文及高亮摘录都应为“中文1”，不能出现字体警告。Windows 使用 Edge，Linux 本地使用 Playwright Chromium。

单独排障时，在桌面目录执行 `npm run build` 和 `npm run verify:pdf-reading`。本地记录位于 `test-results/production-pdf/`，通过预检执行时在当次 `tmp/ci/runs/` 子目录内。重放已有报告用 `npm run verify:pdf-reading -- --replay <report.json>`。请先保留原始输出，提交、样本或资源摘要不同会在启动浏览器前停止。GitHub 的 `pdf-reading-*` 附件只保存清单和诊断。检查门禁自身时可执行 `node --test scripts/pdf-reading.integration.mjs`，它只改临时副本。

按 `CI ready` 中的尝试编号和首个失败步骤定位问题。任务累计时长排除跳过项和汇总自身，可能高于实际等待时间。比较相同事件、范围和 npm 缓存状态的样本，单列取消及重跑恢复。阅读报告按浏览器启动、导入、搜索、页面、选区和证据校验分段计时。

复现桌面失败时，先在桌面目录安装锁定依赖，浏览器场景还需匹配的 Chromium。回到仓库根执行下列对应命令。参数 `0` 表示按本地变更选择用例。CI 显示全量分片时，把 `0` 换为失败分片的编号 `1` 或 `2`。本地没有相关浏览器场景时无需运行第二条。

```bash
node .github/scripts/run-desktop-tests.mjs unit 0 origin/main
node .github/scripts/run-desktop-tests.mjs browser 0 origin/main
```

先查契约、依赖安装和测试步骤的日志。测试运行器写出用例报告且计划上传成功后，失败分片的步骤摘要才会给出重放命令。从该次运行的 Artifacts 下载对应报告，把其中的 `browser-plan-2.json` 或 `unit-plan-0.json` 放到 `tmp/ci/`。以下命令需要在与报告一致的合并候选提交上从仓库根执行。

```bash
node .github/scripts/run-desktop-tests.mjs browser 2 --plan tmp/ci/browser-plan-2.json
node .github/scripts/run-desktop-tests.mjs unit 0 --plan tmp/ci/unit-plan-0.json
```

本地预检和每次桌面重放都在 `tmp/ci/runs/` 创建独立目录。计划记录提交、基线、用例、单测的可选条件及实际跳过清单。条件变更或老计划缺少必要字段时，单测会在发现用例前停止。需要按当前改动重新选测时，用 `node development/scripts/agent-check.mjs ci --run` 启动一次独立的本地检查。测试成员或跳过集合变化也会使重放失败。需要外部输入的用例单列为未验证。请勿把密钥写入计划。

GitHub 按运行编号和尝试次数分别保存桌面报告。合并时核对提交、分片和用例，重跑只需补齐本轮失败的片。两片均通过而汇总失败时，查看 `Verify combined browser coverage and unit files`。报告缺失或已过保留期时，重新运行两片。若任务失败，先查 `CI ready` 指向的首个失败步骤。检出或安装失败时，下游产品测试可能尚未开始。

Windows 的平台配置、权限和窗口控制测试，以及移动端单测和浏览器用例，都能在 Linux、WSL 或对应的原生环境执行。在对应应用目录运行 `npm ci` 后，回到仓库根选择下列命令。跑 `mobile-browser` 前还需在移动应用目录执行 `npx playwright install chromium`。工作流使用相同入口，逐例检查结果。缺少指定测试文件或跳过普通用例都会失败。

```bash
node .github/scripts/run-client-tests.mjs windows
node .github/scripts/run-client-tests.mjs mobile
node .github/scripts/run-client-tests.mjs mobile-browser
```

- 桌面变更验证契约、类型、冒烟、前端构建和相关单测。Vitest 逐文件合并导入依赖与直接读取源码的测试，未能归属的输入触发全部桌面单测。普通用例跳过会失败，需要人工数据或单独授权的具名用例会单独记录为未验证。
- 浏览器日常回归采用桌面 `ci:ui-browser` 清单。公共布局改动会运行这份清单。局部改动按功能、测试文件和资源使用方追加场景。截图基线归所属测试，字形 PDF 归真正读取样本的场景。夹具归属不明时扩大范围，原因记录在计划中。Linux 截图环境使用 Chromium 和 Noto CJK。原生安装、设备或外部模型测试需要各自环境和授权。
- 批量导入时，关联路径的 JSON 超过 16,000 个字符就改跑全部桌面单测，仅保留浏览器选测需要的路径。若桌面计划仍超过 48 KiB，就不再通过环境变量传递路径清单。已选中的浏览器任务会从当前检出发现全部用例并分两片执行。
- 两片 Vitest 必须覆盖本轮发现的全部文件，按文件核对执行前收集的用例和结果。Playwright 按用例核对两片并集和重复项。移动端单测始终执行，浏览器测试按计划执行，两者独立核对发现清单和候选提交。
- 只改交互数学、科学图或流程图样例时，运行对应桌面契约和 API 编译器测试。科学图和流程图还会检查可视化提案。首次本地复现这些检查时，在仓库根执行 `npm ci --prefix products/liteasy/services/api --no-audit --no-fund`。只跑文献身份样例无需这一步。
- 官网、论坛、扩展和本地开发服务按实际使用方运行。桌面渲染器需验证管理端，批注同步需验证两个原生宿主。相关服务变更额外验证临时数据库、迁移和具名用例。数据库测试仅使用隔离的本地测试库。
- 预发布环境的 README 受部署测试约束。改它或部署模板时验证配置解析和操作说明。普通说明文档只做轻量检查。Review MCP 和推荐引擎各有独立的模块测试。
- Windows 原生检查包括平台配置、权限、窗口控制、开发模式编译、真实前端和宿主测试。Android 原生检查包括 ARM64 编译、协议单测和设备测试源码编译。日常检查均不制作安装包。

桌面目录使用 `.nvmrc` 指定的 Node，依赖用 `npm ci`，Rust 版本见 [Windows 工作流](../../.github/workflows/desktop-windows.yml)。按[验证指引](../../.agents/skills/liteasy-verify-changes/SKILL.md)运行受影响用例、`npm run ci:smoke`、`npm run build` 和干净提交上的 `npm run ci:contracts`。大小写、受跟踪的安装资源、锁文件及生成 schema 的洁净检查继续生效。

## 需要安装包时

维护者进入 **Actions → Build → Run workflow**，选择目标分支或标签并勾选至少一个平台。默认分支及其历史中的标签可按需选择各平台。工作流文件需要先存在于默认分支，目标版本也需含新入口。旧提交标记、PR 标签和普通版本标签推送均不会代替手动操作。

**合入前验收。** 选择本仓库的功能分支，只勾选 Windows。勾选其他平台会在选择阶段失败。若分支仍使用旧工作流，先同步默认分支再发起新运行。Windows Preview 保留完整测试、Release 链接、中文 PDF 阅读、NSIS 安装启动卸载和洁净检查。下载本次运行中带 `preview-<完整提交 SHA>` 的安装包制品，保留 7 天。核对提交与待评审版本一致，代码更新后重新构建。此操作不创建 Release。

预览版使用 `LiteasyPreview` 安装目录、`com.liteasy.desktop.preview` 应用标识和 `liteasy-preview` 协议。多个预览包共用预览版身份。系统凭据和手动选择的外部目录仍可能共用，建议在单独的 Windows 测试账号里使用样例资料。需使用正式版协议回调的流程另行验收。

| [Build](../../.github/workflows/build.yml) 输入 | 验证范围 |
| --- | --- |
| `windows` | 真实生产前端与服务端点、Windows 宿主测试、基准、最终 Release 链接、中文 PDF 离线阅读、NSIS、安装启动卸载、洁净检查和上传 |
| `macos`、`linux` | 对应原生平台的内部候选包。签名、公证、真实设备体验另行验收 |
| `android` | 移动端与原生检查、调试 APK、ARM64 和 16 KiB 对齐验证、设备测试 APK 及上传 |
| `use-rust-cache` | Linux、macOS 可选的依赖缓存，不选择任何平台时仍会失败 |

多个桌面平台共用一次完整前端验证，包括两片 Vitest 和两片浏览器清单。各平台用自己的端点与工具链构建。Windows 在前端构建和 Release 链接后各验证一次生产设置初值、API 默认值和网页链接。发布校验会离线加载实际 `dist`，核对挂载后的云代理、控制平面、论坛设置，读取同步端点并拦截登录配置请求。Windows 使用 Edge，Linux 本地复验使用桌面应用的 Playwright Chromium。论坛网页地址须为 HTTPS 源，不能带路径、尾斜杠、凭据、查询或片段。Linux 和 macOS 的汇总按所选平台核对提交、步骤、包大小和校验和，并从 Debian 包和 macOS 应用的 `Info.plist` 读取实际版本，与桌面 `package.json` 比较。Android 调试包和设备测试包必须同时存在且非空，设备测试还需另行执行。Windows 只上传安装启动验证通过且卸载后哈希未变的安装文件。Windows 最终链接与 NSIS 之间不得执行可能覆盖 EXE 的 Cargo 命令。安装启动自动化通过后仍需人工确认关键使用路径。

Windows 在 Tauri 最后一次重建前端后重新验证阅读，封装及上传前分别复核构建编号和资源摘要。旧报告、重建或替换文件都会阻止交付。Linux、macOS 的候选包结构检查和 Android 调试包检查不提供这项阅读或安装结论。

运行结束后，在此次 **Build** 的 **Artifacts** 区域下载所选平台的包和报告。
