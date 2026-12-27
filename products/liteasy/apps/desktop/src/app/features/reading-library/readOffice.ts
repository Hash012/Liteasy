import { normalizeArchivePath, readReadingArchive, readingFileLimits, resolveReadingPath } from "./readingArchive";
import { invalidOffice } from "./officeCompound";
import { presentationSlides, wordBody } from "./officeLegacyText";
import { textChapters } from "./readingTextChapters";
import type { ParsedReadingDocument, ReadingChapter } from "./readingDocument.types";

type OfficeFormat = "doc" | "docx" | "ppt" | "pptx";
const elements = (root: Document | Element, name: string) => Array.from(root.getElementsByTagNameNS("*", name));

async function openXml(bytes: Uint8Array, word: boolean) {
  const archive = readReadingArchive(bytes);
  async function xml(path: string) {
    const part = await archive.read(path);
    if (!part) invalidOffice();
    const source = new TextDecoder("utf-8", { fatal: true }).decode(part);
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) invalidOffice();
    const doc = new DOMParser().parseFromString(source, "application/xml");
    if (elements(doc, "parsererror").length) invalidOffice();
    return doc;
  }
  // Only literal text runs and paragraph boundaries are read. Never load media,
  // follow hyperlinks, execute fields or inject document markup into the reader.
  function paragraphs(doc: Document) {
    const output: string[] = [];
    for (const node of elements(doc, "*")) {
      if (node.localName === "p" && output.length) output.push("\n");
      if (node.localName === "t") output.push(node.textContent ?? "");
      if (node.localName === "br") output.push("\n");
      if (node.localName === "tab") output.push("\t");
    }
    return output.join("").trim();
  }
  if (word) {
    const doc = await xml("word/document.xml");
    if (doc.documentElement.localName !== "document") invalidOffice();
    return [paragraphs(doc)];
  }
  const main = "ppt/presentation.xml";
  const deck = await xml(main);
  const relations = await xml("ppt/_rels/presentation.xml.rels");
  const paths = new Map<string, string>();
  for (const relation of elements(relations, "Relationship")) {
    if (!relation.getAttribute("Type")?.endsWith("/slide") || relation.getAttribute("TargetMode") === "External") continue;
    const target = relation.getAttribute("Target") ?? "";
    const path = target.startsWith("/") ? normalizeArchivePath(target.slice(1)) : resolveReadingPath(main, target)?.path;
    if (!path?.startsWith("ppt/slides/")) invalidOffice();
    paths.set(relation.getAttribute("Id") ?? "", path);
  }
  const slides = elements(deck, "sldId");
  if (slides.length > readingFileLimits.chapters) invalidOffice();
  const seen = new Set<string>();
  const pages: string[] = [];
  for (const slide of slides) {
    const key = Array.from(slide.attributes).find((attr) => attr.localName === "id" && attr.namespaceURI?.endsWith("/relationships"))?.value;
    const path = paths.get(key ?? "");
    if (!path || seen.has(path)) invalidOffice();
    seen.add(path);
    const doc = await xml(path);
    if (doc.documentElement.localName !== "sld") invalidOffice();
    pages.push(paragraphs(doc));
  }
  return pages;
}

export async function readOffice(name: string, bytes: Uint8Array, format: OfficeFormat): Promise<ParsedReadingDocument> {
  const word = format === "docx" || format === "doc";
  const title = name.replace(/\.[^.]+$/, "") || name;
  try {
    const pages = format === "doc" ? [wordBody(bytes)] : format === "ppt" ? presentationSlides(bytes) : await openXml(bytes, word);
    if (!pages.some((page) => page.trim())) throw new Error("没有可读取的正文，图片或扫描件请先转换为 PDF。");
    if (pages.reduce((total, page) => total + page.length, 0) > readingFileLimits.textBytes) invalidOffice();
    const chapters: ReadingChapter[] = word ? textChapters(pages[0], title, false) : pages.map((text, index) => {
      if (text.length > readingFileLimits.chapterCharacters) invalidOffice();
      const label = "第 " + (index + 1) + " 页";
      return { id: "slide-" + (index + 1), format: "text", title: label + " " + text.split("\n", 1)[0].slice(0, 60),
        content: text || "此页无可提取文字", plainText: text };
    });
    return { title, format, authors: [], chapters, resources: [],
      toc: chapters.map((chapter) => ({ id: chapter.id, chapterId: chapter.id, label: chapter.title.trim(), depth: 0 })),
      warnings: ["当前显示可提取的正文。图形、批注、动画和原始版式请在导出的原文件中查看。"] };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("没有可读取")) throw error;
    invalidOffice();
  }
}
