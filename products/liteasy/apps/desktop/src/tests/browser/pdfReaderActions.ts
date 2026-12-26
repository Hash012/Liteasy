import type { Page } from "@playwright/test";

export async function useAnnotationTool(page: Page, name: string) {
  await page.getByRole("button", { name: /^(PDF 批注工具|更多阅读工具)$/ }).click();
  await page.locator(".pdf-reader-overflow").getByRole("button", { name, exact: true }).click();
  await page.keyboard.press("Escape");
}
