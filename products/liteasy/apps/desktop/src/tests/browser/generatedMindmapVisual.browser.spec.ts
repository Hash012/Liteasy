import { expect, test, type Page } from "@playwright/test";

type MindMapFixtureNode = {
  evidenceIds?: string[];
  id: string;
  kind: string;
  label: string;
  parentId?: string;
};

async function mountGeneratedMindMapFixture(
  page: Page,
  nodes?: MindMapFixtureNode[],
  colorScheme: "light" | "dark" = "light"
) {
  await page.goto("/");
  await page.evaluate(async ({ fixtureNodes, scheme }) => {
    document.documentElement.dataset.colorScheme = scheme;
    document.documentElement.style.colorScheme = scheme;
    const container = document.createElement("div");
    container.id = "generated-mindmap-fixture";
    document.body.replaceChildren(container);
    const fixtureModule = await import("/src/tests/fixtures/generatedMindmapBrowserFixture.tsx");
    await fixtureModule.mountGeneratedMindMapBrowserFixture(container, fixtureNodes, scheme);
  }, { fixtureNodes: nodes, scheme: colorScheme });
}

async function mountDenseMindMapFixture(page: Page) {
  const nodes: MindMapFixtureNode[] = [
    { evidenceIds: ["dense-evidence"], id: "dense-root", kind: "root", label: "跨模态检索与长期记忆协同机制的系统性分析" },
    { id: "dense-retrieval", kind: "section", label: "检索容量、压缩率与不同数据分布下的准确率变化", parentId: "dense-root" },
    { id: "dense-retrieval-long", kind: "term", label: "在长上下文与低资源语料条件下，分层索引策略如何影响召回率和端到端延迟", parentId: "dense-retrieval" },
    { id: "dense-retrieval-formula", kind: "term", label: "累计动作敏感度 S(l,c)^(b) 与检索预算之间的关系", parentId: "dense-retrieval" },
    { id: "dense-retrieval-definition", kind: "term", label: "定义：量化动作与参考动作偏差的期望值，按每层上下文规模加权", parentId: "dense-retrieval-formula" },
    { id: "dense-retrieval-limit", kind: "term", label: "适用边界：训练语料、检索窗口和测量口径保持一致", parentId: "dense-retrieval" },
    { id: "dense-memory", kind: "section", label: "外部记忆写入、更新时机与跨会话信息保留", parentId: "dense-root" },
    { id: "dense-memory-long", kind: "term", label: "长期记忆在重复查询、主题切换及证据冲突时的更新规则", parentId: "dense-memory" },
    { id: "dense-memory-evidence", kind: "term", label: "写入内容需要保留可追溯的来源、时间与置信度信息", parentId: "dense-memory" },
    { id: "dense-memory-limit", kind: "term", label: "边界：不可将推测性关联作为已核实的用户事实", parentId: "dense-memory" },
    { id: "dense-evaluation", kind: "section", label: "评价指标、对照设置与结果解释", parentId: "dense-root" },
    { id: "dense-evaluation-long", kind: "term", label: "同时报告召回质量、响应时延、存储规模与人工核验成本", parentId: "dense-evaluation" },
    { id: "dense-evaluation-control", kind: "term", label: "固定模型、提示词、数据切分与硬件环境作为对照条件", parentId: "dense-evaluation" },
    { id: "dense-evaluation-caveat", kind: "term", label: "不同任务与数据集之间的数值不直接横向比较", parentId: "dense-evaluation" }
  ];
  await mountGeneratedMindMapFixture(page, nodes);
}

