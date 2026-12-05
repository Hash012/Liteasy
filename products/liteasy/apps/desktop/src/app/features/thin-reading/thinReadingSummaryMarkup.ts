import type { Root, Strong, Text } from "mdast";
import type { Node, Parent } from "unist";
import type { VFile } from "vfile";
import { normalizeMarkdownMathDelimiters } from "../markdown/MarkdownContent";
import { researchMarkdownParser } from "../markdown/researchParser";
import { createPaperAnchorFormatter, type PaperAnchorEntity } from "../paper-anchors/paperAnchorEntity";
import type { ThinReadingDocument, ThinReadingSummarySentence } from "./thinReading.types";

export const thinReadingInlineTerm = /\[\[\[([^\[\]\r\n]{1,240})\]\]\]/gu;
const parser = researchMarkdownParser().use(remarkThinReadingBold);

const literalBold = /(?<![\\*])\*\*([^*\r\n\\\[\]<>`]+)\*\*(?!\*)/gu;

function repairBoldText(node: Text, source: string): Array<Text | Strong> {
  const start = node.position?.start;
  const offset = start?.offset;
  const end = node.position?.end.offset;
  if (!start || offset === undefined || end === undefined ||
      !node.value.includes("**") || source.slice(offset, end) !== node.value) return [node];

  let cursor = 0;
  let point = { ...start, offset };
  function advance(to: number) {
    const lines = node.value.slice(cursor, to).split(/\r\n|[\r\n]/u);
    point = {
      line: point.line + lines.length - 1,
      column: lines.length === 1 ? point.column + lines[0].length : lines.at(-1)!.length + 1,
      offset: point.offset + to - cursor
    };
    cursor = to;
  }
  function textTo(to: number): Text {
    const value = node.value.slice(cursor, to);
    const from = point;
    advance(to);
    return { type: "text", value, position: { start: from, end: point } };
  }

  const repaired: Array<Text | Strong> = [];
  for (const match of node.value.matchAll(literalBold)) {
    const payload = match[1];
    const label = payload.trim();
    const close = match.index + match[0].length - 2;
    // CommonMark leaves these markers literal when padded, or when punctuation
    // immediately before the closing marker is followed by a word character.
    const adjacentProse = /\p{P}$/u.test(label) && /^[\p{L}\p{N}]/u.test(node.value.slice(close + 2));
    if (!label || (payload === label && !adjacentProse)) continue;

    const payloadStart = match.index + 2;
    const labelStart = payloadStart + payload.length - payload.trimStart().length;
    const labelEnd = labelStart + label.length;
    if (cursor < match.index) repaired.push(textTo(match.index));
    advance(payloadStart);
    if (cursor < labelStart) repaired.push(textTo(labelStart));
    const text = textTo(labelEnd);
    repaired.push({ type: "strong", children: [text], position: text.position });
    if (cursor < close) repaired.push(textTo(close));
    advance(close + 2);
  }
  if (!repaired.length) return [node];
  if (cursor < node.value.length) repaired.push(textTo(node.value.length));
  return repaired;
}

/** Repair literal emphasis before evidence and legacy anchors are assigned by source offset. */
export function remarkThinReadingBold() {
  return (tree: Root, file: VFile) => {
    const source = file.toString();
    function repair(parent: Parent) {
      parent.children = parent.children.flatMap((node): Node[] => {
        if (node.type === "text") return repairBoldText(node as Text, source);
        if ("children" in node && node.type !== "link" && node.type !== "linkReference") repair(node as Parent);
        return [node];
      });
    }
    repair(tree);
  };
}

export function getThinReadingSummarySentences(node: ThinReadingDocument["nodes"][string]): readonly ThinReadingSummarySentence[] {
  if (node.evidence.summarySentences?.length) return node.evidence.summarySentences;
  return [{
    // Legacy documents lack sentence-level source bindings.
    evidenceIds: [],
    externalKnowledge: [],
    id: `${node.id}-summary-sentence-0`,
    status: "unsupported",
    text: node.summary
  }];
}

export function buildThinReadingMarkdownRanges(summary: string, sentences: readonly ThinReadingSummarySentence[]) {
  const markdown = normalizeMarkdownMathDelimiters(summary);
  let cursor = 0;
  const ranges = [];
  for (const sentence of sentences) {
    const text = normalizeMarkdownMathDelimiters(sentence.text);
    const start = markdown.indexOf(text, cursor);
    if (start < 0) {
      // Older documents can store evidence sentences that differ from the saved summary.
      const texts = sentences.map((entry) => normalizeMarkdownMathDelimiters(entry.text));
      cursor = 0;
      return {
        markdown: texts.join("\n\n"),
        ranges: sentences.map((entry, index) => {
          const start = cursor;
          const end = start + texts[index].length;
          cursor = end + 2;
          return { end, sentence: entry, start };
        })
      };
    }
    ranges.push({ end: start + text.length, sentence, start });
    cursor = start + text.length;
  }
  return { markdown, ranges };
}

export function isThinReadingBodyExcerpt(
  node: ThinReadingDocument["nodes"][string],
  excerpt: string,
  anchors: readonly PaperAnchorEntity[] = []
) {
  const compact = (value: string) => value.replace(/\s+/gu, "");
  const selection = compact(excerpt);
  if (!selection) return false;
  if (compact(node.summary).includes(selection)) return true;

  const { markdown } = buildThinReadingMarkdownRanges(node.summary, getThinReadingSummarySentences(node));
  const format = createPaperAnchorFormatter(anchors);
  function visibleText(node: Node): string {
    if (node.type === "definition" || node.type === "footnoteDefinition" || node.type === "html") return "";
    if ("children" in node) return (node as Parent).children.map(visibleText).join("");
    if (!("value" in node) || typeof node.value !== "string") return "";
    return node.type === "text" ? format(node.value.replace(thinReadingInlineTerm, "$1")) : node.value;
  }
  const file = { value: markdown };
  return compact(visibleText(parser.runSync(parser.parse(file), file))).includes(selection);
}
