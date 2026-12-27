# UI-13 · PDF 常规反馈不挤占正文，写入风险持续可见

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S10、S15、S16 · [执行约定](README.md)

**Blocked by** UI-08

**建议提交** `feat: 区分阅读提示与批注写入风险`

## 范围

聚焦 `features/pdf/PdfReader.tsx`、`PdfReaderToolbar.tsx`、`usePdfReaderFeedback.ts`。区分日常完成提示、导航播报、持续进度和必须处理的错误。保留阅读器导航、批注及原文渲染逻辑。

## 验收

- [ ] 切换页边批注后，在另一宽度仍能辨认选中状态。速问同一次生成只提示一次，重试保存和重开不重播。验证剪贴板失败、迟到回执与切换答案。
- [ ] PDF 载入成功后页数仍可辨认，重复教学文案不长期占用一行。复制与翻页反馈出现或消失不移动正文。验证当前页、选区与滚动位置。
- [ ] 模拟批注尚未恢复、保存失败或全文缺失。能看清受影响对象、保留情况和现有恢复操作。随后翻页、短提示过期或切换侧栏不会清除仍需处理的错误。
- [ ] 展开和收起批注侧栏各测一次。相同状态只在合适区域播报，键盘焦点保持，切换文献不会显示旧文献的错误。
- [ ] 核对选段工具、查词与速问共存时正文无遮挡，读者自选背景保持不变。

## 验证

单测 `pdfReaderFeedback.test.tsx`、`PdfReaderAutosave.test.tsx`。浏览器 `pdfNavigation`、`pdfReadingLayout`、`pdfKeyboardFocus`、`pdfSelectionMenu`、`pdfViewportContinuity`。记录正文位置和持久错误的前后结果。
