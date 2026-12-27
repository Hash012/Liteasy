# UX-01 消除外部 Markdown 的孤立标题页和成片空行

对应期末集中评审反馈第 1 项。

**Blocked by** None

## 场景与范围

将带连续标题的 Markdown 导入文献库，或从外部笔记目录打开带大量段间空行的文件。首屏应能读到正文。

## 验收

- [ ] 标题后直接出现下级标题时保留同一章，有正文的下一章仍可跳转。
- [ ] 实时预览压缩段间空行，选中间隔后可编辑原文，保存保留全部换行。
- [ ] 代码围栏、公式和纯文本章节边界保持原样。

## 边界与待评审选择

只压缩可解析块之间的空白。代码块、正文内手动换行和源码视图保持原样。

## 回归验证

运行 `npm test -- markdownImportSpacing parseReadingFile MarkdownLiveEditor` 和 `npx playwright test markdownLiveEditing.browser`。
