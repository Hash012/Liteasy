import { DocumentExportDialog } from "../document-export/DocumentExportDialog";
import { useDocumentExportPort } from "../document-export/documentExportPort";
import { compileObjectDocument } from "../document-export/objectExportAdapter";
import { DisclosureSection } from "../../shared/ui/productPrimitives";
import { ReferenceSourceContext } from "../resource-links/ResourceReferencesContext";
import { AssetImage } from "../visual-blocks/AssetImage";
import { liteasyPath } from "../resource-filesystem/liteasyPath";
import { formatPaperAnchorText } from "../paper-anchors/paperAnchorEntity";
import { ResourceLocationButton } from "../resource-filesystem/ResourceLocationButton";
import { PaperAnchorReferences } from "../paper-anchors/PaperAnchorReferences";
import { ObjectAssetImage } from "./ObjectAssetImage";
import { useEffect, useState, type ReactNode } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip } from "@fluentui/react-components";
import {
  ChatAddRegular,
  CopyRegular,
  LinkRegular,
  MoreHorizontalRegular,
} from "@fluentui/react-icons";
import {
  objectLink,
  objectText,
  refOf,
  type ObjectEnvelope,
  type ObjectRef,
} from "../objects/object.types";
import { ContentView } from "../markdown/ContentView";
import { legacyContent } from "../markdown/contentFragment";
import {
  makeObjectTransfer,
  writeObjectTransfer,
} from "../object-transfer/objectTransfer";
import type { ObjectRepository } from "../objects/objectRepository";
// Local assets are rendered by ObjectAssetImage after permission-checked loading.
// Keep their captions in the text without handing attachment: URLs to Markdown.
export function objectDisplayText(
  object: ObjectEnvelope,
  hideDrawingCaption = false,
) {
  return objectText(object).replace(
    /!\[([^\]\n]*)\]\(\s*attachment:[^)]+\)/g,
    (_, caption: string) =>
      hideDrawingCaption && /^手绘笔记（\d+ 笔）$/.test(caption) ? "" : caption,
  );
}
export type ObjectSurfaceState =
  | "loading"
  | "ready"
  | "partial"
  | "unsupported"
  | "missing"
  | "forbidden"
  | "error";
