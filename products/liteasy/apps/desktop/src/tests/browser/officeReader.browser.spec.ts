import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

const examples = [
  { formats: "ppt + docx", slides: "development/test-data/office-reader/demo.ppt", word: "development/test-data/office-reader/short.docx" },
  { formats: "pptx + doc", slides: "development/test-data/office-reader/demo.pptx", word: "development/test-data/office-reader/short.doc" },
];

for (const example of examples) test(`read slides and a Word document through the library · ${example.formats}`, async ({ page }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => localStorage.setItem("liteasy.account.suppress-login-reminder.v1", "true"));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "文献库", exact: true }).click();
  const library = page.getByRole("region", { name: "本地文献库", exact: true });
  await library.getByLabel("选择文献库文件").setInputFiles([
    resolve("../../../..", example.slides), resolve("../../../..", example.word),
  ]);
  await library.getByRole("button", { name: "选择文件 demo", exact: true }).dblclick();
  const reader = page.getByRole("region", { name: "文件阅读器", exact: true });
  const pane = reader.getByLabel("文档阅读区域", { exact: true });
  await expect(pane).toContainText("Field study");
  await reader.getByRole("navigation", { name: "章节目录" }).getByRole("button", { name: /第 2 页/ }).click();
  await expect(pane).toContainText("结果 2");
  await reader.getByRole("button", { name: "返回文献库", exact: true }).click();
  await library.getByRole("button", { name: "选择文件 short", exact: true }).dblclick();
  await expect(pane).toContainText("材料与方法");
});
