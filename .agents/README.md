# Liteasy Agent 技能库

从 [仓库规范](../AGENTS.md) 和 [任务索引](CATALOG.md) 选择入口。`skills/` 内每个目录都是独立技能，入口为 `SKILL.md`。不自动安装插件、启用 hooks 或连接外部服务。

## 使用

- 修改、测试、提交或发布 PR 时，先读 [liteasy-verify-changes](skills/liteasy-verify-changes/SKILL.md)。在仓库根运行 `node development/scripts/agent-check.mjs`，根据改动追加验证。参数和环境见 [脚本说明](../development/scripts/README.md#agent-改动检查)。
- 征求设计意见时用 [visual-design-advice](skills/visual-design-advice/SKILL.md)。例如“窄栏里很难辨认同名条目，只给 UI/UX 建议”。
- 请求 [adversarial-audit](skills/adversarial-audit/SKILL.md) 时，主审默认安排三名子审查者独立检查。涉及 UI 时按 [界面取证](skills/adversarial-audit/references/playwright.md) 操作真实页面并查看横竖屏原图。示例任务为“审查会话切换改动，从中文输入、快速切换和慢响应三个角度找反例”。

审查报告在仓库根目录下的 `tmp/adversarial-audit/YYYY-MM-DD-HHMMSS-事项/report.md`，截图链接指向同目录的 `evidence/`。复审沿用原报告。审查结束后会话只报三级数量，例如 `HIGH 1 / MEDIUM 2 / LOW 0`。运行证据受 Git 忽略，清理 `tmp/` 前请保留仍需复查的记录。

## 维护

[技能清单](skills.lock.json) 记录团队入口、精选技能的上游仓库、固定提交、原始路径和许可。新增、移动或移除技能时同步清单、索引和适用的 [第三方说明](THIRD_PARTY_NOTICES.md)。保留技能引用的 `agents/`、`references/`、`scripts/` 和其他资源。仓库只分发选中的技能及其资料。

从仓库根检查入口、目录、来源和本地链接。

```bash
node --test development/scripts/agent-check/skills.test.mjs
```
