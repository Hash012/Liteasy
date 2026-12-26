import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";

export const larimarTitle = "Larimar: Large Language Models with Episodic Memory Control";
// The request includes the confirmed title followed by venue and abstract terms.
export const larimarQuery = larimarTitle + " proceedings 41st international conference machine learning knowledge llms";

export async function prepareMetadataFixture(page: Page) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const bibliography = await readFile(new URL("../../../../../../../development/test-data/literature/larimar-pmlr.bib", import.meta.url), "utf8");
  await page.route("https://proceedings.mlr.press/v235/das24a.html", (route) => route.fulfill({ contentType: "text/html", body:
    `<html><head><meta name="citation_publisher" content="PMLR"><meta name="citation_title" content="${larimarTitle}"><meta name="citation_abstract_html_url" content="https://proceedings.mlr.press/v235/das24a.html"></head><body><code id="bibtex">${bibliography}</code></body></html>` }));
  await page.route("https://proceedings.mlr.press/**/bibliography.bib", () => { throw new Error("Known paper should not download the whole PMLR volume"); });
}
export async function openMetadataLibrary(page: Page) {
  await page.evaluate(async () => {
    const modulePath = "/src/app/features/paper-identity/literatureMetadataRepository.ts";
    const { literatureMetadataRepository } = await import(/* @vite-ignore */ modulePath);
    const records = new Map();
    literatureMetadataRepository.load = async (id: string) => records.get(id);
    literatureMetadataRepository.save = async (id: string, record: unknown) => { records.set(id, record); };
  });
  await page.getByRole("navigation", { name: "左边栏导航" }).getByRole("button", { name: "文献库", exact: true }).click();
  return page.getByRole("region", { name: "本地文献库", exact: true });
}

export async function exploreSelectedPaper(page: Page, library: Locator) {
  await library.getByRole("checkbox", { name: `选择 ${larimarTitle}`, exact: true }).check();
  const recommendations = page.getByRole("region", { name: "关联推荐", exact: true });
  await recommendations.getByRole("button", { name: "更多推荐操作" }).click();
  await page.getByRole("menuitem", { name: "按此选集探索", exact: true }).click();
  return recommendations;
}
