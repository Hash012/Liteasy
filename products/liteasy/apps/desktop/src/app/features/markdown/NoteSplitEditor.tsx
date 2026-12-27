import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Textarea } from "@fluentui/react-components";
import { Annotation, EditorState as SourceState, Transaction as SourceTransaction } from "@codemirror/state";
import { EditorView as SourceView, keymap as sourceKeymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, isolateHistory, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
import { baseKeymap, lift, setBlockType, toggleMark, wrapIn } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { EditorState, type Command, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { tableEditing } from "prosemirror-tables";
import "prosemirror-view/style/prosemirror.css";
import { ContentView } from "./ContentView";
import { legacyContent } from "./contentFragment";
import { MarkdownEditingToolbar } from "./MarkdownEditingToolbar";
import { formatMarkdown, type MarkdownCommand } from "./markdownEditing";
import type { MarkdownEditorProps } from "./MarkdownLiveEditor";
import { noteRichSchema as schema, parseNoteMarkdown, richChildren, richMarkdownChange } from "./noteRichMarkdown";
import { DocumentFindBar } from "../search/DocumentFindBar";
import { useResourceReveal, revealOffset } from "../resource-links/resourceReveal";
import { WikiLinkEditor } from "../resource-links/WikiLinkEditor";
import { ResourceEmbed, ResourceLink } from "../resource-links/ResourceReferenceView";
import { ResourceReferencesContext } from "../resource-links/ResourceReferencesContext";
import type { Node as RichNode } from "prosemirror-model";

const paired = Annotation.define<boolean>();
const marks = { bold: "strong", italic: "emphasis", strike: "delete", code: "code" } as const;
type InsertCommand = "link" | "image" | "math" | "math-block" | "diagram";

function insertBlocks(view: EditorView, source: string) {
  view.dispatch(view.state.tr.replaceSelectionWith(parseNoteMarkdown(source).doc.firstChild!).setMeta("toolbar", true));
}

export function NoteSplitEditor({ renderTools, documentKey, value, onChange, readOnly = false, className = "", previewProps, toolbar = "inline" }: MarkdownEditorProps & { renderTools?(editor: () => SourceView | undefined, reveal: (start: number, end: number) => void): React.ReactNode }) {
  const leftHost = useRef<HTMLDivElement>(null);
  const rightHost = useRef<HTMLDivElement>(null);
  const source = useRef<SourceView>();
  const rich = useRef<EditorView>();
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const active = useRef<"source" | "rich">("rich");
  const references = useContext(ResourceReferencesContext);
  const [widgets, setWidgets] = useState<{ dom: HTMLElement; raw: string; inline: boolean; id: number }[]>([]);
  const widgetId = useRef(0);
  const [wiki, setWiki] = useState<string>();
  const wikiTarget = useRef<{ getBoundingClientRect(): DOMRect }>();
  const [findOpen, setFindOpen] = useState(false);
  const [pending, setPending] = useState<InsertCommand>();
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [, updateToolbar] = useState(0);
  const executeRef = useRef<(command: MarkdownCommand) => void>(() => {});
  function reveal(start: number, end: number) {
    const left = source.current;
    if (!left) return;
    const from = Math.min(left.state.doc.length, start);
    left.dispatch({ selection: { anchor: from, head: Math.min(left.state.doc.length, end) },
      effects: SourceView.scrollIntoView(from, { y: "center" }) });
    left.focus();
  }
  useResourceReveal((target) => {
    const offset = revealOffset(latest.current.value, target);
    reveal(offset, offset + (target.quote?.length ?? 0));
  });
  const changeHistory = (back: boolean) => { if (source.current) (back ? undo : redo)(source.current); };

  useLayoutEffect(() => {
    const renderer = (node: RichNode, inline = false) => {
      const dom = document.createElement(inline ? "span" : "div");
      dom.contentEditable = "false";
      const widget = { dom, raw: String(node.attrs.rendered ?? node.attrs.raw), inline, id: ++widgetId.current };
      queueMicrotask(() => setWidgets((current) => [...current, widget]));
      return { dom, destroy: () => queueMicrotask(() => setWidgets((current) => current.filter((item) => item !== widget))) };
    };
    const state = SourceState.create({ doc: latest.current.value, extensions: [
      markdown(), syntaxHighlighting(defaultHighlightStyle), lineNumbers(), history(), SourceView.lineWrapping,
      SourceState.readOnly.of(readOnly), SourceView.editable.of(!readOnly),
      SourceView.contentAttributes.of({ "aria-label": "Markdown 源码" }),
      SourceView.inputHandler.of((view, from, to, text) => {
        if (!references || view.composing || text !== "[" || from !== to || view.state.sliceDoc(from - 1, from) !== "[") return false;
        view.dispatch({ changes: { from: from - 1, to, insert: "" } });
        openWiki();
        return true;
      }),
      SourceView.domEventHandlers({ focus: () => { active.current = "source"; } }),
      sourceKeymap.of([
        ...(["b", "i", "e", "k"] as const).map((key, index) => ({
          key: `Mod-${key}`, run: () => { executeRef.current((["bold", "italic", "code", "link"] as const)[index]); return true; },
        })), ...historyKeymap, ...defaultKeymap,
      ]),
      SourceView.updateListener.of((update) => {
        if (!update.docChanged) return;
        const text = update.state.doc.toString();
        const right = rich.current;
        if (right && !update.transactions.some((tr) => tr.annotation(paired))) {
          const doc = parseNoteMarkdown(text).doc;
          if (!right.state.doc.eq(doc)) {
            const tr = right.state.tr.replaceWith(0, right.state.doc.content.size, doc.content);
            right.updateState(right.state.apply(tr));
          }
        }
        if (!update.transactions.some((tr) => tr.annotation(SourceTransaction.addToHistory) === false)) latest.current.onChange(text);
        updateToolbar((tick) => tick + 1);
      }),
    ] });
    const left = new SourceView({ state, parent: leftHost.current! });
    const right = new EditorView(rightHost.current!, {
      state: EditorState.create({ doc: parseNoteMarkdown(latest.current.value).doc,
        plugins: [keymap({
          "Mod-z": () => { undo(left); return true; },
          "Mod-Shift-z": () => { redo(left); return true; },
          "Mod-y": () => { redo(left); return true; },
          "Mod-b": () => { executeRef.current("bold"); return true; },
          "Mod-i": () => { executeRef.current("italic"); return true; },
          "Mod-e": () => { executeRef.current("code"); return true; },
          "Mod-k": () => { executeRef.current("link"); return true; },
          Enter: splitListItem(schema.nodes.list_item),
        }), keymap(baseKeymap), tableEditing()] }),
      editable: () => !readOnly,
      attributes: { "aria-label": "排版笔记正文", "aria-multiline": "true", role: "textbox" },
      handleDOMEvents: { focus: () => { active.current = "rich"; return false; } },
      nodeViews: {
        special: (node, _, getPos) => {
          const block = renderer(node);
          if (node.attrs.rendered !== "") block.dom.addEventListener("dblclick", () => {
            const left = source.current, right = rich.current, position = getPos();
            if (!left || !right || position === undefined) return;
            const span = parseNoteMarkdown(left.state.doc.toString()).spans[right.state.doc.resolve(position).index(0)];
            if (span) reveal(span.from, span.to);
          });
          return block;
        },
        inline_special: (node) => renderer(node, true),
        list_item: (node, view, getPos) => {
          const dom = document.createElement("li");
          if (node.attrs.checked === null) return { dom, contentDOM: dom };
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.checked = node.attrs.checked;
          checkbox.disabled = readOnly;
          checkbox.setAttribute("aria-label", "任务完成状态");
          checkbox.contentEditable = "false";
          checkbox.onchange = () => {
            const pos = getPos();
            if (pos !== undefined) view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { checked: checkbox.checked }));
          };
          const contentDOM = document.createElement("div");
          dom.className = "note-rich-task";
          dom.append(checkbox, contentDOM);
          return { dom, contentDOM, stopEvent: (event) => event.target === checkbox };
        },
      },
      dispatchTransaction(transaction: Transaction) {
        const before = right.state;
        const next = before.apply(transaction);
        if (transaction.docChanged) {
          const text = left.state.doc.toString();
          const change = richMarkdownChange(text, before.doc, next.doc);
          if (change.from !== change.to || change.insert) {
            left.dispatch({ changes: change, annotations: [paired.of(true),
              ...(transaction.getMeta("toolbar") ? [isolateHistory.of("full")] : [])], userEvent: "input" });
          }
        }
        right.updateState(next);
      },
    });
    source.current = left;
    rich.current = right;
    return () => { source.current = undefined; rich.current = undefined; left.destroy(); right.destroy(); };
  }, [documentKey, readOnly]);

  useEffect(() => {
    setPending(undefined);
    setWiki(undefined);
  }, [documentKey]);

  useEffect(() => {
    const left = source.current;
    if (!left || left.state.doc.toString() === value) return;
    left.dispatch({ changes: { from: 0, to: left.state.doc.length, insert: value }, annotations: SourceTransaction.addToHistory.of(false) });
  }, [value]);

  function prompt(command: InsertCommand) {
    setError("");
    setInput(command === "diagram" ? "flowchart LR\n  A[开始] --> B[结束]" : command === "math" || command === "math-block" ? "E = mc^2" : "");
    setPending(command);
  }

  function execute(command: MarkdownCommand) {
    const left = source.current, right = rich.current;
    if (!left || !right || readOnly || right.composing || left.composing) return;
    if (active.current === "source") {
      const { from, to } = left.state.selection.main;
      const edit = formatMarkdown(left.state.doc.toString(), { start: from, end: to }, command);
      left.dispatch({ changes: { from: 0, to: left.state.doc.length, insert: edit.value },
        selection: { anchor: edit.selection.start, head: edit.selection.end }, annotations: isolateHistory.of("full") });
      left.focus();
      return;
    }
    const apply = (action: Command) => action(right.state, (tr) => right.dispatch(tr.setMeta("toolbar", true)), right);
    if (command in marks) apply(toggleMark(schema.marks[marks[command as keyof typeof marks]]));
    else if (command === "paragraph") apply(setBlockType(schema.nodes.paragraph));
    else if (command.startsWith("heading-")) apply(setBlockType(schema.nodes.heading, { depth: Number(command.slice(-1)) }));
    else if (command === "quote") {
      const start = right.state.selection.$from;
      const withinQuote = Array.from({ length: start.depth }, (_, index) => start.node(index + 1))
        .some((node) => node.type === schema.nodes.blockquote);
      apply(withinQuote ? lift : wrapIn(schema.nodes.blockquote));
    }
    else if (command === "bullet" || command === "numbered" || command === "task") {
      const type = command === "numbered" ? schema.nodes.ordered_list : schema.nodes.bullet_list;
      const wrapped = apply((state, dispatch) => wrapInList(type)(state, (tr) => {
        if (command === "task") tr.doc.nodesBetween(tr.selection.from, tr.selection.to, (node, pos) => {
          if (node.type === schema.nodes.list_item) tr.setNodeMarkup(pos, undefined, { checked: false });
        });
        dispatch?.(tr);
      }));
      if (!wrapped) {
        const tr = right.state.tr;
        const { from, to } = tr.selection;
        const lists: { pos: number; node: RichNode }[] = [];
        tr.doc.nodesBetween(from, to, (node, pos) => {
          if (node.type === schema.nodes.ordered_list || node.type === schema.nodes.bullet_list) {
            lists.push({ pos, node });
            return false;
          }
        });
        for (const { pos, node } of lists.reverse())
          tr.replaceWith(pos, pos + node.nodeSize, type.create(null, richChildren(node).map((item) =>
            item.type.create({ checked: command === "task" ? item.attrs.checked ?? false : null }, item.content))));
        if (tr.docChanged) right.dispatch(tr.setMeta("toolbar", true));
      }
    } else if (command === "indent" || command === "outdent") {
      if (!apply((command === "indent" ? sinkListItem : liftListItem)(schema.nodes.list_item))) {
        const tr = right.state.tr;
        const { from, to } = tr.selection;
        const offsets: number[] = [];
        tr.doc.nodesBetween(from, to, (node, pos) => { if (node.type === schema.nodes.paragraph) offsets.push(pos + 1); });
        for (const offset of offsets.reverse()) {
          if (command === "indent") tr.insertText("\u2003", offset);
          else if (tr.doc.textBetween(offset, offset + 1) === "\u2003") tr.delete(offset, offset + 1);
        }
        if (tr.docChanged) right.dispatch(tr.setMeta("toolbar", true));
      }
    } else if (command === "table") insertBlocks(right, "| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |");
    else if (command === "code-block") apply(setBlockType(schema.nodes.code_block, { lang: "text" }));
    else if (command === "divider") insertBlocks(right, "---");
    else if (command === "link" || command === "image" || command === "math" || command === "math-block" || command === "diagram") {
      prompt(command);
      return;
    }
    right.focus();
  }
  executeRef.current = execute;

  function confirm() {
    const right = rich.current;
    if (!right || !pending || !input.trim()) return;
    const tr = right.state.tr.setMeta("toolbar", true);
    const { from, to } = tr.selection;
    const text = input.trim();
    if (pending === "link" || pending === "image") {
      if (!/^(https?:\/\/|mailto:|#|\.{1,2}\/)/i.test(text)) { setError("请输入有效的链接地址。"); return; }
      if (pending === "image") tr.replaceSelectionWith(schema.nodes.image.create({ url: text, alt: tr.doc.textBetween(from, to) || "图片" }));
      else {
        if (from === to) tr.insertText(text);
        tr.addMark(from, from === to ? from + text.length : to, schema.marks.link.create({ url: text }));
      }
    } else if (pending === "math") {
      tr.replaceSelectionWith(schema.nodes.inline_special.create({ raw: `$${text}$` }));
    } else {
      tr.replaceSelectionWith(schema.nodes.special.create({ raw: pending === "diagram" ? `\`\`\`mermaid\n${text}\n\`\`\`` : `$$\n${text}\n$$` }));
    }
    right.dispatch(tr);
    setPending(undefined);
    requestAnimationFrame(() => right.focus());
  }

  function openWiki() {
    const left = source.current, right = rich.current;
    if (!left || !right) return;
    const anchor = active.current === "source"
      ? left.coordsAtPos(left.state.selection.main.from)
      : right.coordsAtPos(right.state.selection.from);
    wikiTarget.current = { getBoundingClientRect: () => anchor ? new DOMRect(anchor.left, anchor.top, 1, anchor.bottom - anchor.top) : new DOMRect() };
    setWiki("");
  }

  function finishWiki(raw: string) {
    setWiki(undefined);
    if (!raw.trim()) return;
    const left = source.current, right = rich.current;
    if (!left || !right) return;
    const text = `[[${raw}]]`;
    if (active.current === "source") {
      const { from, to } = left.state.selection.main;
      left.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, annotations: isolateHistory.of("full") });
      left.focus();
    } else {
      right.dispatch(right.state.tr.replaceSelectionWith(schema.nodes.inline_special.create({ raw: text })).setMeta("toolbar", true));
      right.focus();
    }
  }

  const view = source.current;
  return <div className={`markdown-live-editor note-split-editor ${className}`} onKeyDownCapture={(event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      event.stopPropagation();
      setFindOpen(true);
    }
  }}>
    {!readOnly && renderTools?.(() => source.current, reveal)}
    {findOpen ? <DocumentFindBar text={value} onClose={() => setFindOpen(false)} onNavigate={({ start, end }) => reveal(start, end)} /> : null}
    {!readOnly && toolbar !== "none" ? <MarkdownEditingToolbar execute={execute}
      presentation={toolbar} undo={() => changeHistory(true)} redo={() => changeHistory(false)}
      canUndo={Boolean(view && undoDepth(view.state))} canRedo={Boolean(view && redoDepth(view.state))}
      insertReference={references ? openWiki : undefined} /> : null}
    <div className="note-split-columns">
      <section aria-label="Markdown 格式编辑区"><header>Markdown 格式编辑区</header><div className="note-split-source" ref={leftHost} /></section>
      <section aria-label="TXT 格式编辑区（实时预览）"><header>TXT 格式编辑区（实时预览）</header><div className="note-split-rich" ref={rightHost} /></section>
    </div>
    {widgets.map(({ dom, raw, inline, id }) => {
      const wiki = inline && /^(!?)\[\[([^\]\n]+)\]\]$/.exec(raw);
      const content = wiki
        ? wiki[1] ? <ResourceEmbed locator={wiki[2]} /> : <ResourceLink locator={wiki[2]}>{wiki[2].split("|").at(-1)}</ResourceLink>
        : <ContentView {...previewProps} inline={inline && !raw.includes("\n\n")} content={legacyContent(raw)} />;
      return createPortal(content, dom, id);
    })}
    {wiki !== undefined && wikiTarget.current ? <WikiLinkEditor raw={wiki} target={wikiTarget.current}
      onChange={setWiki} onFinish={finishWiki} onHistory={(back) => { setWiki(undefined); changeHistory(back); }} /> : null}
    <Dialog open={Boolean(pending)} onOpenChange={(_, data) => { if (!data.open) setPending(undefined); }}>
      <DialogSurface><DialogBody><DialogTitle>{pending === "link" || pending === "image" ? "链接地址" : "内容定义"}</DialogTitle>
        <DialogContent>{pending === "diagram" || pending === "math-block" ? <Textarea aria-label="内容定义" value={input} onChange={(_, data) => setInput(data.value)} />
          : <Input aria-label="内容" value={input} onChange={(_, data) => setInput(data.value)} />}
          {error ? <p role="alert">{error}</p> : null}</DialogContent>
        <DialogActions><Button onClick={() => setPending(undefined)}>取消</Button>
          <Button appearance="primary" disabled={!input.trim()} onClick={confirm}>插入</Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </div>;
}
