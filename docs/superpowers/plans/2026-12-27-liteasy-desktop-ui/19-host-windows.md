# UI-19 · 登录、引导与隔离恢复窗口保留身份和返回路径

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S06、S09、S13、S17 · [执行约定](README.md)

**Blocked by** UI-09、UI-12

**建议提交** `test: 覆盖首次进入与隔离恢复窗口`

## 范围

从 `layout/AppDialogs.tsx` 的登录、`features/onboarding/OnboardingTour.tsx` 的首次引导和 `features/local-recovery/ProfileRecoveryPanel.tsx` 的恢复入口验证不同窗口。对照 `src-tauri/tauri.conf.json` 与 `src-tauri/src/main.rs`。先补浏览器和宿主验收路径，缺陷按规则分项修正。

## 验收

- [ ] 用全新隔离配置启动，验证登录等待、失败、跳过及引导退出。引导提示在窗口内，键盘可返回，重放不覆盖未保存笔记。打开帮助再返回原文时位置保留。
- [ ] 在合成恢复资料上核对预览、确认与独立窗口的离线身份。恢复窗口不恢复常规登录、不混用账户、主题资料或草稿。错误配置说明失败并阻止误开其他资料。
- [ ] 在可用原生宿主逐项检查标题栏、拖动、窗口按钮、系统文件对话框取消后的焦点与未保存关闭保护。区分操作系统负责的部分和应用负责的部分，说明平台、版本、复现步骤和证据。
- [ ] 缺少真实平台时交付可执行步骤和已通过的浏览器部分，原生义务标记阻塞。隐藏工具页单列，不把它们计入可见窗口通过数。

## 验证

单测 `ProfileRecoveryPanel.test.tsx`、`recoveryRuntime.test.tsx`。浏览器 `onboarding`、`workbenchWelcome`、`helpNavigation`、`workspaceShell`、`uiRootCause`。以隔离数据完成真实宿主核验，清楚标出模拟范围。
