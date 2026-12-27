# UI-12 · 嵌套浮层可逐级退出，窄窗保留关键动作

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S05、S09、S15 · [执行约定](README.md)

**Blocked by** UI-08

**建议提交** `fix: 统一浮层布局和焦点返回`

## 范围

核对 `shared/ui/productPrimitives.tsx` 中 `ResponsiveOverlay`、`ModalSurface` 与 `OptionPicker` 的标题、滚动区、动作区与焦点约定。先贯通全局搜索、组织表单和速问的嵌套选择器。优先适配既有 Fluent 接口，保留非模态阅读。

## 验收

- [ ] 通过 `features/global-search/GlobalSearchDialog.tsx` 或组织表单打开嵌套菜单和选择器，Escape 每次只关闭最内层并回到正确触发器。模态内焦点可循环，非模态允许回到阅读区。
- [ ] 分别改变窗口宽度、可用面板宽度和高度，覆盖边角锚点。切换为窄屏对话框后输入、选择和错误保留。长正文独立滚动，标题、关闭与主动作不被裁剪。
- [ ] 确认框指出对象和后果，默认焦点避开不可逆动作。等待期间按既有约束保护提交。模拟失败保留表单，纠正后只产生一次有效请求。
- [ ] 从 portal 返回时验证主题、层级与焦点。若触发器已消失，回到同一任务的可操作后继。复查其他直接使用 Fluent 弹窗的入口。

## 验证

浏览器 `controlReviewV2`、`productUi`、`globalSearch`、`uiRefinement`、`quickAsk`。核对键盘顺序、实际表单载荷和失败态截图。
