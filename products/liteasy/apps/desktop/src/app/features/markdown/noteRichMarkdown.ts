import { Schema, type Mark, type Node as RichNode } from "prosemirror-model";
import { tableNodes } from "prosemirror-tables";
import { toMarkdown } from "mdast-util-to-markdown";
import { gfmToMarkdown } from "mdast-util-gfm";
import { mathToMarkdown } from "mdast-util-math";
import type { Nodes, RootContent } from "mdast";
import { researchMarkdownParser } from "./researchParser";
import { safeMarkdownUrl } from "./MarkdownContent";

const textBlock = { content: "inline*", group: "block" };
const hiddenBlock = { group: "block", atom: true, attrs: { raw: {}, rendered: { default: null } } };
export const noteRichSchema = new Schema({
  nodes: {
    doc: { content: "block+" },
    text: { group: "inline" },
    paragraph: { ...textBlock, toDOM: () => ["p", 0], parseDOM: [{ tag: "p" }] },
    heading: { ...textBlock, defining: true, attrs: { depth: { default: 1 } },
      toDOM: (node) => [`h${node.attrs.depth}`, 0],
      parseDOM: [1, 2, 3, 4, 5, 6].map((depth) => ({ tag: `h${depth}`, attrs: { depth } })) },
    blockquote: { content: "block+", group: "block", defining: true, toDOM: () => ["blockquote", 0], parseDOM: [{ tag: "blockquote" }] },
    bullet_list: { content: "list_item+", group: "block", toDOM: () => ["ul", 0], parseDOM: [{ tag: "ul" }] },
    ordered_list: { content: "list_item+", group: "block", attrs: { order: { default: 1 } },
      toDOM: (node) => ["ol", { start: node.attrs.order }, 0], parseDOM: [{ tag: "ol" }] },
    list_item: { content: "paragraph block*", defining: true, attrs: { checked: { default: null } },
      toDOM: () => ["li", 0], parseDOM: [{ tag: "li" }] },
    code_block: { content: "text*", group: "block", code: true, defining: true, marks: "",
      attrs: { lang: { default: null }, meta: { default: null } }, toDOM: () => ["pre", ["code", 0]], parseDOM: [{ tag: "pre", preserveWhitespace: "full" }] },
    break: { inline: true, group: "inline", toDOM: () => ["br"], parseDOM: [{ tag: "br" }] },
    divider: { group: "block", atom: true, toDOM: () => ["hr"], parseDOM: [{ tag: "hr" }] },
    image: { group: "inline", inline: true, atom: true, attrs: { url: {}, alt: { default: "" }, title: { default: null } },
      toDOM: (node) => ["img", { src: safeMarkdownUrl(node.attrs.url, "src"), alt: node.attrs.alt, title: node.attrs.title }] },
    special: { ...hiddenBlock, toDOM: () => ["div", { contenteditable: "false" }] },
    inline_special: { atom: true, group: "inline", inline: true, attrs: hiddenBlock.attrs,
      toDOM: () => ["span", { contenteditable: "false" }] },
    ...tableNodes({ tableGroup: "block", cellContent: "paragraph", cellAttributes: {
      alignment: { default: null, setDOMAttr: (value, attrs) => { if (value) attrs.style = `text-align:${value}`; } },
    } }),
  },
  marks: {
    strong: { toDOM: () => ["strong", 0], parseDOM: [{ tag: "strong" }, { tag: "b" }] },
    emphasis: { toDOM: () => ["em", 0], parseDOM: [{ tag: "em" }, { tag: "i" }] },
    delete: { toDOM: () => ["del", 0], parseDOM: [{ tag: "del" }, { tag: "s" }] },
    code: { code: true, toDOM: () => ["code", 0], parseDOM: [{ tag: "code" }] },
    link: { attrs: { url: {}, title: { default: null } }, inclusive: false,
      toDOM: (mark) => ["a", { href: safeMarkdownUrl(mark.attrs.url, "href"), title: mark.attrs.title }, 0] },
  },
});

