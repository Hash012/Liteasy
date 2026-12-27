import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Input } from "@fluentui/react-components";
import { MarkdownLiveEditor } from "../markdown/MarkdownLiveEditor";
import { visualEditorDrafts } from "../visual-blocks/visualEditorDrafts";
import { noteSaveFeedback } from "../markdown/noteSaveFeedback";
import type { NotesItem, NotesViewModel } from "./notes.types";

type NoteContent = { title: string; text: string };

function sameContent(a: NoteContent, b: NoteContent) {
  return a.title === b.title && a.text === b.text;
}

export type OpenNoteActions = { dirty: boolean; busy: boolean; save(): Promise<NotesItem | void>; discard(): void };

export function NotesInlineEditor({ item, model, path, onActions }: {
  item: NotesItem; model: NotesViewModel; path: string; onActions?(actions: OpenNoteActions | undefined): void;
}) {
  const revision = String(item.object?.revision ?? item.file?.version ?? "");
  const [recovery, setRecovery] = useState(() => visualEditorDrafts.get(path));
  const [draft, setDraft] = useState<NoteContent>(item);
  const [saved, setSaved] = useState<NoteContent>(item);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const observedRevision = useRef(revision);
  const draftRevision = useRef(revision);
  const lastCheckpoint = useRef<NoteContent>();
  const current = useRef({ item, draft, saved, recovery });
  current.current = { item, draft, saved, recovery };

  useEffect(() => {
    if (saving.current || revision === observedRevision.current) return;
    observedRevision.current = revision;
    if (sameContent(item, saved)) {
      draftRevision.current = revision;
      return;
    }
    if (sameContent(draft, saved)) {
      draftRevision.current = revision;
      setDraft(item);
      setSaved(item);
    } else {
      setConflict(true);
    }
  }, [item, saved, draft, revision]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const state = current.current;
      if (saving.current || state.recovery) return;
      try {
        if (sameContent(state.draft, state.saved)) {
          if (lastCheckpoint.current) visualEditorDrafts.remove(path);
          lastCheckpoint.current = undefined;
        } else if (!lastCheckpoint.current || !sameContent(lastCheckpoint.current, state.draft)) {
          visualEditorDrafts.save(path, { text: state.draft.text, title: state.draft.title, revision: draftRevision.current });
          lastCheckpoint.current = state.draft;
        }
      } catch (failure) {
        setError(String(failure));
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [path]);

  async function save() {
    if (saving.current || conflict || recovery || sameContent(draft, saved) || !draft.title.trim())
      throw new Error("请检查笔记标题或处理编辑冲突后再保存。");
    const snapshot = current.current;
    saving.current = true;
    setBusy(true);
    try {
      const result = await model.editNote(snapshot.item, snapshot.draft.text, snapshot.draft.title);
      const committed = result ?? snapshot.draft;
      if (result?.object) draftRevision.current = result.object.revision;
      setSaved(committed);
      setDraft((previous) => sameContent(previous, snapshot.draft) ? committed : previous);
      visualEditorDrafts.remove(path);
      lastCheckpoint.current = undefined;
      setError("");
      return result;
    } catch (failure) {
      setError(String(failure));
      throw failure;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  useLayoutEffect(() => {
    if (!onActions) return;
    onActions({ dirty: Boolean(recovery) || !sameContent(draft, saved), busy, save, discard: () => {
      visualEditorDrafts.remove(path);
      current.current = { ...current.current, draft: current.current.saved, recovery: undefined };
    } });
    return () => onActions(undefined);
  });

  useEffect(() => () => {
    const state = current.current;
    if (!state.recovery && !sameContent(state.draft, state.saved)) {
      try { visualEditorDrafts.save(path, { text: state.draft.text, title: state.draft.title, revision: draftRevision.current }); }
      catch { /* Normal checkpoints surface storage errors while this editor is mounted. */ }
    }
  }, [path]);

  function resolveRecovery(restore: boolean) {
    try {
      if (restore && recovery) {
        const recovered = { text: recovery.text, title: recovery.title ?? item.title };
        setDraft(recovered);
        lastCheckpoint.current = recovered;
      } else {
        visualEditorDrafts.remove(path);
      }
      setRecovery(undefined);
    } catch (failure) {
      setError(String(failure));
    }
  }

  return <div className="notes-inline-editor" onKeyDown={(event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!sameContent(draft, saved)) void save().catch(() => undefined);
    }
  }}>
    <label>笔记标题
      <Input value={draft.title} maxLength={Math.max(100, item.title.length)} disabled={Boolean(recovery)}
        onChange={(_, data) => setDraft((previous) => ({ ...previous, title: data.value }))} />
    </label>
    <MarkdownLiveEditor splitSource documentKey={path} label="笔记正文" value={draft.text} readOnly={Boolean(recovery)}
      onChange={(text) => setDraft((previous) => ({ ...previous, text }))}
      previewProps={{ paperAnchors: item.paperAnchors ?? item.object?.paperAnchors }} />
    {recovery ? <div role="status">
      <p>{recovery.revision === revision ? "发现未保存的草稿。是否恢复到编辑区？" : "正式版已变化。恢复草稿会替换编辑区的内容。"}</p>
      <Button onClick={() => resolveRecovery(true)}>恢复草稿</Button>
      <Button onClick={() => resolveRecovery(false)}>删除草稿</Button>
    </div> : null}
    <div className="notes-item-actions">
      <span role="status" aria-atomic="true" className="markdown-save-status">{noteSaveFeedback({
        busy, conflict, dirty: !sameContent(draft, saved), recovery: Boolean(recovery), failed: Boolean(error)
      })}</span>
      <Button size="small" disabled={busy || conflict || Boolean(recovery) || !draft.title.trim() || sameContent(draft, saved)} onClick={() => void save().catch(() => undefined)}>保存</Button>
    </div>
    {conflict ? <p role="alert">正式版已变化。请复制编辑区的内容，关闭编辑器后重新打开并合并修改。</p> : null}
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}
