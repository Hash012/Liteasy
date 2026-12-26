import { expect, test } from "@playwright/test";

test("keeps a failed thin-reading draft across reload and resumes with the original model and context", async ({ page }) => {
  test.setTimeout(90_000);
  let recover = false;
  const prompts: Array<{ model: string; prompt: string }> = [];
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.route("https://api.openai.com/v1/chat/completions", async (route) => {
    const body = route.request().postDataJSON();
    const prompt = body.messages.map((message: { content: string }) => message.content).join("\n");
    if (prompt.includes("确认你已准备好")) {
      await route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify({ choices: [{ delta: { content: "连接测试响应。" } }] })}\n\ndata: [DONE]\n\n` });
      return;
    }
    prompts.push({ model: body.model, prompt });
    const content = recover
      ? JSON.stringify({ summary: "已保留之前的方法解释，并继续完成实验解读。", paperEvidence: [], omittedSections: [], recommendedFigures: [] })
      : '{"summary":"已经解释了外部记忆的方法，';
    await route.fulfill({ contentType: "text/event-stream", body:
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "先阅读方法章节，再检查实验条件。" } }] })}\n\n` +
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n` + (recover ? "data: [DONE]\n\n" : "") });
  });
  await page.goto("/?pdf-highlight-fixture#importable");
  await page.getByRole("button", { name: "设置与帮助", exact: true }).click();
  await page.getByRole("region", { name: "应用设置" }).getByRole("button", { name: "AI 与助手", exact: true }).click();
  await page.getByLabel("AI 接入方式").click();
  await page.getByRole("option", { name: /^自备 API key/ }).click();
  await page.getByLabel("模型 ID", { exact: true }).fill("original-model");
  await page.getByLabel("API key", { exact: true }).fill("browser-only-key");
  await page.getByRole("button", { name: "保存并测试", exact: true }).click();
  await expect(page.getByLabel("测试响应")).toHaveValue("连接测试响应。");
  await page.getByRole("button", { name: "文献库", exact: true }).click();
  await page.getByRole("tab", { name: "das24a.pdf", exact: true }).click();
  await page.getByRole("button", { name: "AI 薄读", exact: true }).click();
  await page.getByRole("button", { name: "开始生成", exact: true }).click();
  await page.locator(".thin-reading__generation-status").getByRole("button", { name: "详情", exact: true }).click();
  await expect(page.getByRole("button", { name: "继续薄读", exact: true })).toBeVisible({ timeout: 30_000 });
  expect(prompts).toHaveLength(3);
  await expect(page.getByText("先阅读方法章节，再检查实验条件。", { exact: true })).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "AI 对话", exact: true }).click();
  await page.getByRole("button", { name: "任务", exact: true }).click();
  await page.getByRole("button", { name: "查看详情", exact: true }).click();
  await expect(page.getByRole("button", { name: "继续薄读", exact: true })).toBeVisible();
  await page.getByText("正文草稿", { exact: true }).click();
  await expect(page.getByText("已经解释了外部记忆的方法，", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "设置与帮助", exact: true }).click();
  await page.getByRole("region", { name: "应用设置" }).getByRole("button", { name: "AI 与助手", exact: true }).click();
  await page.getByLabel("模型 ID", { exact: true }).fill("new-setting-model");
  await page.getByLabel("API key", { exact: true }).fill("browser-only-key");
  await page.getByRole("button", { name: "保存并测试", exact: true }).click();
  await expect(page.getByLabel("测试响应")).toHaveValue("连接测试响应。");
  await page.getByRole("region", { name: "应用设置" }).getByRole("button", { name: "论文与推荐" }).click();
  await page.getByRole("radio", { name: "严谨", exact: true }).check();
  recover = true;
  await page.getByRole("button", { name: "继续薄读", exact: true }).click();
  await expect(page.getByRole("region", { name: "任务详情" })).toContainText("已完成 · 已保存结果可用", { timeout: 30_000 });
  expect(prompts).toHaveLength(4);
  expect(prompts.at(-1)?.model).toBe("original-model");
  expect(prompts.at(-1)?.prompt).toContain("已经解释了外部记忆的方法");
  await expect(page.locator(".thin-reading").getByText("已保留之前的方法解释，并继续完成实验解读。", { exact: true })).toBeVisible();
});

test("configures MinerU, switches to reading mode, and restores the extracted material offline", async ({ page }) => {
  test.setTimeout(60_000);
  let requests = 0;
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.route("https://mineru.example.test/v1/pdf/mineru-extract", async (route) => {
    requests++;
    expect(route.request().headers().authorization).toBe("Bearer browser-mineru-key");
    expect(route.request().postDataJSON().bytesBase64).toBeTruthy();
    await route.fulfill({ json: { pages: [{ page: 1, text: "MinerU extracted the paper methods and experiments." }], markdown: "# 阅读模式正文\n\nMinerU extracted the paper methods and experiments.", figures: [] } });
  });
  await page.goto("/?pdf-highlight-fixture#importable");
  await expect(page.getByRole("button", { name: "阅读模式", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "文献库", exact: true }).click();
  await page.getByRole("button", { name: "das24a.pdf", exact: true }).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "确认文献身份", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "编辑分类与标签", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "编辑资产分类与标签" })).toBeVisible();
  await page.getByRole("textbox", { name: "资产分类" }).fill("已解析");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "编辑资产分类与标签" })).toHaveCount(0);
  await page.getByRole("button", { name: "设置与帮助", exact: true }).click();
  await page.getByRole("region", { name: "应用设置" }).getByRole("button", { name: "论文与推荐" }).click();
  await page.getByLabel("论文内容解析").click();
  await page.getByRole("option", { name: "MinerU 兼容服务", exact: true }).click();
  await page.getByLabel("MinerU API 地址").fill("https://mineru.example.test");
  await page.getByLabel("mineru API key", { exact: true }).fill("browser-mineru-key");
  await page.getByRole("button", { name: "保存密钥", exact: true }).last().click();
  await expect(page.getByText("密钥已保存。", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "关闭 设置与帮助", exact: true }).click();
  await page.getByRole("tab", { name: "das24a.pdf", exact: true }).click();
  await page.getByRole("button", { name: "MinerU 解析", exact: true }).click();
  await expect(page.getByRole("button", { name: "阅读模式", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "阅读模式", exact: true }).click();
  await expect(page.getByLabel("论文阅读模式").getByRole("heading", { name: "阅读模式正文" })).toBeVisible();
  await page.getByRole("button", { name: "PDF 模式", exact: true }).click();
  await expect(page.getByRole("toolbar", { name: "PDF 导航工具栏" })).toBeVisible();
  await page.reload();
  await page.getByTestId("workbench-layout").waitFor();
  await expect(page.getByRole("button", { name: "阅读模式", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "阅读模式", exact: true }).click();
  await expect(page.getByLabel("论文阅读模式").getByRole("heading", { name: "阅读模式正文" })).toBeVisible();
  expect(requests).toBe(1);
  await expect(page.getByLabel("左边栏导航").getByRole("toolbar", { name: "阅读区布局控制" })).toBeVisible();
  await expect(page.getByLabel("PDF 标题栏")).toHaveCount(0);
  await page.screenshot({ path: "test-results/mineru-reading-mode.png", fullPage: true });
});

test("repairs a reasoning response with an empty summary into readable thin-reading prose", async ({ page }) => {
  test.setTimeout(90_000);
  const requests: Array<{ prompt: string; responseFormat: unknown }> = [];
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.route("https://api.openai.com/v1/chat/completions", async (route) => {
    const body = route.request().postDataJSON();
    const prompt = body.messages.map((message: { content: string }) => message.content).join("\n");
    let content = "连接测试响应。";
    if (!prompt.includes("确认你已准备好")) {
      requests.push({ prompt, responseFormat: body.response_format });
      content = requests.length === 1 ? '{"summary":"","paperEvidence":[],"omittedSections":[],"recommendedFigures":[]}'
        : "论文通过外部记忆保存历史信息。理解实验结果时需要结合原文给出的任务与评价条件。";
    }
    await route.fulfill({ contentType: "text/event-stream", body:
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "已有分析参考：需要解释外部记忆的方法。" } }] })}\n\n` +
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n` });
  });
  await page.goto("/?pdf-highlight-fixture#importable");
  await page.getByRole("button", { name: "设置与帮助", exact: true }).click();
  await page.getByRole("region", { name: "应用设置" }).getByRole("button", { name: "AI 与助手", exact: true }).click();
  await page.getByLabel("AI 接入方式").click();
  await page.getByRole("option", { name: /^自备 API key/ }).click();
  await page.getByLabel("模型 ID", { exact: true }).fill("recovery-model");
  await page.getByLabel("API key", { exact: true }).fill("browser-only-key");
  await page.getByRole("button", { name: "保存并测试", exact: true }).click();
  await expect(page.getByLabel("测试响应")).toHaveValue("连接测试响应。");
  await page.getByRole("button", { name: "文献库", exact: true }).click();
  await page.getByRole("tab", { name: "das24a.pdf", exact: true }).click();
  await page.getByRole("button", { name: "AI 薄读", exact: true }).click();
  await page.getByRole("button", { name: "开始生成", exact: true }).click();
  await expect(page.locator(".thin-reading")).toContainText("论文通过外部记忆保存历史信息。", { timeout: 45_000 });
  expect(requests).toHaveLength(2);
  expect(requests[1].prompt).toContain("已有分析参考：需要解释外部记忆的方法。");
  expect(requests[1].responseFormat).toBeUndefined();
  await expect(page.locator(".thin-reading")).toContainText("论文通过外部记忆保存历史信息。");
  await expect(page.getByRole("button", { name: "继续薄读", exact: true })).toHaveCount(0);
});

test("generates compact Markdown layers and deepens a triple-bracket term with one request per layer", async ({ page }) => {
  test.setTimeout(90_000);
  const prompts: string[] = [];
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.route("https://api.openai.com/v1/chat/completions", async (route) => {
    const body = route.request().postDataJSON();
    const prompt = body.messages.map((message: { content: string }) => message.content).join("\n");
    let content = "连接测试响应。";
    if (!prompt.includes("确认你已准备好")) {
      prompts.push(prompt);
      content = JSON.stringify({
        summary: prompts.length === 1
          ? "## 当前层概览\n\n论文使用 [[[外部记忆]]] 保留历史信息。计算形式为 $y = Wx$。\n\n- 只说明核心机制\n- 实验条件需对照原文"
          : "## 外部记忆的工作方式\n\n当前层只解释读取已有状态的方法，后续可以展开 [[[写入规则]]]。",
        paperEvidence: [], omittedSections: [], recommendedFigures: []
      });
    }
    await route.fulfill({ contentType: "text/event-stream", body:
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n` });
  });
  await page.goto("/?pdf-highlight-fixture#importable");
  await page.getByRole("button", { name: "设置与帮助", exact: true }).click();
  await page.getByRole("region", { name: "应用设置" }).getByRole("button", { name: "AI 与助手", exact: true }).click();
  await page.getByLabel("AI 接入方式").click();
  await page.getByRole("option", { name: /^自备 API key/ }).click();
  await page.getByLabel("模型 ID", { exact: true }).fill("compact-reading-model");
  await page.getByLabel("API key", { exact: true }).fill("browser-only-key");
  await page.getByRole("button", { name: "保存并测试", exact: true }).click();
  await expect(page.getByLabel("测试响应")).toHaveValue("连接测试响应。");
  await page.getByRole("region", { name: "应用设置" }).getByRole("button", { name: "论文与推荐" }).click();
  await page.getByRole("radio", { name: "严谨", exact: true }).check();
  await page.getByRole("button", { name: "文献库", exact: true }).click();
  await page.getByRole("tab", { name: "das24a.pdf", exact: true }).click();
  await page.getByRole("button", { name: "AI 薄读", exact: true }).click();
  await page.getByRole("button", { name: "开始生成", exact: true }).click();
  await expect(page.locator(".thin-reading").getByRole("heading", { name: "当前层概览", exact: true })).toBeVisible({ timeout: 45_000 });
  await expect(page.locator(".thin-reading .katex")).toBeVisible();
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain("350–600");
  await page.getByRole("button", { name: "深入阅读“外部记忆”", exact: true }).click();
  await page.getByRole("button", { name: "开始生成", exact: true }).click();
  await expect(page.locator(".thin-reading").getByRole("heading", { name: "外部记忆的工作方式", exact: true })).toBeVisible({ timeout: 30_000 });
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain("200–400");
  expect(prompts[1]).toContain('"excerpt":"外部记忆"');
});
