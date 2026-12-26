---
name: rust-review
description: 审阅 Liteasy 桌面与移动端 Rust 改动，核对 Tauri 命令、异步任务、错误恢复、文件操作与前端调用契约。仅需验证格式或构建时使用 liteasy-verify-changes。
---

# Liteasy Rust 审查

从用户指定的 diff、模块和可观察行为开始。审查只读，发现问题时提供调用链、位置和最小复验方法。

1. 在 `products/liteasy/apps/desktop/src-tauri/` 或 `products/liteasy/apps/mobile/src-tauri/` 确认对应清单、feature 和目标平台。用 `rg` 查命令注册、Rust 实现、前端调用、序列化类型与受影响测试。核对参数命名、缺省值、返回值与失败提示。
2. 跟随一次真实操作检查状态归属。用户切换账号、工作区、文档或取消后，旧任务会不会写回错误对象？确认事件、临时文件、句柄及锁的释放时机。检查跨 `await` 持锁、阻塞 I/O 和错误分支里的 `unwrap` 是否可达。
3. 涉及文件或外部资源时，核对用户选择的作用范围、覆盖确认、部分失败与恢复。涉及 FFI 或 `unsafe` 时，查输入有效期、所有权和释放约定。对照原实现，区分已存在的行为和新回归。
4. 从仓库根运行 `node development/scripts/agent-check.mjs rust --base "$base"` 核对格式，`base` 为本地可解析的目标基线。按 [修改验证](../liteasy-verify-changes/SKILL.md) 选择受影响的 Rust 测试与 Cargo 检查。格式通过无法证明宿主交互正确。列出平台、feature、实际执行项与缺口。

在对抗式审查中，只向主审返回证据，复用已有编号和报告。
