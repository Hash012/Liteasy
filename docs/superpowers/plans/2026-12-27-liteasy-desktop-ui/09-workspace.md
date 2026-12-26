# UI-09 · 移动或缩窄工作区时仍能辨认对象与命令

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S05、S06、S15 · [执行约定](README.md)

**Blocked by** UI-08

**建议提交** `feat: 精简工作区命令并保留停靠反馈`

## 范围

从 `layout/ActivityBar.tsx`、`WorkspaceCommandBar.tsx`、`features/dock/DockRegion.tsx`、`styles/workspaceShell.css` 处理活动栏、工具栏、标签与拖动落点。复用 `controllers/useWorkspaceShellController.ts` 的命令身份、优先级和可用条件。

## 验收

- [ ] 用同一长标题在宽窗和窄窗间切换。优先保留对象、返回和常用命令，低频命令进入带文字的更多菜单。命令不会换到窗口按钮下方，菜单与原命令的作用域和选中值相同。
- [ ] 焦点从文献库转至笔记、设置和阅读器，活动入口与当前对象同步。命令收进菜单时键盘仍可达，关闭后焦点有去处。
- [ ] 拖动显示可落区域，移出、取消、放下后提示清除。用菜单完成等价移动。改变位置或临时折叠再展开保留阅读页与草稿，显式关闭继续走既有保护流程。
- [ ] 验证标题栏空白拖动区域与可点击控件不重叠。真实窗口拖动、最小化和关闭由 UI-19 另验。

## 验证

浏览器 `workspaceShell`、`dockWorkspace`、`dockTabs`、`uiRefinement`。至少演示 400px 与 1280px 窗口各一次，另在宽窗口内缩窄单个面板。
