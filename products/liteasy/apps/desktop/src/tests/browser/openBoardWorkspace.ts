import type { Page } from "@playwright/test";

export async function openBoardWorkspace(page: Page) {
  const nav = page.getByRole("navigation", { name: "左边栏导航" });
  const notes = page.getByRole("region", { name: "笔记", exact: true });
  if (!await notes.isVisible()) await nav.getByRole("button", { name: "笔记与白板" }).click();
  await notes.getByRole("treeitem", { name: "白板", exact: true }).click();
  await notes.getByRole("button", { name: "打开白板工作区" }).click();
}