const schema = noteRichSchema;
export const richChildren = (node: RichNode) => Array.from({ length: node.childCount }, (_, index) => node.child(index));

function fromMarkdown(node: Nodes, text: string, marks: readonly Mark[] = [], inline = false, definitions = new Map<string, string>()): RichNode[] {
  const raw = () => text.slice(node.position?.start.offset, node.position?.end.offset);
  const children = (nextMarks = marks) => "children" in node ? node.children.flatMap((child) => fromMarkdown(child, text, nextMarks, inline || node.type === "paragraph" || node.type === "heading", definitions)) : [];
  switch (node.type) {
  case "text": {
    const result: RichNode[] = [];
    let offset = 0;
    for (const match of node.value.matchAll(/!?\[\[[^\]\n]+\]\]/g)) {
      if (match.index! > offset) result.push(schema.text(node.value.slice(offset, match.index), marks));
      result.push(schema.node("inline_special", { raw: match[0] }, undefined, marks));
      offset = match.index! + match[0].length;
    }
    if (node.value.length > offset) result.push(schema.text(node.value.slice(offset), marks));
    return result;
  }
  case "strong": case "emphasis": case "delete": return children(schema.marks[node.type].create().addToSet(marks));
  case "link": return children(schema.marks.link.create({ url: node.url, title: node.title }).addToSet(marks));
  case "inlineCode": return node.value ? [schema.text(node.value, schema.marks.code.create().addToSet(marks))] : [];
  case "paragraph": case "blockquote": return [schema.node(node.type, null, children())];
  case "heading": return [schema.node("heading", { depth: node.depth }, children())];
  case "list": return [schema.node(node.ordered ? "ordered_list" : "bullet_list", { order: node.start ?? 1 }, children())];
  case "listItem": {
    const content = children();
    if (content[0]?.type !== schema.nodes.paragraph) content.unshift(schema.node("paragraph"));
    return [schema.node("list_item", { checked: node.checked ?? null }, content)];
  }
  case "break": return [schema.node("break")];
  case "thematicBreak": return [schema.node("divider")];
  case "code": return node.lang === "mermaid" ? [schema.node("special", { raw: raw() })]
    : [schema.node("code_block", { lang: node.lang, meta: node.meta }, node.value ? schema.text(node.value) : undefined)];
  case "image": return [schema.node("image", { url: node.url, alt: node.alt, title: node.title }, undefined, marks)];
  case "table": return [schema.node("table", null, node.children.map((row, index) =>
    schema.node("table_row", null, row.children.map((cell, column) => schema.node(index === 0 ? "table_header" : "table_cell",
      { alignment: node.align?.[column] ?? null }, schema.node("paragraph", null, cell.children.flatMap((item) => fromMarkdown(item, text, [], true, definitions))))))))];
  case "linkReference": case "imageReference": case "footnoteReference": {
    const definition = definitions.get(node.identifier);
    return [schema.node("inline_special", { raw: raw(), rendered: definition ? `${raw()}\n\n${definition}` : "" }, undefined, marks)];
  }
  case "inlineMath":
    return [schema.node("inline_special", { raw: raw() }, undefined, marks)];
  case "html": return [schema.node(inline ? "inline_special" : "special", { raw: raw() })];
  case "yaml": case "definition": case "footnoteDefinition": return [schema.node("special", { raw: raw(), rendered: "" })];
  default: return [schema.node("special", { raw: raw() })];
  }
}

