# UI-16 · 研究与导出进度始终对应当前任务

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S09、S12 · [执行约定](README.md)

**Blocked by** UI-12

**建议提交** `feat: 让研究与导出状态跟随任务`

## 范围

比较 `features/research-loop/ResearchWorkbench.tsx` 和 `features/document-export/DocumentExportDialog.tsx` 中长任务的进度、取消与结果。共用呈现规则，任务状态仍由各自 controller 或 job 提供。先覆盖一次研究连接和一次导出。

## 验收

- [ ] 研究区首次进入以当前研究目标和下一步为主。配置和原始诊断按需展开，必要的授权、审批条件和证据限制保持可见。取消等待与取消实验不混用。
- [ ] 从预检到渲染、保存，动作随真实阶段变化。未固定来源、存在阻塞错误或尚未确认降级时不能误报成功。保存阶段不提供并不存在的取消能力。
- [ ] 关闭预览与取消任务的效果分别验证。换对象后旧任务回调不改写当前结果。浏览器下载交接、系统打印和原生已保存的文案各自匹配真实回执。
- [ ] 模拟失败后能找到原任务并安全恢复。重复点击不产生第二次请求，结果不确定时先核对，避免重复写入。

## 验证

单测 `researchWorkbench.test.tsx`、`documentExportJob.test.ts`、`useArtifactExportController.test.ts`。浏览器 `uiRefinement`、`exportPreview`、`artifactExport`，补齐错误与取消场景。使用合成数据和离线传输，按影响运行 `npm run ci:export`。
