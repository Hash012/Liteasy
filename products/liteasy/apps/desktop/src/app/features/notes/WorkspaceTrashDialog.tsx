import { useEffect, useRef, useState } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Spinner } from "@fluentui/react-components";
import { ArrowResetRegular, BoardRegular, DeleteDismissRegular, DeleteRegular, EyeRegular, NoteRegular } from "@fluentui/react-icons";
import { BoardScenePreview } from "../boards/BoardScenePreview";
import { ContentView } from "../markdown/ContentView";
import { legacyContent } from "../markdown/contentFragment";
import type { ObjectEnvelope } from "../objects/object.types";
import type { BoardViewSnapshot } from "../resource-filesystem/resourcePresentation";
import "./workspaceTrashDialog.css";

export type TrashEntry = {
  id: string;
  title: string;
  kind: "note" | "board";
  object?: ObjectEnvelope;
  deletedAt?: string;
  expiresAt?: string;
  pending?: boolean;
  originalPath?: string;
};
type Preview = { text: string } | { board: BoardViewSnapshot };
export type WorkspaceTrashActions = {
  list(): Promise<TrashEntry[]>;
  preview(entry: TrashEntry): Promise<Preview>;
  restore(entry: TrashEntry, destination?: string): Promise<void>;
  purge(entry: TrashEntry): Promise<void>;
};

const filterLabels = { all: "全部", note: "笔记", board: "白板" } as const;
const filters = ["all", "note", "board"] as const;
type TrashView =
  | { kind: "preview"; entry: TrashEntry; value: Preview }
  | { kind: "restore"; entry: TrashEntry; path: string };

