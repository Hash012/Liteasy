import { expect, test } from "vitest";
import { textChapters } from "../app/features/reading-library/readingTextChapters";

test("consecutive Markdown headings stay with their body, and later chapters still navigate", () => {
  const lines = ["# 研究", "", "## 概述", "", "第一段", "", "## 实验", "", "~~~", "# 示例", "", "", "~~~"];
  const chapters = textChapters(lines.join("\n"), "外部文件", true);
  expect(chapters.map((c) => c.title)).toEqual(["研究", "实验"]);
  expect(chapters[0].content).toBe(lines.slice(0, 5).join("\n"));
  expect(chapters[1].content).toBe(lines.slice(6).join("\n"));
});

test("plain text continues to use explicit chapter boundaries", () => {
  expect(textChapters("第一章\n第二章\n正文", "书籍", false)).toHaveLength(2);
});

test("a hidden YAML preface cannot strand the reader on a blank first page", () => {
  const source = "---\ntitle: 研究\n---\n\n# 研究\n\n## 发现\n\n结果";
  const chapters = textChapters(source, "file", true);
  expect(chapters).toHaveLength(1);
  expect(chapters[0]).toMatchObject({ title: "研究", content: source });
});
