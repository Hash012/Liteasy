# UI-10 · 列表次要操作按需出现且条目位置稳定

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S05、S07 · [执行约定](README.md)

**Blocked by** UI-08

**建议提交** `feat: 统一文献、笔记和会话行操作`

## 范围

横向比较 `features/library/LibraryFileList.tsx`、`features/notes/NotesFolderTree.tsx` 与 `features/assistant/AssistantHistoryPanel.tsx`。复用 `ContextualActions`，保留文件、树节点和会话各自的选择、打开与拖动语义。

## 验收

- [ ] 默认优先标题和必要的身份线索。使用同名、长标题、已选与只读数据，收起辅助内容后仍能区分对象。指针进入和离开时行高、标题起点和操作落点不跳动。
- [ ] 鼠标悬停、键盘进入、菜单打开时可见次要操作。触摸无需悬停。焦点、选中、拖动各有形状或语义线索。不能仅靠右键发现关键动作。
- [ ] 分别从行菜单、键盘和既有快捷方式操作目标，校验实际对象 ID。保留单击检查、双击或 Enter 打开等原有约定，操作菜单不误开条目。删掉当前行时焦点移到合理相邻项。
- [ ] 按清单查找同类列表、树、卡片及局部 CSS，逐项迁移或拆出带定位的后续提交。

## 验证

单测 `AssistantHistoryPanel.test.tsx`，浏览器 `progressiveDisclosure`、`compactWorkspace`、`notesView`、`assistantConversationManagement`、`zoteroLibrary`。按实际变更复审笔记树控件。
