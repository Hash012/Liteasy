import { useState } from "react";
import { Button, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Popover, PopoverSurface, PopoverTrigger } from "@fluentui/react-components";
import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import type { Paper } from "../workspace/workspace.types";
import { citationEdit, isPaperDraft, paperSections } from "./paperDraft";
import type { MarkdownEditorProps } from "../markdown/MarkdownLiveEditor";
import { NoteSplitEditor } from "../markdown/NoteSplitEditor";

export function NoteDocumentEditor({ getCitationPapers, ...props }: MarkdownEditorProps & { getCitationPapers?(): readonly Paper[] }) {
  return <NoteSplitEditor {...props} renderTools={isPaperDraft(props.value) ? (editor, reveal) =>
    <PaperWritingBar value={props.value} editor={editor} papers={getCitationPapers?.() ?? []} reveal={reveal} /> : undefined} />;
}

function PaperWritingBar({ value, editor, papers, reveal }: {
  value: string;
  editor(): EditorView | undefined;
  papers: readonly Paper[];
  reveal(start: number, end: number): void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const sections = paperSections(value);
  const query = filter.trim().toLowerCase();
  const matches = papers.filter((item) => [item.title, item.authors, item.doi].join(" ").toLowerCase().includes(query));
  const cite = (paper: Paper) => {
    const view = editor();
    if (!view) return;
    try {
      const { changes, anchor } = citationEdit(view.state.doc.toString(), view.state.selection.main.head, paper);
      view.dispatch({ changes, selection: { anchor }, annotations: isolateHistory.of("full"), scrollIntoView: true });
      setOpen(false);
      view.focus();
    } catch (cause) { setError((cause as Error).message); }
  };
  return <div className="paper-writing-bar" role="group" aria-label="论文写作">
    <Menu><MenuTrigger disableButtonEnhancement><Button size="small" type="button" appearance="subtle">跳至章节</Button></MenuTrigger>
      <MenuPopover><MenuList>{sections.map((section) => <MenuItem key={section.from} onClick={() => reveal(section.body, section.body)}>{section.label}</MenuItem>)}</MenuList></MenuPopover>
    </Menu>
    <Popover open={open} onOpenChange={(_, data) => { setOpen(data.open); setError(""); setFilter(""); }}>
      <PopoverTrigger disableButtonEnhancement><Button size="small" type="button">插入引文</Button></PopoverTrigger>
      <PopoverSurface aria-label="引用文献库论文" className="paper-writing-sources">
        <Input aria-label="搜索引用论文" placeholder="标题、作者或 DOI" value={filter} onChange={(_, data) => setFilter(data.value)} />
        <p>插入到 Markdown 源码光标处，编号同步写入参考文献。</p>
        {error && <p role="alert">{error}</p>}
        {!matches.length && <p role="status">{papers.length ? "没有匹配的论文" : "请先在文献库中添加论文"}</p>}
        {matches.slice(0, 50).map((paper) => <Button type="button" key={paper.id} appearance="subtle" onClick={() => cite(paper)}>{paper.title}{paper.year ? " · " + paper.year : ""}</Button>)}
        {matches.length > 50 && <p role="status">显示前 50 条，请输入更多关键词。</p>}
      </PopoverSurface>
    </Popover>
  </div>;
}
