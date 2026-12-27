# UI-18 · 扩展页面与制作预览沿用宿主的交互规范

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S05、S09、S13、S17 · [执行约定](README.md)

**Blocked by** UI-12

**建议提交** `feat: 统一扩展宿主控件与异常反馈`

## 范围

从 `features/extensions/ExtensionViews.tsx`、`features/visual-blocks/ComponentTreeView.tsx` 与 `features/workflow-studio/WorkflowStudio.tsx` 进入。比较内置控件、扩展宿主和作者预览，保留现有声明式组件目录、授权与内容样式边界。

## 验收

- [ ] 用本地示例扩展实际注册、打开、移动并重开页面。清单能把动态入口指向宿主模板和实例，记录设置、弹窗、空状态及实例独有的控件。
- [ ] 列表、状态、选择器和弹窗沿用宿主交互约定。切主题时应用控件及 portal 一致。预览明确指定的主题、白板坐标和文档样式保持原意。
- [ ] 缺失或无效扩展有可理解的占位与返回路径，不丢历史布局和编辑草稿。原始诊断按需展示且脱敏。拒绝未经注册的控件，保留原有验证边界。
- [ ] 用第二个不同入口确认不能拿首个实例证据替代全部扩展。记录运行时新发现项，注明模板覆盖范围和仍需实测的实例。

## 验证

单测 `extensionIntegration.test.tsx`、`extensionWorkbench.test.tsx`、`workflowStudioFailures.test.tsx`。浏览器 `extensionPlatform`、`studioEditing`、`uiScale`、`objectWorkbenchInteractions`。仅使用隔离测试工作区，不对外发布。
