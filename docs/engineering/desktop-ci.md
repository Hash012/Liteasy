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

主线查不到已通过的祖先时，会扩大到全部任务，并从启用这套规则前的主线版本 `f8cba2a8` 重算累计差异，包括此前取消的任务涉及的文档和额外浏览器文件。若该版本也不在当前历史中，`CI ready` 会报告基线不完整，避免后续把这次运行当作已验证起点。

## 本地预览与复现

在仓库根执行以下命令。`--base` 指向本地已核实的目标引用。预览使用共同祖先到工作区的差异，GitHub 还会核对实际合并候选。

```bash
node development/scripts/agent-check.mjs ci --base origin/main --json
bash .github/scripts/lint-workflows.sh
node --test .github/scripts/*.test.mjs
```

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

计划包含提交、比较基线（如有）、分片和运行器实际报告的用例。Vitest 在收集阶段失败的文件也会记录。缺少 `members` 的旧计划无法精确重放。语言环境或本地文件改变分片成员时，重放会报 `Test selection mismatch`。没有计划文件时，`browser 1 HEAD` 和 `browser 2 HEAD` 在干净检出上可运行默认清单的两片。两片均成功而汇总失败时，查看 `Verify combined browser coverage` 日志。汇总需要同一提交的两片报告。缺失或过期时，重新运行两片。

Windows 的平台配置、权限和窗口控制测试，以及移动端单测和浏览器用例，都能在 Linux、WSL 或对应的原生环境执行。在对应应用目录运行 `npm ci` 后，回到仓库根选择下列命令。跑 `mobile-browser` 前还需在移动应用目录执行 `npx playwright install chromium`。工作流使用相同入口，逐例检查结果。缺少指定测试文件或跳过普通用例都会失败。

```bash
node .github/scripts/run-client-tests.mjs windows
node .github/scripts/run-client-tests.mjs mobile
node .github/scripts/run-client-tests.mjs mobile-browser
```

- 桌面变更验证契约、类型、冒烟、前端构建和相关单测。Vitest 逐文件合并导入依赖与直接读取源码的测试，未能归属的输入触发全部桌面单测。普通用例跳过会失败，需要人工数据或单独授权的具名用例会单独记录为未验证。
- 局部界面跑相关真实浏览器场景，公共布局加跑默认清单，同时保留局部场景、改动的测试和夹具使用方。两片报告必须完整覆盖 Playwright 实际发现的用例，每个用例只通过一次。控件审查继续核对完整来源与新增项。
- 只改交互数学、科学图或流程图样例时，运行对应桌面契约和 API 编译器测试。科学图和流程图还会检查可视化提案。首次本地复现这些检查时，在仓库根执行 `npm ci --prefix products/liteasy/services/api --no-audit --no-fund`。只跑文献身份样例无需这一步。
- 官网、论坛、扩展和本地开发服务按实际使用方运行。桌面渲染器需验证管理端，批注同步需验证两个原生宿主。相关服务变更额外验证临时数据库、迁移和具名用例。数据库测试仅使用隔离的本地测试库。
- 预发布环境的 README 受部署测试约束。改它或部署模板时验证配置解析和操作说明。普通说明文档只做轻量检查。Review MCP 和推荐引擎各有独立的模块测试。
- Windows 原生检查包括平台配置、权限、窗口控制、开发模式编译、真实前端和宿主测试。Android 原生检查包括 ARM64 编译、协议单测和设备测试源码编译。日常检查均不制作安装包。

桌面目录使用 `.nvmrc` 指定的 Node，依赖用 `npm ci`，Rust 版本见 [Windows 工作流](../../.github/workflows/desktop-windows.yml)。按[验证指引](../../.agents/skills/liteasy-verify-changes/SKILL.md)运行受影响用例、`npm run ci:smoke`、`npm run build` 和干净提交上的 `npm run ci:contracts`。大小写、受跟踪的安装资源、锁文件及生成 schema 的洁净检查继续生效。

## 需要安装包时

维护者进入 **Actions → Build → Run workflow**，选择默认分支，或已在该分支历史上的标签。勾选至少一个平台。工作流文件需要先存在于默认分支，目标版本也需含新入口。旧提交标记、PR 标签和普通版本标签推送均不会代替手动操作。

| [Build](../../.github/workflows/build.yml) 输入 | 验证范围 |
| --- | --- |
| `windows` | 真实生产前端与服务端点、Windows 宿主测试、基准、最终 Release 链接、NSIS、安装与启动、洁净检查和上传 |
| `macos`、`linux` | 对应原生平台的内部候选包。签名、公证、真实设备体验另行验收 |
| `android` | 移动端与原生检查、调试 APK、ARM64 和 16 KiB 对齐验证、设备测试 APK 及上传 |
| `use-rust-cache` | Linux、macOS 可选的依赖缓存，不选择任何平台时仍会失败 |

多个桌面平台共用一次完整前端验证，包括两片 Vitest 和两片浏览器清单。各平台用自己的端点与工具链构建。Windows 在前端构建和 Release 链接后各验证一次生产设置初值、API 默认值和网页链接。发布校验会离线加载实际 `dist`，读取同步端点并拦截登录配置请求。Windows 使用 Edge，Linux 本地复验使用桌面应用的 Playwright Chromium。论坛网页地址须为 HTTPS 源，不能带路径、尾斜杠、凭据、查询或片段。Linux 和 macOS 的汇总按所选平台核对提交、步骤、包大小和校验和，并从 Debian 包和 macOS 应用的 `Info.plist` 读取实际版本，与桌面 `package.json` 比较。Android 调试包和设备测试包必须同时存在且非空，设备测试还需另行执行。Windows 最终链接与 NSIS 之间不得执行可能覆盖 EXE 的 Cargo 命令。安装启动自动化通过后仍需人工确认关键使用路径。

运行结束后，在此次 **Build** 的 **Artifacts** 区域下载所选平台的包和报告。
