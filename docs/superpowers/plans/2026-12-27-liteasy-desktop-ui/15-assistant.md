# UI-15 · 助手优先展示本次资料、回答和恢复操作

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S07、S11、S16 · [执行约定](README.md)

**Blocked by** UI-10

**建议提交** `feat: 简化助手首页与任务反馈`

## 范围

处理 `features/assistant/AssistantHomePanel.tsx`、`AssistantComposer.tsx`、`AssistantMessageList.tsx` 和 `AssistantPane.tsx`。复用当前会话、任务与草稿归属，保留现有来源、排队、审查与确认操作。

## 验收

- [ ] 运行中状态不持续闪烁。展开箭头可中途反转。逐段生成时观察首次提示、上滚回读和返回底部，确保已读文字不重播动画。
- [ ] 对比无资料、已选资料、有最近会话三种首页。合并重复的“新对话”提示，优先输入和已选范围。空状态有可执行入口，资料同名时仍可辨认。
- [ ] 窄右栏和低矮底栏都能看到当前消息及发送、停止等适用操作。查看早先回答时新内容不抢滚动位置，未读提示可以返回最新内容。
- [ ] 会话 A 运行时切到 B 输入草稿，A 成功或失败均不覆盖 B。返回 A 可见结果和恢复入口。失败摘要独立可见，技术详情展开后仍脱敏。
- [ ] 任务列表、运行详情和会话正文各自保留主任务，选中对象及确认范围清楚。重开材料选择器后恢复选择和焦点。

## 验证

单测 `AssistantComposer.test.tsx`、`AssistantMessageList.test.tsx`。浏览器 `assistantViewTruth`、`assistantSessionNavigation`、`contextPicker`、`compactWorkspace`。用可控传输记录请求归属和两份草稿。