export function WorkspaceTrashDialog({ actions, close }: { actions: WorkspaceTrashActions; close(): void }) {
  const latest = useRef(actions);
  latest.current = actions;
  const [entries, setEntries] = useState<TrashEntry[]>([]);
  const [filter, setFilter] = useState<keyof typeof filterLabels>("all");
  const [view, setView] = useState<TrashView>();
  const [purgeTarget, setPurgeTarget] = useState<TrashEntry>();
  const [purgeError, setPurgeError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shownEntries = filter === "all" ? entries : entries.filter((entry) => entry.kind === filter);

  useEffect(() => {
    let active = true;
    latest.current.list().then((result) => { if (active) setEntries(result); })
      .catch((failure) => { if (active) setError(String(failure)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function run(operation: () => Promise<void>, refresh = false) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await operation();
      if (refresh) {
        setView(undefined);
        setEntries(await latest.current.list());
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      if (refresh) setEntries(await latest.current.list().catch(() => entries));
    } finally {
      setBusy(false);
    }
  }

  async function confirmPurge(entry: TrashEntry) {
    if (busy) return;
    setBusy(true);
    setPurgeError("");
    try {
      await actions.purge(entry);
      setEntries((current) => current.filter((item) => item.id !== entry.id));
      setPurgeTarget(undefined);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure);
      setPurgeError(message);
      const refreshed = await latest.current.list().catch(() => undefined);
      if (refreshed) {
        setEntries(refreshed);
        const current = refreshed.find((item) => item.id === entry.id);
        setPurgeTarget(current);
        if (!current) setError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={(_, data) => { if (!data.open && !purgeTarget) close(); }}>
    <DialogSurface className="workspace-trash-surface">
      <DialogBody className="workspace-trash-body">
        <DialogTitle>回收站</DialogTitle>
        <DialogContent className="workspace-trash-content">
          {error ? <p className="workspace-trash-error" role="alert">{error}</p> : null}
          {view?.kind === "restore" ? <section className="workspace-trash-detail">
            <h3>恢复「{view.entry.title}」</h3>
            <label>
              <span>恢复到连接目录下的相对路径</span>
              <Input value={view.path} onChange={(_, data) => setView({ ...view, path: data.value })} />
            </label>
          </section> : view?.kind === "preview" ? <section className="workspace-trash-detail" aria-label={`预览 ${view.entry.title}`}>
            <h3>{view.entry.title}</h3>
            {"board" in view.value ? <BoardScenePreview scene={view.value.board} />
              : <ContentView content={legacyContent(view.value.text)} emptyLabel="空白笔记" />}
          </section> : <>
            <div className="workspace-trash-toolbar">
              <div role="group" aria-label="类型" className="workspace-trash-filters">
                <span aria-hidden="true">类型</span>
                {filters.map((kind) => <Button key={kind} size="small"
                  appearance={filter === kind ? "primary" : "subtle"} aria-pressed={filter === kind}
                  onClick={() => setFilter(kind)}>{filterLabels[kind]}</Button>)}
              </div>
              {!loading && shownEntries.length > 0 ? <span>{shownEntries.length} 项</span> : null}
            </div>
            {loading ? <Spinner className="workspace-trash-empty" size="small" label="正在加载回收站…" />
              : shownEntries.length ? <ul className="workspace-trash-list" aria-label="回收站条目">
                {shownEntries.map((entry) => <li key={entry.id} className="workspace-trash-row">
                  <span className="workspace-trash-kind-icon" aria-hidden="true">
                    {entry.kind === "note" ? <NoteRegular /> : <BoardRegular />}
                  </span>
                  <div className="workspace-trash-entry">
                    <strong>{entry.title}</strong>
                    <div className="workspace-trash-meta">
                      <span>{filterLabels[entry.kind]}</span>
                      {entry.deletedAt ? <span>删除于 {new Date(entry.deletedAt).toLocaleDateString()}</span> : null}
                      {entry.expiresAt ? <span>{new Date(entry.expiresAt).toLocaleDateString()} 到期</span> : null}
                      {entry.pending ? <span>等待清理文件</span> : null}
                    </div>
                  </div>
                  <div className="workspace-trash-row-actions">
                    {!entry.pending ? <>
                      <Button size="small" appearance="subtle" icon={<EyeRegular />} disabled={busy} onClick={() =>
                        void run(async () => setView({ kind: "preview", entry, value: await actions.preview(entry) }))}>预览</Button>
                      <Button size="small" appearance="subtle" icon={<ArrowResetRegular />} disabled={busy} onClick={() =>
                        entry.originalPath ? setView({ kind: "restore", entry, path: entry.originalPath })
                          : void run(() => actions.restore(entry), true)}>恢复</Button>
                    </> : null}
                    <Button size="small" appearance="subtle" icon={<DeleteDismissRegular />} disabled={busy}
                      onClick={() => {
                        setError("");
                        setPurgeError("");
                        setPurgeTarget(entry);
                      }}>{entry.pending ? "继续清理" : "永久删除"}</Button>
                  </div>
                </li>)}
              </ul> : !error ? <div className="workspace-trash-empty" role="status">
                <DeleteRegular aria-hidden="true" />
                <p>{filter === "all" ? "回收站为空" : `没有已删除的${filterLabels[filter]}`}</p>
              </div> : null}
          </>}
        </DialogContent>
        <DialogActions className="workspace-trash-actions">
          {busy && !purgeTarget ? <Spinner size="tiny" label="处理中…" /> : null}
          <Button disabled={Boolean(view && busy)} onClick={() => {
            if (view) {
              setView(undefined);
              setError("");
            } else {
              close();
            }
          }}>{view?.kind === "preview" ? "返回" : view ? "取消" : "关闭"}</Button>
          {view?.kind === "restore" ? <Button appearance="primary" disabled={busy || !view.path.trim()}
            onClick={() => void run(() => actions.restore(view.entry, view.path.trim()), true)}>确认恢复</Button> : null}
        </DialogActions>
        {purgeTarget ? <Dialog open modalType="alert" onOpenChange={(_, data) => {
          if (!data.open && !busy) setPurgeTarget(undefined);
        }}>
          <DialogSurface backdrop={{ appearance: "dimmed" }}>
            <DialogBody>
              <DialogTitle>{purgeTarget.pending ? "继续清理" : "永久删除"}</DialogTitle>
              <DialogContent>
                <p>{purgeTarget.pending ? `清理「${purgeTarget.title}」的剩余本地文件？`
                  : `永久删除「${purgeTarget.title}」及其历史版本？删除后无法恢复。`}</p>
                {purgeError ? <p className="workspace-trash-error" role="alert">{purgeError}</p> : null}
              </DialogContent>
              <DialogActions>
                {busy ? <Spinner size="tiny" label="处理中…" /> : null}
                <Button disabled={busy} onClick={() => setPurgeTarget(undefined)}>取消</Button>
                <Button appearance="primary" disabled={busy} onClick={() => void confirmPurge(purgeTarget)}>
                  {purgeTarget.pending ? "确认清理" : "确认永久删除"}
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog> : null}
      </DialogBody>
    </DialogSurface>
  </Dialog>;
}