test("sparse generated mind maps use compact columns and keep single-child connectors centered", async ({ page }, testInfo) => {
  await page.setViewportSize({ height: 900, width: 1440 });
  await mountGeneratedMindMapFixture(page);

  const root = page.locator('[data-generated-mindmap-node-id="qvla-root"]');
  const section = page.locator('[data-generated-mindmap-node-id="qvla-section"]');
  const formula = page.locator('[data-generated-mindmap-node-id="qvla-formula"]');
  const definition = page.locator('[data-generated-mindmap-node-id="qvla-definition"]');
  const rootCard = root.locator(":scope > .genui-mindmap-node");
  const sectionCard = section.locator(":scope > .genui-mindmap-node");
  await expect(root).toHaveClass(/is-horizontal/);
  await expect(section).toHaveClass(/has-single-child/);
  await expect(formula).toHaveClass(/is-vertical/);
  await expect(formula.locator(":scope > .genui-mindmap-node .katex").first()).toBeVisible();

  const [rootBox, sectionBox] = await Promise.all([rootCard.boundingBox(), sectionCard.boundingBox()]);
  expect(Math.abs((rootBox!.y + rootBox!.height / 2) - (sectionBox!.y + sectionBox!.height / 2))).toBeLessThan(1);
  const primaryScroll = page.getByTestId("generated-mindmap-primary-scroll");
  await expect(primaryScroll).toHaveCSS("overflow-x", "auto");
  const size = await primaryScroll.evaluate((element) => ({
    client: element.clientWidth,
    height: element.clientHeight,
    scroll: element.scrollWidth,
    scrollHeight: element.scrollHeight
  }));
  expect(size.scroll - size.client).toBeLessThan(24);
  expect(size.height).toBeLessThan(330);
  expect(size.scrollHeight - size.height).toBeLessThan(24);

  await page.getByRole("button", { name: /展开：累计动作敏感度/ }).click();
  const [formulaBox, definitionBox] = await Promise.all([formula.boundingBox(), definition.boundingBox()]);
  expect(definitionBox!.x).toBeGreaterThanOrEqual(formulaBox!.x - 2);
  expect(definitionBox!.y).toBeGreaterThan(formulaBox!.y + 40);
  await page.screenshot({ path: testInfo.outputPath("mindmap-sparse.png"), animations: "disabled" });

  await mountGeneratedMindMapFixture(page, undefined, "dark");
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "dark");
  const darkRoot = page.locator('[data-generated-mindmap-node-id="qvla-root"]');
  const darkRootCard = darkRoot.locator(":scope > .genui-mindmap-node");
  const pane = page.locator(".genui-mindmap-pane");
  const [paneBackground, headingBackground, nodeBackground] = await Promise.all([
    pane.evaluate((element) => getComputedStyle(element).backgroundColor),
    pane.locator(".genui-mindmap-pane-heading").evaluate((element) => getComputedStyle(element).backgroundColor),
    darkRootCard.evaluate((element) => getComputedStyle(element).backgroundColor)
  ]);
  for (const background of [paneBackground, headingBackground, nodeBackground]) {
    const channels = background.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [];
    expect(channels).toHaveLength(3);
    expect(channels.reduce((sum, channel) => sum + channel, 0) / 3).toBeLessThan(150);
  }
  await page.screenshot({ path: testInfo.outputPath("mindmap-sparse-dark.png"), animations: "disabled" });
});

test("dense long labels wrap cleanly in full-width, docked and narrow mind map panes", async ({ page }, testInfo) => {
  for (const viewport of [
    { height: 900, name: "mindmap-dense-regular", width: 1440 },
    { height: 900, name: "mindmap-dense-docked", width: 1440, paneWidth: 650 },
    { height: 844, name: "mindmap-dense-narrow", width: 390 }
  ]) {
    await page.setViewportSize({ height: viewport.height, width: viewport.width });
    await mountDenseMindMapFixture(page);
    if (viewport.paneWidth) {
      await page.locator(".genui-mindmap-workspace").evaluate((element, width) => {
        element.style.width = `${width}px`;
      }, viewport.paneWidth);
    }
    const scroll = page.getByTestId("generated-mindmap-primary-scroll");
    const pane = page.locator(".genui-mindmap-pane").first();
    const [scrollBox, paneBox] = await Promise.all([scroll.boundingBox(), pane.boundingBox()]);
    const measurements = await page.locator(".genui-mindmap-node").evaluateAll((nodes) => nodes.map((node) => {
      const box = node.getBoundingClientRect();
      const label = node.querySelector(".genui-mindmap-label");
      return {
        height: box.height,
        labelHeight: label?.getBoundingClientRect().height ?? 0,
        labelScrollHeight: label?.scrollHeight ?? 0,
        labelWidth: label?.getBoundingClientRect().width ?? 0,
        left: box.left,
        right: box.right,
        top: box.top,
        width: box.width
      };
    }));
    expect(measurements.length).toBeGreaterThanOrEqual(12);
    expect(measurements.some((node) => node.labelHeight > 36)).toBe(true);
    expect(measurements.every((node) => node.labelScrollHeight <= node.labelHeight + 1)).toBe(true);

    if (viewport.paneWidth) {
      expect(measurements[0].width).toBeLessThan(280);
      expect(measurements[1].left).toBeGreaterThanOrEqual(measurements[0].right);
      expect(measurements[1].right).toBeLessThanOrEqual((paneBox!.x + paneBox!.width));
    }
    if (viewport.width <= 930) {
      const dropzone = page.getByRole("region", { name: "拖到此处创建生成思维导图对照分栏" });
      const dropzoneBox = await dropzone.boundingBox();
      expect(dropzoneBox!.y).toBeGreaterThanOrEqual((paneBox!.y + paneBox!.height));
    }
    if (viewport.width === 1440 && !viewport.paneWidth) {
      expect(Math.max(...measurements.map((node) => node.right))).toBeLessThanOrEqual((paneBox!.x + paneBox!.width));
    }

    await scroll.evaluate((element) => {
      element.scrollLeft = Math.min(380, element.scrollWidth - element.clientWidth);
    });
    await page.screenshot({ path: testInfo.outputPath(`${viewport.name}.png`), animations: "disabled" });
  }
});
