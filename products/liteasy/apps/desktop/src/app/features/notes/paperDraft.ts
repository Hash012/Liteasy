import type { Paper } from "../workspace/workspace.types";

const preface = "---\nliteasy: manuscript\n---\n\n";
export const paperTemplate = preface + ["摘要", "引言", "相关工作", "方法", "结果", "讨论", "结论", "参考文献"]
  .map((section) => "## " + section + "\n\n").join("\n");
export const isPaperDraft = (text: string) => text.startsWith(preface);
export function paperSections(text: string) {
  const sections: { label: string; from: number; body: number }[] = [];
  let fence = "";
  for (const line of text.matchAll(/^.*$/gm)) {
    const match = line[0].match(/^ {0,3}(`{3,}|~{3,})/);
    if (match) {
      if (!fence) fence = match[1];
      else if (match[1].startsWith(fence)) fence = "";
    }
    const heading = !fence && line[0].match(/^##\s+(.+)$/);
    if (heading) {
      const from = line.index!;
      sections.push({ label: heading[1].trim(), from, body: Math.min(text.length, from + line[0].length + 2) });
    }
  }
  return sections;
}

function plain(value: string) {
  return value.replace(/\s+/g, " ").trim().replace(/[\\[\]*_<>`]/g, "\\$&");
}

export function citationEdit(text: string, cursor: number, paper: Paper) {
  const sections = paperSections(text);
  const bibliography = sections.at(-1);
  if (!bibliography || bibliography.label !== "参考文献") throw new Error("请在末尾保留二级标题“参考文献”。");
  const section = sections.slice().reverse().find((item) => item.from <= cursor);
  if (!section || cursor < section.body - 1 || cursor >= bibliography.from) throw new Error("请先在 Markdown 源码的正文中放置光标。");
  const authors = typeof paper.authors === "string" ? paper.authors : paper.authors?.join("、");
  const reference = [authors, paper.title, paper.year, paper.doi && "DOI " + paper.doi].filter(Boolean).map(value => plain(String(value))).join(". ");
  const entries = [...text.slice(bibliography.from).matchAll(/^\[(\d+)\] (.+)$/gm)];
  const known = entries.find((entry) => entry[2] === reference);
  const number = known ? Number(known[1]) : entries.reduce((max, entry) => Math.max(max, Number(entry[1])), 0) + 1;
  if (!Number.isSafeInteger(number)) throw new Error("请检查参考文献编号。");
  const marker = "[" + number + "]";
  const changes = [{ from: cursor, insert: marker }];
  if (!known) changes.push({ from: text.length, insert: (text.endsWith("\n\n") ? "" : "\n\n") + marker + " " + reference });
  return { changes, anchor: cursor + marker.length };
}
