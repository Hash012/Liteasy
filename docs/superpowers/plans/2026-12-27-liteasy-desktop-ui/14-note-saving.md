# UI-14 · 笔记保存、冲突和恢复指向同一份草稿

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S10 · [执行约定](README.md)

**Blocked by** UI-08

**建议提交** `feat: 统一笔记编辑器的保存反馈`

## 范围

对齐 `features/notes/NotesInlineEditor.tsx`、`features/note-files/ExternalNoteEditor.tsx` 和 `features/paper-projects/PaperNoteEditor.tsx` 的保存反馈。统一呈现，保留各自的自动保存、手动保存、修订校验和文件归属。

## 验收

- [ ] 三种编辑入口均能辨认当前文件、修改未保存、写入中与确认保存。自动保存暂停时给出原因。只在写入被确认后提示已保存。
- [ ] 写入未完成时继续编辑，迟到成功不能把更新后的文本标成已保存。切换草稿、移动面板和临时折叠不串用标题、内容或状态。
- [ ] 模拟外部修改、写入失败和草稿恢复。保留新文本，现有另存、冲突处理和重新载入确认入口仍可达。显式放弃前能辨认将丢失的内容。
- [ ] 以真实保存载荷和重新打开的内容验收。普通成功不打断输入，阻塞错误保留到处理完成。

## 验证

单测 `notesPersistenceAndFiles.test.tsx`、`noteFileService.test.ts`。浏览器 `markdownLiveEditing`、`notesVaultFiles`、`paperProjectContext` 与 `uiRootCauseIntegration`。使用临时合成笔记，避免触碰用户资料库。
