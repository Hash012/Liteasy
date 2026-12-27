# UX-06 为 Markdown 阅读增加多级大纲和跨章锚点

对应期末集中评审反馈第 6 项。

**Blocked by** None

## 场景与范围

参考编辑器预览的常见操作，点击文内链接或目录定位到标题。长代码与宽表格在各自区域滚动，沿用阅读器字体、主题和搜索。

## 验收

- [ ] 大纲覆盖下级标题与重复标题，代码示例中的标题不进目录。
- [ ] 支持百分号编码中文片段和重复标题序号，跨章跳转后焦点落到目标标题，不改工作台 URL。
- [ ] 宽代码和长表格可独立横滚，正文不横滚。

## 边界与待评审选择

沿用 Markdown 的安全渲染策略。超过 50 万字符或 2000 个标题时使用原章节目录，避免一次性构建大型树。保留现有相对图片权限。

## 回归验证

运行 `npm test -- ReadingDocumentReader MarkdownContent` 和 `npx playwright test markdownOutline.browser readingLibrary.browser`。
