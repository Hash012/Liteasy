# 从视觉原则到 Liteasy 桌面决策

核对日期 2026-12-19。英文引文摘自对应链接，专业术语保留原名。中文问题、示例和取舍供团队评议时使用。先确认现有视图解决了什么，再提出变化。

## 先选方向

Microsoft [Fluent 2 Design principles](https://fluent2.microsoft.design/design-principles) 的四个原名与本地解读如下。

| 原则 | 设计评议时要回答的问题 |
| --- | --- |
| Natural on every platform | 桌面用户能沿用窗口拖动、键盘导航、右键与菜单习惯吗？ |
| Built for focus | 用户在读正文时，哪项操作值得打断？完成操作后还能回到原行吗？ |
| One for all, all for one | 仅有触屏、键盘、低精度指针或需要放大时，哪些入口会消失？ |
| Unmistakably Microsoft | 沿用 Fluent 的控件语义、轮廓和状态，让 Liteasy 同类任务有相同手感。保留产品识别与已有布局。 |

[Microsoft Inclusive Design](https://inclusive.microsoft.design/) 提出 “Recognize exclusion”、“Learn from diversity”、“Solve for one, extend to many”。用真实限制找缺口。比如让触屏用户无需悬停即可打开菜单，也可帮助手不稳或正在单手操作的人。模拟提供验证方向，有条件时用实际使用者的操作校准。

## 看哪里，为什么

Kelley Gordon 在 [5 Principles of Visual Design in UX](https://www.nngroup.com/articles/principles-visual-design/) 中归纳五项原则。逐项问下面的问题，选择会改变决策的那几项。

| 术语 | 判断与应用 |
| --- | --- |
| 比例 Scale | 相对尺寸暗示重要性。文档标题、阅读正文和页码谁应当最醒目？高频列表用稳定字号与字重分层，避免每行都像页面标题。 |
| 视觉层级 Visual hierarchy | 比较第一眼落点和任务的下一步。若用户先看到装饰图标、徽章和时间，先降低这些内容的视觉权重，保留主对象与异常信号。 |
| 均衡 Balance | 看两侧面板的面积、密度、对比和颜色重量。阅读区可偏大，侧栏不必为了对称等宽。 |
| 对比 Contrast | 用字号、粗细、形状、留白和明暗区分语义。同一角色保持一致。可读性另用对比度测量，不能凭“看着淡雅”判断。 |
| 格式塔 Gestalt | 邻近性让人把近处元素看成一组，相似性让人预期相同行为，共同区域传达归属。先拉近标签与其字段，再拉开组距，仍有歧义时才增加分隔。 |

## 保留视觉关系

以下原句来自 Microsoft Fluent 2。右栏是 Liteasy 取舍，路径从 `products/liteasy/apps/desktop/src/app/` 起。

| 出处与英文原句 | 对现有界面的建议 |
| --- | --- |
| [Layout](https://fluent2.microsoft.design/layout) · “Space is used to denote groups of associated information.” | 用栅格、栏间距与留白组织信息。Fluent 间距以 4px 为基础，含光学校正值。优先查 `shared/ui/productPrimitives.css` 中的 `--space-control` 与 `--space-group`，先统一列表左边线，再看图标光学居中。 |
| [Typography](https://fluent2.microsoft.design/typography) · “Fluent uses baseline alignment to distribute vertical space.” | 字阶（type ramp）同时决定字号、字重、行高。用真实中英文标题、数字与省略号看基线。时间与页码可沿用等宽数字。查看 `features/settings/typography.ts`，避免固定行高切掉放大的汉字。 |
| [Design tokens](https://fluent2.microsoft.design/design-tokens/) · “Alias tokens are Fluent’s second token layer and add semantic meaning to the stored values.” | 区分原始色值与语义角色。沿 `surfaceTokens.css` → `ApplicationThemeProvider.tsx` → `productPrimitives.css` 核实映射。正文、次要文字、选中背景和焦点分别可查 `--text-primary`、`--text-secondary`、`--surface-selected`、`--focus-ring`。 |
| [Color](https://fluent2.microsoft.design/color) · “Use shared colors sparingly to accent and highlight important areas of an interface.” | 中性面板留给阅读，强调色留给关键动作。用文字、标记或形状补充状态色。把选中、悬停、键盘焦点放在同一行检查，三者需要能同时辨认。 |
| [Elevation](https://fluent2.microsoft.design/elevation/) · “Elevation is the perceived distance between an object and the surface behind it using shadows and light.” | 常驻面板看 `--border-subtle`，浮层按已有模式查 `--shadow-floating`。视觉高度和实际层叠顺序分开排查，菜单被裁切时先看滚动容器和 Portal。 |
| [Motion](https://fluent2.microsoft.design/motion/) · “Motion defines relationships and transitions to help people recognize changes and move toward their goals.” | 过渡只表达出现、归属或状态改变。等待反馈及时出现，快速反向操作不排队。沿用 `--transition-surface`，在减少动态效果时保留静态状态线索。 |

## 窄窗如何留住主任务

参考 Windows [Responsive design techniques](https://learn.microsoft.com/en-us/windows/apps/design/layout/responsive-design)、[Command bar](https://learn.microsoft.com/en-us/windows/apps/develop/ui/controls/command-bar) 和 [Title bar](https://learn.microsoft.com/en-us/windows/apps/develop/ui/controls/title-bar)。这些是桌面行为参考，Tauri 实现仍按现有 React 组件和各平台实测判断。

核对命令栏时，把 `controllers/useWorkspaceShellController.ts` 的命令范围和优先级、`layout/WorkspaceCommandBar.tsx` 的可见项与溢出策略、`styles/workspaceShell.css` 的实际宽度规则放在一起看。例如全局搜索与当前面板搜索的作用范围不同。先查切换活动面板后命令如何改变，再决定是否需要文字区分，避免把已有的收纳行为当作新建议。

- **先量真正可用的空间。** 区分应用窗口、停靠面板、内容列和浮层边界。标题栏需给窗口按钮、可拖空白和可点击操作各自留位置。窄面板也会出现在大屏。
- **按损失选策略。** 允许标题弹性伸缩，保留可辨识的差异信息。动作按频率和后果排序，次要操作进有文字的“更多”。若主表单仍被挤压，改为单列重排或分步进入，保留上一层选择和返回位置。
- **往返检验。** 从宽到窄再拉宽，关注焦点所在命令移入菜单、浮层锚点变化、当前输入和阅读位置。浏览器可看几何关系，原生拖动区与系统按钮另在对应宿主验证。

`styles/workspaceShell.css` 中 `--shell-icon-size` 和 `--shell-icon-button` 分别控制图形与按钮尺寸。想降低视觉噪声时先试改变图标的视觉重量，保住命中区。控件的实测尺寸还受层叠、媒体查询和缩放影响。
