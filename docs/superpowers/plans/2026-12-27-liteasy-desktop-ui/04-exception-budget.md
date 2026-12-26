# UI-04 · 移除已失效的例外并阻止旧违规回流

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S03 · [执行约定](README.md)

**Blocked by** None

**建议提交** `test: 拒绝桌面 UI 例外回流`

## 范围

核对 `scripts/ui-exceptions.json` 和 `scripts/check-ui-boundaries.mjs` 中 `findingKey` 与次数。同步检查根目录 `development/scripts/agent-check/ui.mjs` 的变更范围逻辑。精确例外和 `ui-control-decisions.json` 的逐项复审是两个独立检查。

## 验收

- [ ] 先按当前源码重算，列出每个键的获准次数、命中次数、剩余次数和归属。调查基线的 120 条未命中记录仅供比对。只移除确认无匹配的记录，部分命中时收紧次数。
- [ ] 全量检查拒绝失效、重复、超额及缺少归属的例外。局部检查只对能完整读取的受影响文件判断剩余额度，处理删除与改名，不把范围外文件误判为未使用。
- [ ] 以同一声明出现两次、消除一次、再次引入为例，最后一次失败并定位文件及规则。允许的历史命中保持通过。禁止自动接受新例外或通过改写键、扩大次数使检查转绿。
- [ ] 清理和新断言一起交付。已有特殊内容与平台适配继续逐项记录原因和复查位置。

## 验证

运行桌面 `node --test scripts/check-ui-boundaries.node-test.mjs scripts/check-ui-controls.node-test.mjs`，按执行约定跑根目录 agent-check 测试。比较有效、失效和回流三个样本的本地与全量结果，附删除清单。
