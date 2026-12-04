import { useEffect, useState } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle } from "@fluentui/react-components";
import type { ObjectEnvelope } from "../objects/object.types";

type BoardTrashDetails = {
  board: ObjectEnvelope;
  external: boolean;
  canDeleteFile: boolean;
  path?: string;
  dirty: boolean;
  canSave: boolean;
};

export type BoardTrashActions = {
  describeBoardTrash(board: ObjectEnvelope): Promise<BoardTrashDetails>;
  trashBoard(board: ObjectEnvelope, deleteFile: boolean, save: boolean): Promise<void>;
  restoreBoard(board: ObjectEnvelope, destination?: string): Promise<void>;
  listTrashedBoards(): Promise<ObjectEnvelope[]>;
};

export function BoardTrashDialog({ target, actions, close }: {
  target: ObjectEnvelope | "trash";
  actions: BoardTrashActions;
  close(): void;
}) {
  const [details, setDetails] = useState<BoardTrashDetails>();
  const [trashed, setTrashed] = useState<ObjectEnvelope[]>();
  const [deleteFile, setDeleteFile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    if (target === "trash") {
      void actions.listTrashedBoards().then((items) => { if (active) setTrashed(items); })
        .catch((failure) => { if (active) setError(String(failure)); });
    } else {
      void actions.describeBoardTrash(target).then((result) => { if (active) setDetails(result); })
        .catch((failure) => { if (active) setError(String(failure)); });
    }
    return () => { active = false; };
    // A mounted dialog owns its selected board and initial inspection.
  }, [target]);

  async function run(operation: () => Promise<void>, finish: () => void) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await operation();
      finish();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy) close(); }}>
    <DialogSurface>
      <DialogBody>
        <DialogTitle>{target === "trash" ? "白板回收站" : details?.external ? "移除外部白板" : "删除白板"}</DialogTitle>
        <DialogContent>
          {error ? <p role="alert">{error}</p> : null}
          {target === "trash" && trashed ? (trashed.length ? <ul>{trashed.map((board) => <li key={board.objectId}>
            {board.title} <Button disabled={busy} size="small" onClick={() => void run(
              () => actions.restoreBoard(board), () => setTrashed((items) => items?.filter((item) => item.objectId !== board.objectId)),
            )}>恢复</Button>
          </li>)}</ul> : <p>回收站为空</p>) : null}
          {details ? <>
            <p>「{details.board.title}」</p>
            {details.external ? <p>{deleteFile ? "Canvas 文件将移入回收站。" : "从 Liteasy 移除后仍可从原文件打开。"}</p>
              : <p>白板和画布布局将移入回收站。独立内容仍可打开。</p>}
            {details.external && details.path ? <p>{details.path}</p> : null}
            {details.dirty ? <p>画布有尚未保存到文件的修改。</p> : null}
          </> : null}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={close}>{target === "trash" ? "关闭" : "取消"}</Button>
          {details && !deleteFile && details.external && details.canDeleteFile ? <Button disabled={busy} onClick={() => setDeleteFile(true)}>删除文件…</Button> : null}
          {details ? <>
            {details.dirty && details.canSave ? <Button disabled={busy} onClick={() => void run(
              () => actions.trashBoard(details.board, deleteFile, true), close,
            )}>保存后{deleteFile || !details.external ? "删除" : "移除"}</Button> : null}
            <Button appearance="primary" disabled={busy} onClick={() => void run(
              () => actions.trashBoard(details.board, deleteFile, false), close,
            )}>{details.dirty ? "放弃并" : ""}{deleteFile ? "删除文件" : details.external ? "从 Liteasy 移除" : "移入回收站"}</Button>
          </> : null}
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>;
}
