# UI-17 · 文献导入和同步能分辨部分成功与冲突

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S08、S12 · [执行约定](README.md)

**Blocked by** UI-10、UI-11

**建议提交** `feat: 明确文献导入和同步的处理结果`

## 范围

核对 `features/library/LibraryPane.tsx` 的导入和解析反馈以及 `features/webdav/WebDavSettingsPanel.tsx` 的同步结果。只使用已有逐项结果、冲突版本和延期标记，不新增同步协议或虚构进度。

## 验收

- [ ] 导入、打开原件和准备全文分别显示当前阶段。用合成的成功文件与失败文件验证部分完成，原有成功条目保留。仅在已有独立重试能力时提供单项重试。
- [ ] 配置已改未保存时明确同步不可用的原因。同步后区分成功、冲突和等待应用，冲突处理携带用户选定的版本。失败释放操作锁，不能把未处理项显示为已同步。
- [ ] 任务期间收起再打开或切换资料库，能识别当前对象和结果归属。密码不回显，截图和错误信息不带凭据或真实文件路径。
- [ ] 补一条窄栏浏览器路径验证错误和恢复控件可达。仅在测试夹具模拟宿主响应，保留普通浏览器无原生调用的行为。

## 验证

单测 `paperImportJobs.test.ts`、`WebDavSettingsPanel.test.tsx`、`useWebDavSyncController.test.ts`。浏览器 `readingImportIdentity`、`uiRefinement` 并增加同步场景。核对实际导入项、重试目标和提交的冲突版本。
