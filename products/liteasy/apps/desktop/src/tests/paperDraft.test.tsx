import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { act } from "react";
import { expect, test, vi } from "vitest";
import { citationEdit, paperSections, paperTemplate } from "../app/features/notes/paperDraft";
import { NoteDocumentEditor } from "../app/features/notes/PaperWritingBar";

const paper = { id: "one", title: "A [new] study", authors: ["张三", "李四"], year: 2026, doi: "10.1/test" };

test("inserts one numbered source and its marker in one undoable source edit", async () => {
  const change = vi.fn();
  render(<NoteDocumentEditor value={paperTemplate} documentKey="draft" onChange={change} getCitationPapers={() => [paper]} />);
  const view = EditorView.findFromDOM(screen.getByRole("textbox", { name: "Markdown 源码" }))!;
  const anchor = paperSections(paperTemplate)[0].body;
  act(() => view.dispatch({ selection: { anchor } }));
  fireEvent.click(screen.getByRole("button", { name: "插入引文" }));
  fireEvent.click(await screen.findByRole("button", { name: /new.*study/ }));
  await waitFor(() => expect(change).toHaveBeenCalled());
  const text = view.state.doc.toString();
  expect(text).toContain("## 摘要\n\n[1]");
  expect(text).toContain("[1] 张三、李四. A \\[new\\] study. 2026. DOI 10.1/test");
  expect(citationEdit(text, anchor, paper).changes).toEqual([{ from: anchor, insert: "[1]" }]);
  act(() => { undo(view); });
  expect(view.state.doc.toString()).toBe(paperTemplate);
});

test("does not rewrite malformed drafts or cite inside the bibliography", () => {
  expect(() => citationEdit("## 引言\n\n正文", 7, paper)).toThrow("参考文献");
  expect(() => citationEdit(paperTemplate, paperTemplate.length, paper)).toThrow("光标");
  expect(paperSections(paperTemplate + "~~~\n## 示例\n~~~")).toHaveLength(8);
});
