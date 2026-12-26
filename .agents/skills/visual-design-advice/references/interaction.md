# 从用户任务判断交互

核对日期 2026-12-19。链接指向原作者或官方组件指南，英文引号内为短摘。其余是针对 Liteasy 的设计建议和假设性例子。问题用来挑选方案，不能单靠某一条原则判定缺陷。

## 用户从哪里进来

- **信息架构与导航**（information architecture / navigation）。信息架构决定对象如何归类和命名，导航提供到达它的路径。若用户在“当前文档”里找全局设置，先核对操作范围和心智模型，再决定是否改入口。[Jen Cardello，NN/g](https://www.nngroup.com/articles/ia-vs-navigation/)
- **渐进披露**（progressive disclosure）。Jakob Nielsen 在 [Progressive Disclosure](https://www.nngroup.com/articles/progressive-disclosure/) 中写道 “Progressive disclosure defers advanced or rarely used features to a secondary screen, making applications easier to learn and less error-prone.” 把低频选项推迟到需要时，保留下一步和发现它的线索。折叠区若有生效的筛选条件，外层要看得出且能清除。
- **费茨定律**（Fitts’s law）。Raluca Budiu 在 [Fitts’s Law and Its Applications in UX](https://www.nngroup.com/articles/fitts-law/) 中概括 “The movement time to a target depends on the size of the target and the distance to the target.” 高频操作靠近任务对象，缩短往返距离，扩大实际命中区域，避免弹出时移动目标。危险动作与高频动作分开。

## 十项可用性启发式原则

按 Jakob Nielsen 的 [10 Usability Heuristics for User Interface Design](https://www.nngroup.com/articles/ten-usability-heuristics/) 排列。每项名称链接到 Nielsen Norman Group 的专项文章。中栏是评议时可直接问的问题，右栏是示例。

| 原名 | 诊断 | Liteasy 可观察的结果 |
| --- | --- | --- |
| 1 · [Visibility of System Status](https://www.nngroup.com/articles/visibility-system-status/) | 系统状态是否可见？ | 保存请求未完成时能看出仍在处理。切走再回来能区分已保存、失败和结果未知。 |
| 2 · [Match Between the System and the Real World](https://www.nngroup.com/articles/match-system-real-world/) | 术语和顺序是否符合用户经验？ | 命令用“导出 PDF”等动作和对象。用户不需要知道底层任务名。 |
| 3 · [User Control and Freedom](https://www.nngroup.com/articles/user-control-and-freedom/) | 走错后能否退出、反悔？ | 关闭预览后回到原选区。明确“关闭窗口”和“停止生成”的影响范围。 |
| 4 · [Consistency and Standards](https://www.nngroup.com/articles/consistency-and-standards/) | 同样的视觉信号是否有一致的后果？ | 工具栏、行菜单和快捷键指向同一对象，动作名称与禁用条件相符。 |
| 5 · [Error Prevention](https://www.nngroup.com/articles/slips/) | 能否在错误发生前减少误触与误判？ | “从列表移除”和“删除本地文件”区分清楚，确认前能看出受影响的对象和数量。 |
| 6 · [Recognition Rather than Recall](https://www.nngroup.com/articles/recognition-and-recall/) | 是否得靠记忆才能继续？ | 同名资源提供最小可辨信息，返回选择器后仍能认出已选项与范围。 |
| 7 · [Flexibility and Efficiency of Use](https://www.nngroup.com/articles/flexibility-efficiency-heuristic/) | 新手能找到入口，熟手能否少走步骤？ | 搜索保留可见入口，在对应位置提示实际可用的快捷键。 |
| 8 · [Aesthetic and Minimalist Design](https://www.nngroup.com/articles/aesthetic-minimalist-design/) | 每个常驻元素是否帮助当前决策？ | 保留标题、当前状态和关键动作。重复副标题与实现信息退出主视图。 |
| 9 · [Help Users Recognize, Diagnose, and Recover from Errors](https://www.nngroup.com/articles/error-message-guidelines/) | 错在哪里，原工作还在吗，下一步做什么？ | 若已确认草稿保留，可写“发送失败，草稿已保留”，并提供重试。结果未知时先核对状态。 |
| 10 · [Help and Documentation](https://www.nngroup.com/articles/help-and-documentation/) | 帮助是否出现在真正需要的地方？ | 进入复杂操作前给必要前提，错误发生后给具体恢复步骤，保持普通路径简洁。 |

## 在 Fluent 2 中选控件

| 决策 | Microsoft 原文 | 应用 |
| --- | --- | --- |
| 主动作 | [Button](https://fluent2.microsoft.design/components/web/react/core/button/usage) · “Only use one primary button in a layout for the most important action.” | 同一任务区优先突出一个主动作。平级工具可都用中性外观。表示持续状态时考虑切换按钮或开关，动作和状态要能区分。 |
| 命令过多 | [Toolbar](https://fluent2.microsoft.design/components/web/react/core/toolbar/usage/) · “Use a text label along with the toolbar item icon in the overflow menu.” | 按任务分组，低优先级操作进入溢出菜单，保留名称与选中状态。检查 `WorkspaceCommandBar` 已有优先级和菜单路径。 |
| 图标难懂 | [Tooltip](https://fluent2.microsoft.design/components/web/react/core/tooltip/usage) · “Tooltips should be used to provide helpful but non-essential, plaintext information.” | 图标按钮可用 `IconAction` 补足名称和提示。触屏无法悬停时仍要有可发现入口。必要条件和错误处理放在操作附近。 |
| 输入限制 | [Field](https://fluent2.microsoft.design/components/web/react/core/field/usage) · “Avoid using placeholder text for essential information that people will need to complete the field.” | 保留标签，输入中仍能找到必填、长度与格式。只显示真实规则，指出具体字段和改法，保留已输入内容。 |
| 需要打断吗 | [Dialog](https://fluent2.microsoft.design/components/web/react/core/dialog/usage) · “Dialogs are often interruptions, so use them for important actions.” | 需用户做关键决定才考虑模态。普通补充内容优先就地展开或用非模态浮层。避免叠放对话框。 |
| 结果如何反馈 | [Toast](https://fluent2.microsoft.design/components/web/react/core/toast/usage) · “Don’t use toasts for necessary actions.” | 短暂确认可轻量提示。影响完成的失败用 `InlineNotice` 或字段反馈持续呈现，附恢复入口。长任务要能返回查看。 |

## 两个容易冲突的目标

**紧凑与可发现性。** 常看、偶尔改的列表，可用 `ContextualActions` 保留操作位，在聚焦、选中或菜单打开时维持可见，粗指针能直接操作。若主要任务是连续改很多行，优先让高频动作稳定可见。对照同一任务的首次发现、操作次数、误触和标题跳动。

**不中断与防错。** 可恢复的小改动可就地完成并给撤销。确实不可逆时，先让用户核对对象和后果，再做明确选择。若后端没有撤销或重试保证，不承诺这些能力。检查关闭、取消、超时和重试各自会留下什么。
