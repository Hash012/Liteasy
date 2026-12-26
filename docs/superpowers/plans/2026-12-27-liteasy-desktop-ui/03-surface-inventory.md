# UI-03 · 从界面入口找到所有适用控件与宿主

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S03、S17 · [执行约定](README.md)

**Blocked by** None

**建议提交** `feat: 补全桌面界面入口和控件清单`

## 范围

扩展 `scripts/generate-ui-inventory.mjs` 与 `scripts/check-ui-boundaries.mjs`，兼容现有 `ui-surface-inventory.json` 和 M1–M6。保留自动生成的源码索引，另存可维护的入口、触发步骤和规则适用关系，避免重新生成覆盖人工判断。此步交付可枚举的候选集合，允许历史候选显式待归属。

## 验收

- [ ] 从 `features/dock/dockRegistry.ts`、`features/settings/settingsNavigation.ts`、`layout/AppShell.tsx`、`layout/AppDialogs.tsx` 和 Tauri 窗口创建点核对入口。区分主窗口、恢复窗口、隐藏工具页和系统界面。记录可用 Dock 区域及布局差异。
- [ ] 识别原生、Fluent、共享控件、导入别名、包装组件、portal 和嵌套浮层。区分同文件不同入口与同控件多个调用方。静态分析无法确认的分支保留给人工归属，运行时发现的新入口可回填。
- [ ] 以助手首页、笔记编辑器和速问为样本，查到原先漏记的按钮及宿主。导入一个共享控件不能将同文件其他控件标为已迁移。每条候选有稳定身份、路径、归属或明确的未归属原因。
- [ ] 用新增、改名、删除、别名、动态扩展与未识别包装器样本验证。漏登或重复 ID 能定位。连续生成两次无额外变化，受跟踪产物一同交付。

## 验证

在桌面目录执行 `npm run ui:inventory` 两次并比较两次输出内容，运行 `node --test scripts/check-ui-boundaries.node-test.mjs` 和新增的发现测试。展示从一个规则到调用方和从一个入口到规则的双向查询。
