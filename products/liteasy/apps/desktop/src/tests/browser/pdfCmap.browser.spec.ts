import { expect, test } from "@playwright/test";

// GB2312 "中文" without ToUnicode, plus an independently encoded page number.
function chinesePdf() {
  const content = "BT /F1 24 Tf 30 100 Td <D6D0CEC4> Tj /F2 12 Tf (1) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R /F2 7 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /GB-EUC-H /DescendantFonts [6 0 R] >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /CIDFontType0 /FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >> /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 0 >> >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>"
  ];
  let source = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = source.length;
    source += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, "0") + " 00000 n \n";
  });
  return source + `xref\n0 8\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n${source.length}\n%%EOF`;
}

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
