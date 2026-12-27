# UI-08 · 同类控件在主题和输入方式间保持一致

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S05、S15 · [执行约定](README.md)

**Blocked by** UI-07

**建议提交** `feat: 统一桌面控件的视觉层级和操作反馈`

## 范围

沿 `features/theme/surfaceTokens.css` → `ApplicationThemeProvider.tsx` → `shared/ui/productPrimitives.css` 核对正文与辅助文字、表面、间距、浅边框、焦点、选中、阴影和过渡。用 `ActionButton`、`IconAction`、`InlineNotice` 做第一组真实调用。旧变量和现用 props 先保持兼容。

## 验收

- [ ] 按 S15 采样按下、松开、取消和反转。只缩放图标，焦点与点击范围不动。相同动作按宽栏、溢出菜单、键盘和减少动态效果分别核验。
- [ ] 对比速问与另一处实际页面的同类操作，记录计算样式和前后图。减少重复描边和无意义强调，保留现有密度、布局 token、按钮命中范围和 4–8px 面板圆角。
- [ ] 用鼠标、键盘和粗指针展示静止、悬停、按下、焦点、选中与禁用。已选项获得焦点时仍能同时识别两种状态。禁用项不执行，图标按钮有名称和悬浮提示。
- [ ] 浅色、深色、强制颜色及减少动态效果下，状态可读。切主题后同一 portal 跟随，正文色和用户自行指定的内容样式不被全局选择器覆盖。
- [ ] 对共享改动反查受影响入口，列出局部覆盖与尚待迁移项，提交前复核约定的样图。

## 验证

单测 `productPrimitives.test.tsx`、`applicationAppearance.test.tsx`。浏览器 `productUi`、`applicationAppearance`、`workspacePreferences`、`quickAsk`。为旧调用方式和新样式分别留一个验证样本。
