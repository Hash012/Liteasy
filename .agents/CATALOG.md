# 按任务选择技能

## 团队技能

| 任务 | 入口 | 按需查阅 |
| --- | --- | --- |
| 修改代码、运行检查、准备提交或 PR、解决 CI 失败 | [liteasy-verify-changes](skills/liteasy-verify-changes/SKILL.md) | [agent-check 命令](../development/scripts/README.md#agent-改动检查) · [仓库规范](../AGENTS.md) |
| 独立审查非常规操作、测试和工程风险，复核旧问题 | [adversarial-audit](skills/adversarial-audit/SKILL.md) | [用户反例](skills/adversarial-audit/references/scenarios.md) · [Playwright 实操与截图](skills/adversarial-audit/references/playwright.md) · [报告与复审](skills/adversarial-audit/references/ledger.md) · [远端与版本证据](skills/adversarial-audit/references/revisions.md) |
| 点评界面、比较 UI/UX 方案或提出视觉建议 | [visual-design-advice](skills/visual-design-advice/SKILL.md) | [视觉原则与 Fluent 2](skills/visual-design-advice/references/visual-principles.md) · [交互与可用性](skills/visual-design-advice/references/interaction.md) · [可访问性](skills/visual-design-advice/references/accessibility.md) |

问“怎样设计更好”时先给取舍。问“这次改动会让谁无法完成任务”时先找反例。两者都需要时，在本地审查报告中分开记录已证实的问题、待验证的体验风险和可选设计方案。审查完成后会话仅报本轮三级数量。

## 测试与调试

| 入口 | 使用场景 | 来源 |
| --- | --- | --- |
| [test-driven-development](skills/test-driven-development/SKILL.md) | 用会失败的行为用例驱动修复或功能实现 | Superpowers |
| [property-based-testing](skills/property-based-testing/SKILL.md) | 验证序列化、解析、排序等跨输入的不变量 | Trail of Bits |
| [systematic-debugging](skills/systematic-debugging/SKILL.md) | 从可复现故障追查根因 | Superpowers |
| [verification-before-completion](skills/verification-before-completion/SKILL.md) | 将完成声明与实际验证证据对照 | Superpowers |

## 代码审查

| 入口 | 使用场景 | 来源 |
| --- | --- | --- |
| [requesting-code-review](skills/requesting-code-review/SKILL.md) | 准备范围、需求和审查上下文 | Superpowers |
| [receiving-code-review](skills/receiving-code-review/SKILL.md) | 核对审查意见、证据和修复结果 | Superpowers |
| [audit-context-building](skills/audit-context-building/SKILL.md) | 梳理用户路径、调用链与状态归属 | Liteasy |
| [differential-review](skills/differential-review/SKILL.md) | 评估变更影响范围与安全边界 | Trail of Bits |
| [variant-analysis](skills/variant-analysis/SKILL.md) | 追查已知缺陷在其他入口的同根因表现 | Trail of Bits |
| [sharp-edges](skills/sharp-edges/SKILL.md) | 发现易误用的 API 与配置 | Trail of Bits |
| [rust-review](skills/rust-review/SKILL.md) | Rust 命令契约、并发、资源释放与错误恢复 | Liteasy |
| [second-opinion](skills/second-opinion/SKILL.md) | 用户要求且授权外部复核时，按指定范围使用相应 CLI | Trail of Bits |

精选技能的来源、许可与可选依赖见 [第三方说明](THIRD_PARTY_NOTICES.md)。上游示例中的专用命令依赖相应宿主，按实际可用工具执行。
