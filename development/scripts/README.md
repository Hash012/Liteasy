# Repository scripts

仓库级只读检查与维护工具：

- [`agent-check.mjs`](#agent-改动检查) 在本地检查本次改动、分支和拟用 PR 标题。
- `smoke-dev-cloud.mjs`：检查正在运行的本地开发 API。
- `verify-filesystem-release-evidence.mjs`：验证文件系统发布证据。
- `md-to-pdf.mjs`：调用 `development/tools/md-to-pdf` 转换文档。

脚本必须从仓库根目录可定位依赖，不写入产品源码目录；新增脚本应有同目录测试或在所属包中有聚焦测试。

## Agent 改动检查

从仓库根目录运行。默认只读，不拉取远端、不修改源码或 Git 状态，不创建分支或 PR。按 [liteasy-verify-changes](../../.agents/skills/liteasy-verify-changes/SKILL.md) 选择检查、追加测试与构建。

```bash
node development/scripts/agent-check.mjs
node development/scripts/agent-check.mjs --base HEAD --pr-title "fix(desktop): 恢复滚动位置" --json
node development/scripts/agent-check.mjs names --branch fix/reader-scroll --pr-title "fix: 恢复滚动位置"
node development/scripts/agent-check.mjs rust --all
node development/scripts/agent-check.mjs ui --browser
```

默认依次查找本地 `origin/main`、`main`、`HEAD`，从选定引用与 `HEAD` 的共同祖先比较到磁盘上的当前内容。用 `--base <ref>` 指定本地可解析的提交或分支。用 `--base HEAD` 只检查未提交改动。已暂存与未暂存改动按最终内容合并检查，Rust 和 UI 也包含 Git 未忽略的新文件。`git diff --check` 只覆盖已跟踪文件。

| 检查 | 范围与准备 |
| --- | --- |
| `names` | `--branch` 接受 Git 合法短分支名，默认检查当前分支。仅在传入 `--pr-title` 时检查非空单行标题。分支 `组名/短横线描述` 与标题 `type(scope): 动作和对象` 属于建议，scope 可省略。安装包仅由维护者手动选择平台。 |
| `ci` | 用[远端共用的范围选择器](../../.github/scripts/ci-scope.mjs)预览正式 PR 的检查。用 `--json` 查看 `scope.ci` 及选择原因。默认只预览。实际合并候选变化时远端还会补验。 |
| `ci --run` | [本地预检](../../docs/engineering/desktop-ci.md#本地预览与复现)按计划调用已有测试入口。选中生产 PDF 阅读时会重新构建桌面前端并覆盖本地 `dist`。计划、结果及仍需另验的项目保存在 `tmp/ci/runs/`。 |
| `rust` | 使用 rustup 和 [Windows workflow](../../.github/workflows/desktop-windows.yml) 固定的 rustfmt，按 Cargo.toml 的 edition 执行 `rustfmt --check`。检查 Liteasy 改动的整个源文件，跳过模块递归。清单或格式配置变更会扩大到对应目录。`--all` 覆盖产品内全部 Rust 源码。 |
| `ui` | 使用[桌面 Node 版本](../../products/liteasy/apps/desktop/.nvmrc)，依赖缺失时在桌面目录执行 `npm ci`。复用现有控件决策、界面清单和边界检查，包括产品及开发脚本内嵌的控件。桌面代码另查 feature 对 layout 的反向依赖，提醒图标、键盘、主按钮层级、常驻文案、面板圆角和焦点样式问题。默认比较前后代码，按出现次数扣除旧提醒。UI 规则或清单改动会运行原有全量边界检查。`--all` 同时扫描存量设计问题。 |
| `--browser` | 显式加跑 `progressiveDisclosure` 和 `controlReviewV2` 两组 Playwright 测试，需安装对应 Chromium 或设置 `PLAYWRIGHT_EXECUTABLE_PATH`。使用本次启动的本地 Vite 实例，截图和 `playwright.json` 保存在桌面 `test-results/agent-check-*/`。只跑一组、跳过用例或出现不稳定结果时不能判为通过。用例覆盖面板缩放、触控、键盘、焦点和草稿等交互。 |

`--json` 输出 `scope`、`checks`、`exitCode`，供代理按 `status` 和 `findings[].rule` 处理。退出码 `0` 表示所执行的检查没有阻断项，`1` 表示发现错误或 `--strict` 下出现提醒，`2` 表示参数或执行问题。`skipped` 表示未执行。静态提醒需要结合实际界面核实，浏览器样例只覆盖所列场景。推送前仍按 [AGENTS.md](../../AGENTS.md) 执行受影响测试、构建与契约检查。

规则设计参考 Lauren Tan 的 [pstack 工程原则](https://github.com/cursor/plugins/blob/main/pstack/README.md#principles)，把可重复判断做成可复跑的检查。界面规则对照 [Fluent 2 按钮层级](https://fluent2.microsoft.design/components/web/react/core/button/usage)、[Tooltip](https://fluent2.microsoft.design/components/web/react/core/tooltip/usage)、[WAI-ARIA 按钮模式](https://www.w3.org/WAI/ARIA/apg/patterns/button/) 和 [WCAG 焦点可见性](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html)。维护工具时在仓库根目录执行以下测试。涉及 UI 的用例复用桌面依赖。

```bash
node --test development/scripts/agent-check.test.mjs development/scripts/agent-check/*.test.mjs
```

## 运行与验证

从仓库根目录按用途执行：

```bash
# dev-cloud 必须已启动
node development/scripts/smoke-dev-cloud.mjs http://127.0.0.1:8787

# 校验一份发布证据 manifest
node development/scripts/verify-filesystem-release-evidence.mjs <manifest.json>

# 首次安装转换工具，再生成 PDF
npm install --prefix development/tools/md-to-pdf
node development/scripts/md-to-pdf.mjs <input.md> --output <output.pdf>
```

`<...>` 是调用者必须替换的路径，不要原样输入。脚本失败时返回非零退出码，可直接用于 CI 或验收记录。

## 开发测试账号

这些脚本不需要人员账号。smoke 只访问匿名健康检查和本地控制台外壳；发布证据校验与文档转换只读取调用者给出的文件。任何密码、token 或 API key 都不得作为命令行参数或写入结果文件。
