# 实际操作与界面证据

只要改动影响界面，主审先列出要验证的用户目标、作用对象、正常结果、最危险的误操作及如何恢复。先查受影响入口附近的 `src/tests/browser/*.browser.spec.ts`、调用方和旧断言，选与本次变化直接相关的场景。桌面根目录为 `products/liteasy/apps/desktop/`。其他产品使用各自的真实入口、测试和隔离环境，不用桌面演示图替代。

## 准备

- 先按 [版本规则](revisions.md) 核对运行源码。下面的工具启动**当前工作区**。仅审暂存区、远端或历史版本时，先确认相关内容一致。只运行可信的仓库和场景代码。
- 使用桌面 `.nvmrc` 指定的 Node 和桌面现有的 `@playwright/test`、Vite、Chromium、中文字体。依赖缺失时按仓库规则准备环境，不另建依赖清单。可用 `PLAYWRIGHT_EXECUTABLE_PATH` 指向已核实的 Chromium。记录缺失环境和受影响结论。
- 由主审按 [报告规则](ledger.md) 先建立事项目录。以下命令从仓库根执行，`reportDir` 指向已有事项目录，`round` 是本轮整数。目录受 Git 忽略，每次运行独占 `evidence/round-N/capture-随机值/`。不要把已有报告或证据目录交给 Playwright Test 的 `--output`，它会清理输出目录。
- [截图工具](../scripts/capture-ui.mjs) 复用桌面依赖，独立启动本机 Vite，使用全新 Chromium 上下文、中文、DPR 1。禁用服务工作线程，阻止外部网页请求和 WebSocket。不要传真实账号、个人文档或凭据。需要后端时另用获准的隔离夹具，写明替身边界。禁止把因拦截产生的现象直接归因于产品。

## 在 Liteasy 实测

涉及控件交互时，在根目录运行 `node development/scripts/agent-check.mjs ui --browser --base "$base" --json`，检查两组用例及 `browser` 项。其报告和截图位于桌面 `test-results/agent-check-*/`，复审所需的脱敏证据由主审另存到事项目录。用例使用各自的窗口尺寸。继续对本次目标做下面的双视口实测。

若目标是工作区搜索，可直接运行 [内置场景](../scripts/workbench-search.mjs)。它在隔离存储放入三条合成笔记，从设置页打开全局搜索，核对输入焦点、标题与正文命中、无匹配时旧结果消失、改词后仅一条命中、Esc 退出和焦点恢复。**审查其他功能时换成对应操作。**

```bash
node .agents/skills/adversarial-audit/scripts/capture-ui.mjs "$reportDir" "$round"
```

其他路径调用 `captureUi`，把复现用的自定义场景保存在事项目录并在报告中链接。示例为设置搜索的无结果恢复，可按任务改写。由场景决定初始化、导航、断言和截图时机。

```bash
REPORT_DIR="$reportDir" ROUND="$round" node --input-type=module <<'JS'
import { captureUi } from "./.agents/skills/adversarial-audit/scripts/capture-ui.mjs";
await captureUi({
  reportDir: process.env.REPORT_DIR, round: Number(process.env.ROUND),
  async scenario({ page, expect, shot }) {
    await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "左边栏导航" });
    await nav.getByRole("button", { name: "设置与帮助", exact: true }).click({ timeout: 30000 });
    const pane = page.getByRole("region", { name: "应用设置" });
    const field = pane.getByRole("textbox", { name: "搜索设置" });
    const section = pane.getByRole("heading", { name: "外观与阅读" });
    await expect(section).toBeVisible();
    await shot("before");
    await field.fill("zz-no-match-98765");
    await expect(pane.getByRole("status")).toContainText("找到 0 个设置分组");
    await expect(section).toBeHidden();
    await shot("empty");
    await field.press("Escape");
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
    await expect(section).toBeVisible();
    await shot("recovered");
  }
});
JS
```

## 取证与复验

1. 用角色和可访问名称限定真实目标。正常完成一次，再从 [非常规操作](scenarios.md) 选择高风险打断，观察等待、离开、重试与重开。优先真实点击、键盘与指针操作。比对实际对象、请求载荷、焦点和持久化。不要用强制点击、固定等待或仅检查节点存在来证明用户能完成操作。
2. `shot("步骤名")` 使用小写英文、数字、短横线。每个视口至少保存操作前、关键结果或异常、恢复后的 PNG，必要时补中间态。用 `shot("result", [locator])` 遮盖可能泄露内容的区域。异常可能导致后续步骤无法执行，保留失败现场并写明未执行项。内置场景失败会尝试保存截图，自定义场景自行在安全状态取证。
3. 默认分别使用 `1440×2560`、`2560×1440` 的 CSS 视口和对应像素尺寸，按宽×高记录。按风险给 `captureUi` 增加 `extraViews: [{ width: 960, height: 800 }]`，自动保留默认两组。视口、应用缩放和设备像素比要分开记录。使用原始可视区域 PNG，不拉伸、不拼接。长页面补充全页或局部图，不能替代视口原图。
4. 打开 `index.json` 和**每张原图**，对照入口、排版、遮挡、截断、对比度、滚动与焦点。必要时用边界框、命中测试和下一次 Tab 验证。单视口场景默认 60 秒，可通过 `timeoutMs` 调整。`completed` 记录整次执行是否完成，`passed` 仅反映当前视口的断言和最少截图数。失败退出、缺图、页面异常、HTTP 或 WebSocket 拦截都要查原因。不要把一次截图当成时序、无障碍、原生输入法或 Windows Tauri 窗口验收。
5. 在 `report.md` 放按步骤排列的原图相对链接，分列竖屏和横屏。注明版本、夹具、运行命令、交互预期与实际、观察和缺口。复验使用新目录，保留旧证据。审查会话只报数量，用户另问截图时直接提供原图链接。
