# Repository Guidelines

## 修改范围

- 开始前确认当前分支、工作区与目标范围，保留用户已有修改。为隔离任务或验证，可按需创建 Git 分支和工作树，无需另行确认。说明用途和基线，完成后清理自己创建的临时工作树，保留待评审的分支。提交、推送、合并仍按用户授权范围执行。
- 除非用户指定，不主动更新用户手册和语言包；新功能用中文兜底。
- 本地密钥写入 `development/dev-cloud/.env.local`，不得提交密钥或敏感配置。
- 按 [Agent 技能索引](.agents/CATALOG.md) 选择任务入口。技能中的示例不授权提交、推送、向外部服务发送代码或修改被审内容。

## 模块边界

- `products/liteasy/`、`products/intuecho/`、`products/marketing/` 分别承载桌面产品、论坛与营销站；公共账号生命周期适配器位于 `platform/identity-service/`。
- 桌面代码位于 `products/liteasy/apps/desktop/`，依赖方向为 `layout -> controllers -> features -> shared types / clients`。`AppShell` 只组合界面，跨模块行为进入 controller，功能实现进入对应 feature。
- 代码目录用小写 kebab-case 和清楚的业务名。TypeScript 使用两空格、双引号和分号，组件使用 PascalCase，Hook 使用 useThing，其他文件与函数使用 camelCase。Rust 遵循 rustfmt。
- `development/dev-cloud/` 仅供本地开发；正式 Liteasy API 位于 `products/liteasy/services/api/`。开发实现不得进入生产服务，生产服务不得依赖 `development/`，readiness 不代表生产验收。
- Intuecho API 使用独立业务数据库，不得与 Liteasy API 共享连接池或凭据。

## CI 易错项

- 工具链版本沿用桌面 `.nvmrc` 和 Windows workflow；安装依赖使用 `npm ci`，Cargo 使用 `--locked`，有意升级依赖时同步锁文件。
- 文件名与 import 大小写一致，禁止仅大小写不同的模块名；仅大小写重命名通过中间文件名执行 `git mv`。安装器所需资源必须加入 Git。
- 修改 schema 定义或生成器时，同步生成并提交受跟踪产物，重复生成应无变化；共享 `*.schema.json` 保持 LF，并由 `.gitattributes` 约束，避免换行漂移。
- 修改版本时同步桌面 npm、Tauri、Cargo 配置及锁文件；具体文件见验证 skill。
- 生成契约的 clean 检查会拒绝受检路径的暂存、未暂存和未跟踪变化；有意修改应先审查并提交，再验证，暂存不等于 clean。
- 不通过跳过测试、削弱断言、关闭门禁或扩大豁免来消除 CI 失败；检查范围和排障步骤按验证 skill 执行。

## 界面约束

- 保留 `7c0da2c` 引入的 Fluent 2 基线：图标优先活动栏、紧凑分层面板、4–8px 圆角、浅边框和低层级阴影；保留现有 FluentProvider 与布局 token。
- 交互组件优先使用 `@fluentui/react-components`，图标使用 `@fluentui/react-icons`；不使用 emoji 或混入其他图标库。图标按钮提供可访问名称和悬浮提示，状态不能仅靠颜色表达。
- 不把模型、实现方式或开发状态作为常驻界面文案。
- 推广 UI 规则时用 `node development/scripts/agent-check.mjs ui --coverage --json` 反查调用方、浮层与原生窗口。检查 `scope.coverage.pending`，逐项记录入口和证据。必须区分已验场景与其他待核对入口，不能用共享组件通过代替全部页面通过。
- Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.

## 验证与交付

- 修改仓库内容、编写测试或准备提交、推送、交付时，先读取 [liteasy-verify-changes](.agents/skills/liteasy-verify-changes/SKILL.md)，按改动范围执行验证；仅浏览或解释现有实现时无需加载。
- 提交前从仓库根运行 `node development/scripts/agent-check.mjs`。准备 PR 时传入目标基线和拟用标题。检查范围、退出码与追加验证见上述技能。
- 完成新增功能后，主动说明影响使用的输入限制与前提，包括适用操作或字段、具体要求，以及不符合时的处理方式。
- 提交使用简短祈使式主题，常用 `feat:`、`test:`、`docs:`。
