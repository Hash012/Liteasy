import { readFile } from "node:fs/promises";
import { expect, test, type Page, type Route } from "@playwright/test";

for (const [type, label] of [["paper_variables", "变量总览"], ["tree", "生成提纲"], ["mindmap", "生成思维导图"], ["layered_graph", "生成关系图"], ["ppt", "生成 PPT"]] as const) {
  test(`${type} uses paper evidence once and persists structured content`, async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const title = type === "paper_variables" ? "变量总览 · das24a.pdf" : "Larimar 的知识更新机制";
    const detail = "外部记忆支持知识更新";
    const calls: string[] = [];
    await page.setViewportSize({ width: 1440, height: 920 });
    await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
    await page.route("https://**/*", route => route.abort());
    await page.route("https://api.openai.com/v1/chat/completions", async route => {
      const body = route.request().postDataJSON();
      const prompt = body.messages.map((row: { content: string }) => row.content).join("\n");
      let answer = "连接测试响应。";
      if (!prompt.includes("确认你已准备好")) {
        calls.push(body.response_format?.json_schema?.name ?? "text");
        expect(body.model).toBe("gpt-6.1-terra");
        if (type === "paper_variables") {
          const evidence = prompt.match(/"id":"(e\d+)"/);
          expect(evidence).toBeTruthy();
          answer = JSON.stringify({ variables: [{ symbol: "M", name: "外部记忆", role: "参数", category: "数学符号",
            definition: detail, calculation: "", unit: "", scope: "Larimar", evidenceIds: [evidence![1]], interpretationSource: "AI 推断" }] });
        } else {
          expect(prompt).toContain("<source-data>");
          const id = prompt.match(/\[(evidence-[^\]]+)\]/)?.[1];
          expect(id).toBeTruthy();
          const evidenceIds = [id];
          answer = JSON.stringify({ version: "liteasy.authored-artifact/v1", title, ...(type === "ppt" ? {
            kind: "slides", slides: [{ id: "overview", title, markdown: detail, notes: "外部记忆", evidenceIds }]
          } : {
            kind: "outline", nodes: [
              { id: "root", parentId: null, label: title, evidenceIds },
              { id: "method", parentId: "root", label: detail, evidenceIds }
            ]
          }) });
        }
      }
      await respond(route, body.stream, answer);
    });
    await configureReader(page);
    if (type === "paper_variables") {
      const confirm = await prepareVariables(page);
      expect(calls).toEqual([]);
      await confirm.click();
      const table = page.getByRole("table", { name: "变量与符号" });
      await expect(table).toContainText(detail, { timeout: 15000 });
      await expect(table.getByRole("button", { name: /第 \d+ 页/ }).first()).toBeVisible();
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every(name => name === "paper_variables")).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`${type}.png`) });
    } else {
      await page.getByRole("toolbar", { name: "工作区命令栏" }).getByRole("button", { name: "AI 工作台" }).click();
      const dialog = page.getByRole("dialog", { name: /论文工作台/ });
      await expect(dialog.getByRole("checkbox", { name: /das24a.pdf/ })).toBeChecked();
      await dialog.getByRole("button", { name: label, exact: true }).click();
      await dialog.getByRole("button", { name: /^开始生成/ }).click();
      const content = page.getByRole("tabpanel", { name: title }).locator(".artifact-card-body");
      await expect(content).toBeInViewport({ timeout: 15000 });
      const rendered = type === "layered_graph" ? content.locator(".react-flow__node").filter({ hasText: detail })
        : content.getByText(detail, { exact: false }).first();
      await expect(rendered).toBeInViewport();
      if (type === "layered_graph") {
        await rendered.click();
        await expect(content.locator(".layered-graph-detail")).toContainText(detail);
        await expect(content.locator(".react-flow__edge")).toBeVisible();
        const panel = content.locator(".layered-graph-detail");
        await panel.getByText("节点原文（1）").click();
        await expect(panel.getByRole("button", { name: /打开原文证据/ })).toBeEnabled();
        await content.getByRole("button", { name: "L0" }).click();
        await expect(panel).toContainText(title);
        await expect(content.locator(".react-flow__node")).toHaveCount(1);
        await content.getByRole("button", { name: "自动" }).click();
        await expect(rendered).toBeInViewport();
      }
      await expect(content.getByRole("button", { name: "打开产物", exact: true })).toHaveCount(0);
      expect(calls).toEqual(["liteasy_authored_artifact"]);
      await page.screenshot({ path: testInfo.outputPath(`${type}.png`) });
    }
    const beforeReload = [...calls];
    await page.reload();
    await page.getByRole("button", { name: "产物库", exact: true }).click();
    await page.getByRole("button", { name: `打开产物：${title}` }).click({ timeout: 8000 });
    const reopened = page.getByRole("tabpanel", { name: title }).locator(".artifact-card-body");
    await expect(reopened.getByText(detail, { exact: false }).first()).toBeInViewport();
    if (type === "paper_variables") await expect(reopened).toContainText(/原文：第 .* 页/);
    await page.setViewportSize({ width: 1100, height: 760 });
    await expect(reopened).toBeInViewport();
    await expect.poll(() => reopened.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`${type}-narrow.png`) });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("liteasy:appearance-change", { detail: "dark" })));
    await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "dark");
    await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`${type}-dark.png`) });
    await expect(reopened).toBeInViewport();
    if (type === "layered_graph") {
      const zoom = reopened.locator(".react-flow__controls-button").first();
      await expect(zoom).toBeInViewport();
      expect(await zoom.evaluate(button => getComputedStyle(button).backgroundColor)).toBe(
        await reopened.locator(".layered-graph").evaluate(graph => getComputedStyle(graph).backgroundColor)
      );
    }
    if (type === "paper_variables") {
      await reopened.getByRole("button", { name: /打开原文.*第 \d+ 页/ }).first().click();
      await expect(page.getByRole("tab", { name: "das24a.pdf", exact: true })).toHaveAttribute("aria-selected", "true");
    }
    if (type === "ppt") {
      const revised = "Larimar 记忆机制 · 修订版";
      await page.getByRole("button", { name: `打开产物：${title}` }).hover();
      await page.getByRole("button", { name: `产物操作：${title}` }).click();
      await page.getByRole("menuitem", { name: "重命名" }).click();
      const rename = page.getByRole("dialog", { name: "重命名产物" });
      await rename.getByRole("textbox", { name: "产物名称" }).fill(revised);
      await rename.getByRole("button", { name: "保存" }).click();
      await expect(rename).toBeHidden();
      await page.reload();
      await page.getByRole("button", { name: "产物库", exact: true }).click();
      await page.getByRole("button", { name: `打开产物：${revised}` }).click();
      await expect(page.getByRole("heading", { name: revised })).toBeVisible();
      await page.getByRole("button", { name: "导出为文档" }).click();
      await page.getByRole("menuitem", { name: "HTML (.html)" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "生成预览" }).click();
      const download = page.waitForEvent("download", { timeout: 10000 });
      await dialog.getByRole("button", { name: "保存本次文档" }).click();
      const file = await download;
      const html = await readFile(await file.path(), "utf8");
      expect(file.suggestedFilename()).toBe(`${revised}.html`);
      expect(html).toContain(detail);
      expect(html).toContain("演讲备注");
      expect(html).toContain("第 1 页");
    }
    expect(calls).toEqual(beforeReload);
  });
}

