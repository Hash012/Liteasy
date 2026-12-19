# 可访问性核对与交互模式

核对日期 2026-12-19。以 W3C [WCAG 2.2](https://www.w3.org/TR/WCAG22/) 的成功准则为准，以下按需节选 A 与 AA 项，链接指向 WAI 的 Understanding 解读。对 Liteasy 的 WebView 界面可用这些条件复验，原生宿主另外评估。局部走查不能证明整个产品符合 WCAG。

## 可测条件

| 准则与级别 | 如何判定 | 在 Liteasy 里怎么查 |
| --- | --- | --- |
| [1.4.1 A](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html) 颜色 | “Use information in addition to color, such as shape or text, to convey meaning.” | 选中、错误、未读和焦点在去色或强制颜色下仍可分辨。除视觉标记外，检查对应的可访问状态。 |
| [1.4.3 AA](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) 文字对比 | 常规文字至少 4.5∶1，大号文字至少 3∶1。大号一般从 18pt 常规或 14pt 粗体起，中文等需考虑等效字号。非活动控件文字、纯装饰、标志等有例外。 | 取最终前景与实际合成背景测量，覆盖浅深色、悬停和选中。留意透明叠层与占位符。不要凭截图猜数或把不足的值四舍五入为通过。 |
| [1.4.11 AA](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) 非文字对比 | 辨认控件、状态及理解图形所必需的视觉信息与相邻颜色至少 3∶1。非活动、未改动的浏览器默认外观或特定呈现不可替代的图形等有例外。 | 先确认哪些边界或图形承载信息。检查必要的图标、焦点指示与选中标记。装饰分隔线无需一律加深。 |
| [1.4.4 AA](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html) 文字缩放和 [1.4.10 AA](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) 重排 | 除字幕、文字图像等，文字可放大至 200% 而不丢内容或功能。通常纵向滚动内容在等效 320 CSS px 宽、横向滚动内容在等效 256 CSS px 高时无需双向滚动。必要二维内容另判。 | 字体、应用缩放、浏览器缩放和面板宽度分开记录。看长名称、底部按钮、活动菜单与错误消息。仅对需要二维布局的画布等部分考虑例外，旁边的表单单独核对。 |
| [1.4.13 AA](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html) 补充内容 | 自定义悬停或聚焦内容通常要可关闭、可移入、保持可见。未遮挡其他内容或提示输入错误时，关闭要求有例外。未由作者修改的浏览器原生呈现另判。 | 尝试从图标移到提示，放大阅读后用键盘退出。必要信息另有稳定入口。 |
| [2.1.1 A](https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html)、[2.4.7 AA](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html)、[2.4.11 AA](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html) 键盘和焦点 | 除依赖运动路径的功能，操作可用键盘完成。焦点指示可见，获得焦点的控件不能被作者创建的内容完全遮住。 | 用 Tab 与 Shift+Tab 经过滚动区、固定页脚和浮层。优先保证整项可见。区分此设计目标与 AA 最低要求。 |
| [2.5.7 AA](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) 拖动 | “For any action that involves dragging, provide a simple pointer alternative.” 有本质上必须拖动及未经作者修改的用户代理行为等例外。 | 停靠、排序可考虑提供点按式移动菜单。方向键能服务键盘用户，仍需分别确认无需拖动的单指针途径。 |
| [2.5.8 AA](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) 命中区 | 通常至少 24×24 CSS px。间距例外以小目标边界框中心作直径 24 CSS px 的圆，不能与其他目标或其他小目标的同类圆相交。另有等效控件、行内排版、用户代理和必要性例外。 | 测实际可点范围和遮挡，区分图形尺寸。`productPrimitives.css` 对部分粗指针控件采用 44px，属本地触摸设计。窄窗不应自动意味着缩小命中区。 |
| [3.3.1 A](https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html)、[3.3.2 A](https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html)、[3.3.3 AA](https://www.w3.org/WAI/WCAG22/Understanding/error-suggestion.html) 表单 | 给输入提供标签或说明。自动发现错误时用文字指出出错项，已知改法时给建议，危及安全或目标时例外。 | 输入后再回看格式、范围和错误。焦点能到出错字段，修改后其余值仍保留。 |
| [4.1.2 A](https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html)、[4.1.3 AA](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) 语义与通知 | 控件名称、角色、值与状态可被程序识别。状态消息能由辅助技术呈现，无需移入焦点。 | 核对图标名称、展开和选中状态。`InlineNotice` 现将错误映射到 `alert`，其他意图用 `status`。避免高频进度反复打断输入。 |

## 按实际控件选键盘模式

下列 WAI-ARIA Authoring Practices Guide（APG）提供模式与示例。先用原生语义或已有 Fluent 行为，按实际角色核对，避免重复添加按键监听。[Keyboard Interface](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/) 提醒 “Focus and selection are quite different.” 焦点标示当前操作位置，选中状态可在焦点离开后保留。

| 模式 | 走查重点 |
| --- | --- |
| [Toolbar](https://www.w3.org/WAI/ARIA/apg/patterns/toolbar/) | 复合工具栏通常以一个 Tab 停靠点进出，内部按方向移动。`ControlToolbar` 默认角色是 `group`，还可为 `search`，需按实际语义判断。 |
| [Menu Button](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/) 与 [Menu](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/) | Enter 或空格打开，焦点进入菜单。Esc 关闭当前层，焦点回触发器或上级菜单项。检查菜单移到 Portal 后操作入口仍可见。 |
| [Dialog (Modal)](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) | “When a dialog opens, focus moves to an element inside the dialog.” 选择合理初始焦点，危险确认优先安全动作。Tab 在模态层内循环，Esc 可退出，提供可见关闭途径。关闭后回触发器，若已移除则到逻辑下一项。非模态浮层另判。 |
| [Tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) | 方向键在标签间移动。内容可无明显延迟展示时才考虑随焦点激活，否则可用 Enter 或空格确认。关闭标签后焦点有落点。 |
| [Disclosure](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/) 与 [Combobox](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/) | 展开按钮的 `aria-expanded` 与内容同步。可编辑组合框要保留文本编辑按键，区分浏览候选、接受值与退出。中文输入法选词、应用快捷键和表单提交分别走查。 |

记录实际环境和观察证据。尺寸靠布局和命中测试，语义靠可访问性树，真实读屏体验需相应软件核验。缺少条件时说明怎样复验。
