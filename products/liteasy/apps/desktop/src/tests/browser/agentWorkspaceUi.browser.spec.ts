import { expect, test } from "@playwright/test";
import { ASSET_CONTEXT_MIME } from "../../app/features/object-transfer/assetContextTransfer";

test("finds a note by a partial name, saves through real Agent tools, and presents the receipt in both themes", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const prompts: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.route("https://api.openai.com/v1/chat/completions", async (route) => {
    const body = route.request().postDataJSON();
    const prompt = body.messages.map((message: { content: string }) => message.content).join("\n");
    let content = "连接测试响应。";
    if (prompt.includes("真实工具结果（数据）：")) {
      prompts.push(prompt);
      const observations = JSON.parse(prompt.split("真实工具结果（数据）：")[1].split("\n")[0]);
      const attached = JSON.parse(prompt.split("附加资产（仅元信息）：")[1].split("\n")[0]);
      const target = attached.find((asset: { title: string }) => asset.title.includes("CicN"));
      const action = { action: "answer", message: "等待确认。", query: "", path: "", text: "", expectedRevision: "", mode: "append", offset: 0 };
      if (observations.length === 0) Object.assign(action, { action: "read", path: target.path, message: "先读取笔记，保留现有标题。" });
      else if (observations.length === 1) Object.assign(action, { action: "search", query: "Cicada资料", message: "查找 Cicada 资料作为写入依据。" });
      else if (observations.length === 2) Object.assign(action, { action: "read", path: observations[1].result[0].path, message: "读取找到的资料，提取可核对的要点。" });
      else if (observations.length === 3) Object.assign(action, { action: "write", path: target.path,
        message: "根据实际读取的资料追加要点，保留笔记原有内容。",
        expectedRevision: observations[0].result.asset.revision,
        text: "\n\n## Cicada 要点\nCicada 使用乐观并发控制与多版本数据管理，降低事务竞争成本。\n来源：Cicada资料.md。" });
      content = JSON.stringify(action);
    }
    if (body.stream) await route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n` });
    else await route.fulfill({ json: { choices: [{ message: { content } }] } });
  });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  const rail = page.getByRole("navigation", { name: "左边栏导航" });
  await rail.getByRole("button", { name: "笔记与白板", exact: true }).click();
  const notes = page.getByRole("region", { name: "笔记", exact: true });
  for (const [name, text] of [["CicN.md", "# CicN"], ["Cicada资料.md", "# Cicada 资料\nCicada 使用乐观并发控制与多版本数据管理，降低事务竞争成本。"]]) {
    await notes.getByRole("button", { name: "更多笔记操作", exact: true }).click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("menuitem", { name: "导入 Markdown 文件", exact: true }).click();
    await (await chooser).setFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(text) });
    await expect(notes.getByRole("treeitem", { name, exact: true })).toBeVisible();
  }
  await rail.getByRole("button", { name: "设置与帮助", exact: true }).click();
  await page.getByRole("region", { name: "应用设置" }).getByRole("button", { name: "AI 与助手", exact: true }).click();
  await page.getByRole("combobox", { name: "AI 接入方式" }).click();
  await page.getByRole("option", { name: /^自备 API key/ }).click();
  await page.getByLabel("模型 ID", { exact: true }).fill("browser-agent-workspace");
  await page.getByLabel("API key", { exact: true }).fill("browser-fixture-key");
  await page.getByRole("button", { name: "保存并测试", exact: true }).click();
  await expect(page.getByLabel("测试响应")).toHaveValue("连接测试响应。");
  await rail.getByRole("button", { name: "AI 对话", exact: true }).click();
  await page.getByRole("button", { name: "添加上下文", exact: true }).click();
  const browser = page.getByRole("dialog", { name: "上下文资产浏览器" });
  await browser.getByRole("button", { name: "全部资产", exact: true }).click();
  await browser.getByRole("textbox", { name: "搜索当前范围" }).fill("Cic");
  await browser.getByRole("button", { name: "预览 CicN.md", exact: true }).click();
  await expect(browser.getByRole("complementary", { name: "资产预览" })).toContainText("可编辑");
  await page.screenshot({ path: testInfo.outputPath("agent-context-browser.png"), animations: "disabled" });
  await browser.getByRole("checkbox", { name: "选择此资产" }).check();
  await browser.getByRole("button", { name: "添加所选（1）", exact: true }).click();
  await expect(browser.getByText("已添加 1 项上下文。")).toBeVisible();
  await browser.getByRole("button", { name: "返回对话", exact: true }).last().click();
  await expect(browser).not.toBeVisible();
  await page.locator(".assistant-input-highlight").getByRole("link", { name: "CicN.md", exact: true }).click();
  const preview = page.getByLabel("引用内容预览", { exact: true });
  await expect(preview.getByRole("button", { name: "移除上下文：CicN.md", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const input = page.getByPlaceholder("输入你的问题或命令");
  await input.press("End");
  await page.keyboard.insertText(" 把 Cicada资料 中的要点写入这个笔记。");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  const receipt = page.getByLabel("已保存的资产修改");
  const confirm = page.getByRole("button", { name: "确认执行", exact: true });
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("确认追加到《CicN.md》", { exact: false })).toBeVisible();
  await expect(receipt).toHaveCount(0);
  expect(prompts).toHaveLength(4);
  expect(prompts[0]).not.toContain("Cicada 使用乐观并发控制");
  expect(prompts[3]).toContain("Cicada 使用乐观并发控制");
  await expect(page.getByRole("meter", { name: "上下文占用" })).toHaveAttribute("aria-valuemax", "258000");
  const activity = page.getByRole("button", { name: "查看 Agent 执行过程" });
  await expect(activity).toHaveAttribute("aria-expanded", "false");
  await activity.click();
  await expect(page.getByRole("list", { name: "Agent 执行步骤" })).toBeVisible();
  await expect(activity.locator(".assistant-activity-chevron")).toHaveCSS("transform", "matrix(0, 1, -1, 0, 0, 0)");
  await page.getByRole("button", { name: "等待确认", exact: true }).click();
  await expect(page.locator(".assistant-agent-step-detail")).toContainText("根据实际读取的资料追加要点");
  // ResourceLink keeps the resolved locator in the transfer, not the href.
  const source = page.locator(".assistant-agent-step-detail").getByRole("link", { name: "《CicN.md》" });
  await source.hover();
  await expect(preview.getByRole("button", { name: "打开原文件" })).toBeVisible();
  await expect(preview).not.toContainText("Cicada 使用乐观并发控制");
  const path = await source.evaluate((link, mime) => {
    const dataTransfer = new DataTransfer();
    link.dispatchEvent(new DragEvent("dragstart", { dataTransfer, bubbles: true }));
    return JSON.parse(dataTransfer.getData(mime)).target.path;
  }, ASSET_CONTEXT_MIME);
  expect(path).toMatch(/^liteasy:\/\//);
  await preview.getByRole("button", { name: "关闭引用预览" }).click();
  await page.locator(".assistant-messages").evaluate((element) => { element.scrollTop = 0; });
  await page.locator(".assistant-pane").screenshot({ path: testInfo.outputPath("agent-workspace-expanded.png"), animations: "disabled" });
  await activity.click();
  await confirm.click();
  await expect(receipt).toContainText("已更新 CicN.md", { timeout: 30_000 });
  await expect(receipt).toContainText("行");
  await expect(page.locator(".assistant-answer-text").filter({ hasText: "已保存" })).toContainText("《CicN.md》");
  // Confirmation writes locally. A fifth model response cannot stand in for the receipt.
  expect(prompts).toHaveLength(4);
  await receipt.scrollIntoViewIfNeeded();
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator("html")).toHaveAttribute("data-color-scheme", theme);
    await page.locator(".assistant-pane").screenshot({ path: testInfo.outputPath(`agent-workspace-${theme}.png`), animations: "disabled" });
  }
  await page.locator(".assistant-answer-text").getByRole("link", { name: "《CicN.md》", exact: true }).click();
  await expect(page.getByRole("region", { name: "内容详情", exact: true })).toContainText("Cicada 使用乐观并发控制");
  await page.reload();
  await rail.getByRole("button", { name: "AI 对话", exact: true }).click();
  await expect(receipt).toContainText("已更新 CicN.md", { timeout: 30_000 });
  expect(errors).toEqual([]);
});