async function configureReader(page: Page) {
  await page.goto("/?pdf-highlight-fixture#importable");
  await page.getByRole("button", { name: "设置与帮助", exact: true }).click();
  await page.getByRole("button", { name: "AI 与助手", exact: true }).click();
  await page.getByLabel("AI 接入方式").click();
  await page.getByRole("option", { name: /^自备 API key/ }).click();
  await page.getByLabel("模型 ID", { exact: true }).fill("gpt-6.1-terra");
  await page.getByLabel("API key", { exact: true }).fill("browser-test-only-key");
  await page.getByRole("button", { name: "保存并测试", exact: true }).click();
  await expect(page.getByLabel("测试响应")).toHaveValue("连接测试响应。");
  await page.getByRole("tab", { name: "das24a.pdf", exact: true }).click();
}

async function prepareVariables(page: Page) {
  await page.getByRole("button", { name: "展开 PDF 左侧栏" }).click();
  await page.getByRole("button", { name: "变量总览", exact: true }).click();
  const confirm = page.getByRole("button", { name: "确认解析" });
  await expect(confirm).toBeDisabled();
  await page.getByRole("button", { name: "准备论文全文" }).click();
  await expect(confirm).toBeEnabled({ timeout: 15000 });
  return confirm;
}

test("two windows cannot submit concurrent variable requests for the same paper", async ({ context, page }) => {
  test.setTimeout(90_000);
  const other = await context.newPage();
  let requests = 0;
  await context.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await context.route("https://**/*", route => route.abort());
  await context.route("https://api.openai.com/v1/chat/completions", async route => {
    const body = route.request().postDataJSON();
    if (body.response_format?.json_schema?.name === "paper_variables") {
      requests++;
      return;
    }
    await respond(route, body.stream, "连接测试响应。");
  });
  await Promise.all([page, other].map(async tab => {
    await tab.setViewportSize({ width: 1440, height: 920 });
    await configureReader(tab);
  }));
  const [first, second] = await Promise.all([page, other].map(prepareVariables));
  await first.click();
  await expect.poll(() => requests).toBe(1);
  await second.click();
  await expect(other.getByRole("region", { name: "论文变量" })).toContainText("其他窗口正在解析这篇论文的变量");
  expect(requests).toBe(1);
  await page.close();
  await expect.poll(() => other.evaluate(async () => (await navigator.locks.query()).held?.some(lock => lock.name?.startsWith("liteasy-variable-")))).toBe(false);
  expect(requests).toBe(1);
});

