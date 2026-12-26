# UI-01 · 速问完成后首屏能读到答案和保存状态

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S01、S16 · [执行约定](README.md)

**Blocked by** None

**建议提交** `fix: 让速问结果在窄窗内直接可读`

## 范围

只改速问结果区及其测试。从 `features/pdf/QuickAskSurface.tsx`、`shared/ui/productPrimitives.css` 和 `src/tests/browser/quickAsk.browser.spec.ts` 入手。建议回答出现后将问题、预设和偏好收成可重新展开的摘要，保留材料范围、来源入口和收起操作。先在速问内实现，避免改变所有 `ResponsiveOverlay` 的布局。

## 验收

- [ ] 沿用 `fixtures/quickAskFixture.tsx` 的固定回答和合成 PDF。选中文字，输入“中文指令”与“第二行”，按 Enter 再按 Ctrl+Enter。先在旧实现上记录首屏断言失败，修复与断言同一提交。
- [ ] 320 × 800、448 × 800 的浅色和深色下，在未手动滚动的首次完成态，“已保存为私人批注”和“合成解释”标题完整可见，不被页脚遮住。用 `toBeInViewport({ ratio: 1 })` 或等价裁剪检查，另查实际遮挡。测量前禁止滚动到目标。
- [ ] 对无标题回答检查首行。保留 768、1440 和强制颜色用例。长答案在内容区滚动，已主动阅读时新内容不抢走位置。展开配置可取回两行输入，快捷键只发送一次，刷新后原批注仍可读。
- [ ] 检查 `scripts/ui-control-decisions.json` 中速问的 5 条既有来源与偏好披露记录。按实际变更逐项复审，保留原文、来源范围、技术信息和错误详情的访问方式。

## 验证

在桌面目录执行 `npm test -- src/tests/PdfQuickAsk.test.tsx src/tests/quickAskTask.test.tsx` 以及 `npx --no-install playwright test src/tests/browser/quickAsk.browser.spec.ts --workers=1 --update-snapshots=none`。交付 320px 前后截图和可见比例。按执行约定补控件复审及桌面检查。
