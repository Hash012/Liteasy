# UX-09 在文献库中阅读 Word 与 PowerPoint 正文

对应期末集中评审反馈第 9 项。

**Blocked by** None

## 场景与范围

导入 DOC、DOCX、PPT、PPTX 后以纯文本阅读，幻灯片按演示顺序排列，沿用文献库检索和原件导出。

## 验收

- [ ] 用 Word 97 二进制、PowerPoint 二进制和两种 OOXML 样本验证中英文、顺序及导出字节。
- [ ] 正文可查找，幻灯片可翻页。内容只读，不加载远程关系、不执行宏。
- [ ] 损坏、加密、超限或纯图片文档提示失败，旧记录中没有真实正文时保持保守的提取能力。

## 边界与待评审选择

输入不超过 20 MB，最多 512 章或页。仅提取正文，复杂图表、图片、批注、动画、源版式和原格式编辑不在范围内。旧二进制格式限常见 Word 97–2003 和 PowerPoint 97–2003 结构。

## 回归验证

运行 `npm test -- officeReader parseReadingFile readingLibraryRepository readingResourceCapabilities` 和 `npx playwright test officeReader.browser`。