async function respond(route: Route, stream: boolean, answer: string) {
  await route.fulfill({ contentType: stream ? "text/event-stream" : "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: stream ? `data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\ndata: [DONE]\n\n`
      : JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: "stop" }] }) });
}

test("invalid citations trigger one correction and only the repaired outline survives reload", async ({ page }) => {
  test.setTimeout(60_000);
  const prompts: string[] = [];
  const title = "已核对引用的提纲";
  await page.setViewportSize({ width: 1440, height: 920 });
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.route("https://**/*", route => route.abort());
  await page.route("https://api.openai.com/v1/chat/completions", async route => {
    const body = route.request().postDataJSON();
    const prompt = body.messages.map((row: { content: string }) => row.content).join("\n");
    if (prompt.includes("确认你已准备好")) return respond(route, body.stream, "连接测试响应。");
    prompts.push(prompt);
    expect(body.response_format?.json_schema?.name).toBe("liteasy_authored_artifact");
    const source = prompt.match(/\[(evidence-[^\]]+)\]/)?.[1];
    expect(source).toBeTruthy();
    const first = prompts.length === 1;
    await respond(route, body.stream, JSON.stringify({ version: "liteasy.authored-artifact/v1", kind: "outline",
      title: first ? "无效草稿" : title, nodes: [{ id: "root", parentId: null,
        label: first ? "无效内容" : "记忆更新机制", evidenceIds: [first ? "absent-source" : source] }] }));
  });
  await configureReader(page);
  await page.getByRole("toolbar", { name: "工作区命令栏" }).getByRole("button", { name: "AI 工作台" }).click();
  const dialog = page.getByRole("dialog", { name: /论文工作台/ });
  await dialog.getByRole("button", { name: "生成提纲", exact: true }).click();
  await dialog.getByRole("button", { name: /^开始生成/ }).click();
  await expect(page.getByRole("tabpanel", { name: title })).toContainText("记忆更新机制", { timeout: 15000 });
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain("上一次输出未通过校验");
  await page.reload();
  await page.getByRole("button", { name: "产物库", exact: true }).click();
  await page.getByRole("button", { name: `打开产物：${title}` }).click();
  await expect(page.getByRole("tabpanel", { name: title })).toContainText("记忆更新机制");
  await expect(page.getByRole("button", { name: "打开产物：无效草稿" })).toHaveCount(0);
  expect(prompts).toHaveLength(2);
});
