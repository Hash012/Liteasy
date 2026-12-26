import { expect, test } from "@playwright/test";
import { chinesePdf } from "./chinesePdf.mjs";

for (const missing of [false, true]) {
  test(missing ? "rejects partial text when CMaps fail" : "renders and indexes Chinese with local CMaps", async ({ page }) => {
    await page.route("**/pdfjs/cmaps/**", route => missing ? route.abort() : route.continue());
    await page.route("**/manual-preview/das24a.pdf", route => route.fulfill({ body: chinesePdf(), contentType: "application/pdf" }));
    await page.goto("/?pdf-highlight-fixture#canvas");
    const result = await page.evaluate(async source => {
      const path = "/src/app/features/import/pdfTextExtractor.ts";
      const { extractPdfPages } = await import(path);
      try {
        return (await extractPdfPages(new TextEncoder().encode(source), { ocrEnabled: false }))[0]?.text;
      } catch (error) {
        return String(error);
      }
    }, chinesePdf());
    if (missing) {
      expect(result).toContain("字体加载失败");
    } else {
      expect(result).toContain("中文");
      await expect(page.locator('.pdf-page-shell[data-page="1"] .pdf-text-layer')).toContainText("中文");
    }
  });
}
