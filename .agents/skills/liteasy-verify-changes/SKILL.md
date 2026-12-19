---
name: liteasy-verify-changes
description: 修改 Liteasy 仓库、编写测试、准备提交或 PR、推送、交付安装包和排查 CI 时，使用 agent-check 及受影响模块的测试、构建与契约检查。仅浏览或解释现有实现时跳过。
---

# Liteasy 修改验证

从仓库根目录确认当前分支、已有改动和本次修改范围，选择下列检查。复用仓库现有脚本，不另写一套检查实现；脚本定义以对应 `package.json`、`.github/scripts/` 和 workflow 为准。

需要安装依赖时使用 `npm ci`；有意升级依赖须同步锁文件。桌面 Node 版本读取 `products/liteasy/apps/desktop/.nvmrc`，Rust 版本读取 Windows workflow，Cargo 验证使用 `--locked`。

## 先确认实际检查范围

在仓库根执行 `git status --short --branch`、`git diff` 和 `git diff --cached`，另读相关未跟踪文件。准备 PR 时先确认目标引用，令 `base` 指向已核实的本地目标分支或 SHA，用 `git diff --name-status "$base"...HEAD` 补查已提交改动，按合并后的范围选择测试。遵守 [仓库规范](../../../AGENTS.md) 的分支与工作树授权要求。下面的 [agent-check](../../../development/scripts/README.md#agent-改动检查) 使用本地引用，既不抓取远端，也不提交、切换分支或发布 PR。

| 时机 | 运行方式 |
| --- | --- |
| 准备分支或 PR 标题 | `node development/scripts/agent-check.mjs names --branch "$branch" --pr-title "$title"`。使用拟定的短分支名和单行标题。提醒不代表获得建分支或发布授权。 |
| 调试未提交改动 | `node development/scripts/agent-check.mjs --base HEAD --json`。仅限本地排查，已提交的改动不在范围内。 |
| 已审控件所在文件变动，包括营销页下载配置 | 在根目录执行 `node --test development/scripts/agent-check/ui-control-sources.test.mjs`。整文件内容变更会使原审查记录失效。按失败提示复核控件并运行对应验收用例，核实后只更新相关记录的 `reviewedGitBlob`，不要批量刷新。新增或删除控件仍需完整 UI 检查。 |
| 提交前 | `node development/scripts/agent-check.mjs`。默认依次采用本地 `origin/main`、`main`、`HEAD`，确认显示的基线与本次任务一致。 |
| 交付 PR 或推送前 | `node development/scripts/agent-check.mjs --base "$base" --pr-title "$title" --json`。`base` 用目标分支已核实的本地引用或 SHA。核对 `scope.base` 和 `scope.head`，在实际推送的最终提交上检查安装包标记。另查 PR 正文和标签。 |
| Rust 格式或 UI 边界排查 | `node development/scripts/agent-check.mjs rust --base "$base"` 或 `node development/scripts/agent-check.mjs ui --base "$base"`。Rust 检查整个改动文件，清单或格式配置可能扩大范围。UI 规则或清单改动触发全量边界检查。加 `--all` 可主动检查存量，分开记录历史与新增问题。 |
| 控件交互、键盘、焦点、触摸或面板缩放 | `node development/scripts/agent-check.mjs ui --browser --base "$base"`。需桌面依赖和匹配的 Chromium。检查 `browser` 行和结果目录，按改动另跑实际用户路径。 |

比较从共同祖先到磁盘最终内容，暂存和未暂存可能互相抵消。Rust 和 UI 会检查未忽略的新文件。另用 `git diff --cached --check` 并审阅拟提交差异。只审特定提交或暂存区时，不能把混有其他改动的工作区结果归给该版本。

读取 `checks` 中各项的 `status`、`summary` 与 `findings`。退出码 `0` 仍需核对 `warning` 和 `skipped`。`1` 表示发现错误或启用 `--strict` 后有提醒，按文件、规则和用户影响复核。`2` 表示参数、环境或检查执行有问题，先补齐条件再跑受影响项。缺失的检查和 `skipped` 均不能算通过。

浏览器入口运行 `progressiveDisclosure` 和 `controlReviewV2` 两组控件用例。对抗式审查另按 [界面取证要求](../adversarial-audit/references/playwright.md) 运行相关场景并保存两种分辨率的原图。只征求设计意见时使用 [视觉设计建议](../visual-design-advice/SKILL.md)。

## 按改动选择验证

表中桌面 npm 和 Cargo 命令均在 `products/liteasy/apps/desktop/` 执行；标明仓库根目录的除外。

| 改动范围 | 最低验证 |
| --- | --- |
| 仅文档或说明 | 仓库根目录执行 `git diff --check`，核对引用路径与命令；不运行完整测试或安装包构建。 |
| Agent 规范与技能库 | 根目录执行 `node --test development/scripts/agent-check/skills.test.mjs`。改动 UI 取证工具时加跑 `node --test .agents/skills/adversarial-audit/scripts/capture-ui.test.mjs` 和实际场景。 |
| `agent-check` 本身 | 根目录执行 `node --test development/scripts/agent-check.test.mjs development/scripts/agent-check/*.test.mjs`，按影响验证子命令的正常、违规和执行失败路径。 |
| 桌面代码、测试、资源、依赖或配置 | 受影响测试、`npm run ci:smoke`、`npm run build`；提交后、推送前在干净提交上运行 `npm run ci:contracts`。 |
| 桌面 Rust 宿主 | 运行受影响的 `cargo test --locked --manifest-path src-tauri/Cargo.toml` 用例，以及 `cargo check --locked --all-targets --no-default-features --manifest-path src-tauri/Cargo.toml`；涉及默认 feature 的测试前先构建真实前端。 |
| CI workflow、复合 action 或 CI 脚本 | 仓库根目录执行 `bash .github/scripts/lint-workflows.sh` 和 `node --test .github/scripts/*.test.mjs`，再运行改动直接影响的检查。 |
| 其他产品或服务 | 在对应模块执行受影响测试与已有构建或检查命令，参考下表。 |
| 待交付安装包 | 相关检查通过后，在最终提交上请求完整 Installer CI，确认测试、Release 链接、NSIS、cleanliness 和上传均成功。 |

跨模块改动覆盖各受影响模块。同一份代码每项检查通过一次即可；只有新改动影响结果、发生失败或有未解决疑点时才重跑，不用反复运行全套 CI 定位问题。

| 模块目录 | 已有验证入口 |
| --- | --- |
| `products/liteasy/apps/desktop/` | `npm test`、`npm run ci:smoke`、`npm run build`、`npm run ci:contracts`；按上表选择。 |
| `products/liteasy/apps/mobile/` | 按范围执行 `npm test`、`npm run build`、`npm run test:browser`。移动宿主用该目录下的 `src-tauri/Cargo.toml`，共享批注同步用 `cargo test --locked --manifest-path ../../packages/annotation-sync/Cargo.toml`。原生检查见 [Android 工作流](../../../.github/workflows/mobile-android.yml)。 |
| `products/liteasy/apps/admin/` | `npm test`、`npm run build`。 |
| `products/liteasy/services/api/` | `npm test`。 |
| `products/intuecho/` | `npm test`、`npm run build`。 |
| `platform/identity-service/` | `npm test`。 |
| `products/marketing/` | `npm test`；需要浏览器验收时查看该模块已有脚本。 |

## 静态检查入口

优先扩展已有 Lint、formatter、编译器或 CI 检查，新规则用有效和违规样本验证。以下命令均从桌面目录执行。

| 修改内容 | 已有检查入口 |
| --- | --- |
| 模块名大小写、Tauri 资源和语言策略 | `npm run ci:smoke`。 |
| 资源跟踪、生成契约、TypeScript（含 import 大小写）和受检路径 clean 状态 | `npm run ci:contracts`。 |
| 富正文渲染与净化边界 | `npm run ci:content`。 |
| 文档导出依赖与内容来源边界 | `npm run ci:export`。 |
| Fluent 组件、主题、颜色与层级 token、UI 控件及表面清单 | `npm run ci:ui`。 |

按本次改动涉及的规则选择检查，不因普通文档改动运行这些命令。当前仓库尚无统一代码风格 Lint 配置，上述检查不能等同于格式与命名风格已经全量覆盖。

## 测试位置与行为覆盖

- 桌面测试放在 `products/liteasy/apps/desktop/src/tests/`，命名为 `*.test.ts(x)`；`AppShell.test.tsx` 只保留 smoke 和关键集成路径。
- 服务测试使用 Node test runner，与服务模块同目录，命名为 `*.test.mjs`。稳定测试数据放在 `development/test-data/`，运行生成物不得提交。
- 修改共享组件的文案、交互或回调时，用 `rg` 追踪旧文案、旧回调、调用方和测试，覆盖相关面板、布局、消息路由及持久化集成，不能只运行同名组件测试。
- 筛选器与条目可能同名时，断言限定到目标条目。交互变更验证用户行为和真实请求内容，不以删除断言或跳过测试消除失败。
- 一次安装包交付包含多个功能改动且受影响范围不确定时，推送前运行一次完整桌面测试。

## 生成文件、换行与干净提交

- 修改 schema 定义或生成器后，运行对应现有生成命令，提交应受跟踪的产物；再次生成应得到相同内容。
- `products/liteasy/packages/shared/*.schema.json` 通过 `.gitattributes` 设为 `text eol=lf`，生成器保持 LF 输出。不要依赖开发机的 `core.autocrlf` 默认值。
- 出现批量 modified 时，先比较实际内容与 `git ls-files --eol`，区分内容变化和换行漂移。换行规则变更只对相关路径执行 `git add --renormalize`，检查暂存差异。
- `check-clean` 同时检查已暂存、未暂存和未跟踪变化。有意修改锁文件或 schema 时，先审查并提交，再在干净提交上重新生成、检查；隔离验证遵守根目录 `AGENTS.md` 的分支与工作树规则。
- 涉及桌面构建、依赖或生成契约的修改，在提交后、推送前执行下列原有检查。同一份代码已通过 `ci:contracts` 时无需重复执行。

```bash
cd products/liteasy/apps/desktop
node ../../../../.github/scripts/check-clean.mjs package-lock.json src-tauri/Cargo.lock ../../packages/shared
```

- 新增或重命名模块后，用 `ci:smoke` 检查命名和 Tauri 资源；安装器需要的资源必须受 Git 跟踪。
- 修改版本时，核对桌面 `package.json`、`package-lock.json` 的根版本和根包版本、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 的应用包版本、`src-tauri/tauri.conf.json` 一致。

## Installer CI 的触发与验收

- 普通提交及 PR 标题和正文避免 `[windows-installer]`、`[build-installer]` 两类标记，匹配时不分大小写；需要安装包验证或用户明确要求时才启用。
- push 策略只检查 HEAD 提交消息，标记必须在本次推送的最后一个提交上。
- PR 标题、正文中的标记，以及 `windows-installer` / `build-installer` label 也会触发完整流程，持续开发的 PR 不要无意保留这些入口；手动运行可使用 `build-installer` 输入。
- 缺少本地工具或 Windows 环境时，记录未验证项，并使用现有 CI 验证。Linux 或不同工具链检查通过不能表述为 Windows Installer 已通过。

## 结果说明

完成后简要说明验证范围、已执行检查、结果与未验证项。环境受限时写明原因和后续验证入口，不将未执行的检查描述为通过。若在对抗式审查中引用本流程，验证详情仅写入审查报告，会话沿用三级计数约定。
