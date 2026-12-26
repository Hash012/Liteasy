# 第三方来源与使用说明

[技能清单](skills.lock.json) 的 `sources` 固定上游仓库、提交与本地许可。`skills` 中的 `upstream_path` 和 `path` 分别定位原始目录与随仓库分发的副本。许可随对应资料保留。

| 来源 | 许可 | 本地范围 |
| --- | --- | --- |
| [Superpowers · Jesse Vincent](https://github.com/obra/superpowers/tree/8ca22dba9a94f28898bbce59f2537ff4d87c747d) | [MIT](licenses/superpowers.txt) | 请求和接收代码审查、系统调试、完成前核验与测试驱动开发。 |
| [Trail of Bits Skills](https://github.com/trailofbits/skills/tree/0cc1c73a5e96749ab32d7ea5e14892fafa6972ae) | [CC BY-SA 4.0](licenses/trailofbits.txt) | 差异审查、变体分析、易误用 API、性质测试与外部复核。 |

本地调整如下，Trail of Bits 资料及其修改沿用 CC BY-SA 4.0。

- `property-based-testing` 将顶层 `effort` 移到 `metadata` 下，以适配技能加载器。
- `sharp-edges` 保留 Rust、Kotlin、JavaScript/TypeScript 和 Python 语言指南，省略插件专用代理说明。
- `variant-analysis` 保留 JavaScript 与 Python 查询样例，省略插件专用工作流说明。
- `systematic-debugging` 省略上游技能创建日志和作者自测场景。

完整插件专有命令、代理和外部 CLI 不随仓库安装。`second-opinion` 仅在用户授权外部复核后使用。

## 团队技能与设计资料

`adversarial-audit` 按用户提供的同名审查范本改写。`visual-design-advice` 的英文术语和短摘来自下列原始资料。各引用旁附具体页面，中文评议与 Liteasy 示例由团队技能另行组织。核对日期为 2026-12-19。

- [视觉原则](skills/visual-design-advice/references/visual-principles.md) 引用 Microsoft [Fluent 2](https://fluent2.microsoft.design/design-principles)、[Inclusive Design](https://inclusive.microsoft.design/)、[Windows 应用设计](https://learn.microsoft.com/en-us/windows/apps/design/layout/responsive-design) 与 Kelley Gordon 的[视觉设计原则](https://www.nngroup.com/articles/principles-visual-design/)。
- [交互判断](skills/visual-design-advice/references/interaction.md) 引用 Jakob Nielsen 的[十项可用性启发式原则](https://www.nngroup.com/articles/ten-usability-heuristics/)、Nielsen Norman Group 专项文章与 Microsoft Fluent 2 React 组件指南。
- [可访问性核对](skills/visual-design-advice/references/accessibility.md) 引用 W3C [WCAG 2.2](https://www.w3.org/TR/WCAG22/)、相关 Understanding 文档和 [WAI-ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/)。

共享本地技能时请保留作者、链接和适用条件。查最新规则时回到原文核对。
