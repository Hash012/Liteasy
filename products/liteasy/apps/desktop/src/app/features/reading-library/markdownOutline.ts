import type { Nodes } from "mdast";
import { researchMarkdownParser } from "../markdown/researchParser";
import type { ParsedReadingDocument, ReadingTocEntry } from "./readingDocument.types";

type Heading = ReadingTocEntry & { ordinal?: number };

function headingText(node: Nodes): string {
  if ("children" in node) return node.children.map(headingText).join("");
  if ("alt" in node) return node.alt ?? "";
  return "value" in node ? node.value : "";
}

/** Identifiers belong to this document, never to the app's location hash. */
export function markdownOutline(document: ParsedReadingDocument): Heading[] {
  // Preserve chapter-at-a-time rendering for book-sized Markdown files.
  if (document.chapters.reduce((size, c) => size + c.content.length, 0) > 500_000) return document.toc;
  const parser = researchMarkdownParser();
  const used = new Set<string>();
  const counters = new Map<string, number>();
  const outline: Heading[] = [];
  for (const chapter of document.chapters) {
    const root = parser.parse(chapter.content);
    let ordinal = 0;
    function visit(node: Nodes) {
      if (node.type === "heading") {
        const label = headingText(node).trim();
        const base = label.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "").replace(/\s+/g, "-") || "section";
        let suffix = counters.get(base) ?? 0;
        let anchor = suffix ? base + "-" + suffix : base;
        while (used.has(anchor)) anchor = base + "-" + ++suffix;
        counters.set(base, suffix + 1);
        used.add(anchor);
        outline.push({ id: chapter.id + "/" + ordinal, chapterId: chapter.id, ordinal, label: label || chapter.title, anchor, depth: node.depth - 1 });
        ordinal++;
      } else if ("children" in node) node.children.forEach(visit);
    }
    visit(root);
    if (outline.length > 2000) return document.toc;
    if (!ordinal) outline.push({ id: chapter.id, chapterId: chapter.id, label: chapter.title, depth: 0 });
  }
  return outline;
}

export function resolveHeading(outline: Heading[], fragment: string) {
  try {
    const anchor = decodeURIComponent(fragment).toLowerCase();
    return outline.find((item) => item.anchor === anchor);
  } catch {
    return undefined;
  }
}