export function ObjectSurface({
  object,
  onAdd,
  onSource,
  onDetails,
  onError,
  presentation = "card",
  onEdit,
  editOnDoubleClick = false,
  editor,
  sourceText,
}: {
  object: ObjectEnvelope;
  presentation?: "full" | "card" | "inline" | "canvas";
  onAdd(ref: ObjectRef): void;
  onSource(): void;
  onDetails(): void;
  onError(message: string): void;
  onEdit?(): void;
  editOnDoubleClick?: boolean;
  editor?: ReactNode;
  sourceText?: string;
}) {
  const partial =
    (object.kind === "content.fragment" ||
      object.kind === "conversation.message") &&
    object.content.payload.partial;
  const displayText = objectDisplayText(object, presentation === "canvas");
  const text = sourceText?.trim() === displayText.trim() ? "" : displayText;
  if (presentation === "canvas" && !text.trim() && !editor && !sourceText)
    return null;
  return (
    <article
      className={`object-surface object-${presentation}${editor ? " has-editor" : ""}`}
      aria-label={formatPaperAnchorText(object.title, object.paperAnchors)}
    >
      {presentation !== "canvas" ? (
        <>
          <strong>{formatPaperAnchorText(object.title, object.paperAnchors)}</strong>
          <span className="object-meta">
            {partial ? "未完成快照 · " : ""}已保存到本机
          </span>
        </>
      ) : partial ? (
        <span className="object-meta">未完成快照</span>
      ) : null}
      {editor ??
        (text.trim() ? (
          <div
            className={`object-body${onEdit ? " is-editable" : ""}`}
            role={onEdit ? "button" : undefined}
            tabIndex={onEdit ? 0 : undefined}
            aria-label={
              onEdit
                ? object.kind === "content.fragment"
                  ? "编辑摘录为笔记"
                  : "编辑笔记正文"
                : undefined
            }
            onDoubleClick={editOnDoubleClick && onEdit ? (event) => {
              if ((event.target as Element).closest("a,button,input,textarea")) return;
              event.stopPropagation(); onEdit();
            } : undefined}
            onClick={
              onEdit && !editOnDoubleClick
                ? (event) => {
                    if (
                      (event.target as Element).closest(
                        "a, button, input, textarea",
                      )
                    )
                      return;
                    onEdit();
                  }
                : undefined
            }
            onKeyDown={
              onEdit
                ? (event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onEdit();
                    }
                  }
                : undefined
            }
          >
            <ContentView allowRelativeImages renderResourceImage={(source, alt) => <AssetImage source={source} alt={alt} basePath={liteasyPath(object.scopeId, { kind: "object", ref: refOf(object) })} />} content={legacyContent(text)} paperAnchors={object.paperAnchors} />
          </div>
        ) : null)}
      {object.lifecycle !== "tombstoned" ? <PaperAnchorReferences anchors={object.paperAnchors ?? []} /> : null}
      {sourceText ? (
        <DisclosureSection className="object-source-quote" defaultOpen title="原文" headerButton={{ "aria-label": "展开或收起原文", onClick: event => event.stopPropagation() }}>
          <blockquote><ContentView content={legacyContent(sourceText)} /></blockquote>
        </DisclosureSection>
      ) : null}
      {presentation !== "canvas" ? (
        <div className="object-toolbar">
          <ResourceLocationButton target={{ kind: "object", ref: refOf(object) }} />
          <Tooltip
            content="拖入白板或对话；点击复制带来源链接的文字"
            relationship="description"
          >
            <Button
              size="small"
              icon={<CopyRegular />}
              aria-label="复制或拖动内容"
              draggable
              onDragStart={(event) =>
                writeObjectTransfer(
                  event.dataTransfer,
                  makeObjectTransfer([refOf(object)], text),
                )
              }
              onClick={() =>
                void navigator.clipboard
                  .writeText(`${text}\n\n${objectLink(refOf(object))}`)
                  .catch(() => onError("复制失败，请重试。"))
              }
            />
          </Tooltip>
          <Tooltip content="加入对话" relationship="description">
            <Button
              size="small"
              icon={<ChatAddRegular />}
              aria-label="加入对话"
              onClick={() => onAdd(refOf(object))}
            />
          </Tooltip>
          <Tooltip content="查看来源" relationship="description">
            <Button
              size="small"
              icon={<LinkRegular />}
              aria-label="查看来源"
              onClick={onSource}
              disabled={object.provenance.sourceRefs.length === 0}
            />
          </Tooltip>
          <Button size="small" onClick={onDetails}>
            关联与历史
          </Button>
        </div>
      ) : null}
    </article>
  );
}
export function ObjectDetails({
  object,
  repository,
  onOpen,
  onClose,
  onError,
}: {
  object: ObjectEnvelope;
  repository: ObjectRepository;
  onOpen(object: ObjectEnvelope): void;
  onClose(): void;
  onError(message: string): void;
}) {
  const exportPort = useDocumentExportPort();
  const [exportOpen, setExportOpen] = useState(false);
  const [run, setRun] = useState<{
    status: string;
    createdAt: string;
    question: string;
  }>();
  const [history, setHistory] = useState<ObjectEnvelope[]>([]);
  const [names, setNames] = useState(new Map<string, string>());
  const [versionMenu, setVersionMenu] = useState<string>();
  const [rename, setRename] = useState<{ version: ObjectEnvelope; name: string }>();
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState("");
  const [relations, setRelations] = useState<
    Awaited<ReturnType<ObjectRepository["listRelations"]>>
  >([]);
  useEffect(() => {
    let alive = true;
    void Promise.all([
      repository.history(object.objectId),
      repository.listRelations(refOf(object)),
      object.kind === "content.note" ? repository.noteVersionNames(object.objectId) : new Map<string, string>(),
    ])
      .then(([h, r, versionNames]) => {
        if (alive) {
          setHistory(h);
          setRelations(r);
          setNames(versionNames);
        }
      })
      .catch((e) => onError(e.message));
    return () => {
      alive = false;
    };
  }, [repository, object]);
  useEffect(() => {
    let active = true;
    setRun(undefined);
    if (object.provenance.runId)
      void repository
        .getRunRecord(object.provenance.runId)
        .then((record) => {
          if (active) setRun(record);
        })
        .catch((e) => onError(e.message));
    return () => {
      active = false;
    };
  }, [repository, object]);
  const open = (ref: ObjectRef) =>
    void repository
      .get(ref)
      .then(onOpen)
      .catch((e) => onError(e.message));
  return (
    <section className="object-details" aria-label="内容详情">
      <Button onClick={onClose}>关闭详情</Button>
      <h3>{object.title}</h3>
      <ReferenceSourceContext.Provider value={liteasyPath(object.scopeId, { kind: "object", ref: refOf(object) })}><ContentView allowRelativeImages renderResourceImage={(source, alt) => <AssetImage source={source} alt={alt} basePath={liteasyPath(object.scopeId, { kind: "object", ref: refOf(object) })} />} content={legacyContent(objectDisplayText(object))} paperAnchors={object.paperAnchors} /></ReferenceSourceContext.Provider>
      <PaperAnchorReferences anchors={object.paperAnchors ?? []} />
      {object.assets.map((asset) => (
        <ObjectAssetImage
          key={asset.assetId}
          assetId={asset.assetId}
          repository={repository}
        />
      ))}
      <p>来源</p>
      {object.provenance.sourceRefs.map((ref) => (
        <Button key={ref.objectId + ref.revision} onClick={() => open(ref)}>
          打开来源
        </Button>
      ))}
      {object.provenance.derivedFrom?.length ? (
        <p>此内容是独立副本，原文保持不变。</p>
      ) : null}
      <p>关联</p>
      {relations.length === 0 ? (
        <p>暂无关联</p>
      ) : (
        relations.map((r) => (
          <p key={r.relationId}>
            <Button
              onClick={() =>
                open(r.from.objectId === object.objectId ? r.to : r.from)
              }
            >
              {
                {
                  references: "引用",
                  related_to: "相关",
                  derived_from: "派生",
                  member_of: "所属白板",
                }[r.predicate]
              }
            </Button>{" "}
            {r.basis.reason} ·{" "}
            {r.basis.type === "operation" ? "操作记录" : "用户已采纳"}
          </p>
        ))
      )}
      {run ? (
        <DisclosureSection title="执行记录">
          <p>{run.question}</p>
          <p>
            {new Date(run.createdAt).toLocaleString()} ·{" "}
            {run.status === "completed" ? "已完成" : "未完成"}
          </p>
        </DisclosureSection>
      ) : null}
      <p>修改记录</p>
      {history.map((version, index) => {
        if (object.kind !== "content.note") return <Button key={version.revision} onClick={() => onOpen(version)}>
          {new Date(version.updatedAt).toLocaleString()}
        </Button>;
        const label = names.get(version.revision) ?? `版本 ${history.length - index}`;
        return <div key={version.revision} onContextMenu={(event) => {
          event.preventDefault();
          setVersionMenu(version.revision);
        }} onKeyDown={(event) => {
          if (event.shiftKey && event.key === "F10") { event.preventDefault(); setVersionMenu(version.revision); }
        }}>
          <Button title={new Date(version.updatedAt).toLocaleString()} onClick={() => onOpen(version)}>{label}</Button>
          <Menu open={versionMenu === version.revision} onOpenChange={(_, data) => setVersionMenu(data.open ? version.revision : undefined)}>
            <MenuTrigger disableButtonEnhancement><Button appearance="subtle" size="small" icon={<MoreHorizontalRegular />}
              aria-label={`${label}的更多操作`} title="版本操作" /></MenuTrigger>
            <MenuPopover><MenuList><MenuItem onClick={() => { setRenameError(""); setRename({ version, name: label }); }}>修改显示名称</MenuItem></MenuList></MenuPopover>
          </Menu>
        </div>;
      })}
      <Dialog open={Boolean(rename)} onOpenChange={(_, data) => { if (!data.open && !renameBusy) setRename(undefined); }}>
        <DialogSurface>
          <form onSubmit={(event) => {
            event.preventDefault();
            if (!rename || renameBusy || !rename.name.trim()) return;
            const version = rename.version;
            setRenameBusy(true);
            setRenameError("");
            void repository.setNoteVersionName(refOf(version), rename.name).then((name) => {
              setNames((previous) => new Map(previous).set(version.revision, name));
              setRename(undefined);
            }).catch((failure) => setRenameError(String(failure))).finally(() => setRenameBusy(false));
          }}>
            <DialogBody>
              <DialogTitle>修改版本名称</DialogTitle>
              <DialogContent>
                <Field label="版本名称"><Input required maxLength={100} value={rename?.name ?? ""}
                  onChange={(_, data) => { if (rename) setRename({ ...rename, name: data.value }); }} /></Field>
                {renameError ? <p role="alert">{renameError}</p> : null}
              </DialogContent>
              <DialogActions>
                <Button type="button" disabled={renameBusy} onClick={() => setRename(undefined)}>取消</Button>
                <Button type="submit" disabled={renameBusy || !rename?.name.trim()} appearance="primary">保存名称</Button>
              </DialogActions>
            </DialogBody>
          </form>
        </DialogSurface>
      </Dialog>
      <Button disabled={!exportPort} onClick={() => setExportOpen(true)}>导出 Markdown</Button>
      {exportOpen && exportPort ? <DocumentExportDialog title="导出对象" open initialFormat="markdown"
        jobScope={exportPort.jobScope} sourceIdentity={JSON.stringify([repository.scopeId, refOf(object)])}
        compile={(options, signal) => compileObjectDocument(object, options, signal)} publish={exportPort.publish}
        onClose={() => setExportOpen(false)} onOutcome={() => undefined} /> : null}
    </section>
  );
}