export function parseNoteMarkdown(text: string) {
  const tree = researchMarkdownParser().parse(text);
  const spans = tree.children.map((node) => ({ from: node.position!.start.offset!, to: node.position!.end.offset! }));
  const definitions = new Map(tree.children.flatMap((node) => node.type === "definition" || node.type === "footnoteDefinition"
    ? [[node.identifier, text.slice(node.position?.start.offset, node.position?.end.offset)] as const] : []));
  const nodes = tree.children.flatMap((node) => fromMarkdown(node, text, [], false, definitions));
  return { doc: schema.node("doc", null, nodes.length ? nodes : [schema.node("paragraph")]), spans };
}

function serializeInline(nodes: RichNode[]): any[] {
  const root: any[] = [];
  let active: readonly Mark[] = [];
  let stack = [root];
  for (const node of nodes) {
    const marks = node.marks.filter((mark) => mark.type !== schema.marks.code);
    let shared = 0;
    while (shared < active.length && shared < marks.length && active[shared].eq(marks[shared])) shared++;
    stack = stack.slice(0, shared + 1);
    for (const mark of marks.slice(shared)) {
      const children: any[] = [];
      stack.at(-1)!.push({ type: mark.type.name, ...mark.attrs, children });
      stack.push(children);
    }
    active = marks;
    const output = stack.at(-1)!;
    if (node.isText) output.push({ type: schema.marks.code.isInSet(node.marks) ? "inlineCode" : "text", value: node.text });
    else if (node.type === schema.nodes.image) output.push({ type: "image", ...node.attrs });
    else if (node.type === schema.nodes.break) output.push({ type: "break" });
    else output.push({ type: "html", value: node.attrs.raw });
  }
  return root;
}

function toNode(node: RichNode): RootContent {
  const children = richChildren(node);
  switch (node.type.name) {
  case "paragraph": return { type: "paragraph", children: serializeInline(children) };
  case "heading": return { type: "heading", depth: node.attrs.depth, children: serializeInline(children) };
  case "blockquote": return { type: "blockquote", children: children.map(toNode) as never };
  case "bullet_list": case "ordered_list": return { type: "list", ordered: node.type.name === "ordered_list", start: node.attrs.order,
    children: children.map((item) => ({ type: "listItem", checked: item.attrs.checked, children: richChildren(item).map(toNode) as never })) };
  case "code_block": return { type: "code", value: node.textContent, lang: node.attrs.lang, meta: node.attrs.meta };
  case "divider": return { type: "thematicBreak" };
  case "table": return { type: "table", align: richChildren(children[0]).map((cell) => cell.attrs.alignment),
    children: children.map((row) => ({ type: "tableRow", children: richChildren(row).map((cell) => ({
      type: "tableCell", children: serializeInline(richChildren(cell.firstChild!)),
    })) })) };
  default: return { type: "html", value: node.attrs.raw };
  }
}

export function serializeNoteBlocks(nodes: RichNode[]) {
  return toMarkdown({ type: "root", children: nodes.map(toNode) },
    { extensions: [gfmToMarkdown(), mathToMarkdown()], bullet: "-", emphasis: "*", rule: "-", fences: true }).replace(/\n$/, "");
}

/** Preserve all original text outside the top-level blocks replaced by the transaction. */
export function richMarkdownChange(text: string, previous: RichNode, next: RichNode) {
  const { spans } = parseNoteMarkdown(text);
  const before = richChildren(previous), after = richChildren(next);
  let start = 0, end = 0;
  while (start < before.length && start < after.length && before[start].eq(after[start])) start++;
  while (before.length - end > start && after.length - end > start && before[before.length - end - 1].eq(after[after.length - end - 1])) end++;
  const from = start < spans.length ? spans[start].from : spans.at(-1)?.to ?? 0;
  const to = before.length - end > start ? spans[before.length - end - 1]?.to ?? text.length : from;
  const blocks = after.slice(start, after.length - end);
  let insert = serializeNoteBlocks(blocks);
  if (blocks.length && from === to) {
    if (start >= spans.length && from > 0) insert = "\n\n" + insert;
    else if (start < spans.length) insert += "\n\n";
  }
  return { from, to, insert };
}
