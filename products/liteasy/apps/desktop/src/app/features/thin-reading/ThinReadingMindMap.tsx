import { Button, Input, Textarea } from "@fluentui/react-components";
import { createContext, useContext } from "react";
import { useVisualizationOverlay } from "../visualization/visualizationOverlay";
import { DismissRegular } from "@fluentui/react-icons";
import { useEffect, useMemo, useState, type DragEvent } from "react";
import { ContentView } from "../markdown/ContentView";
import { legacyContent } from "../markdown/contentFragment";
import type { ThinReadingDocument, ThinReadingNode } from "./thinReading.types";

type ThinReadingMindMapProps = {
  activeNodeId: string;
  document: ThinReadingDocument;
  maxVisibleDepth: number;
  onSelectNode: (nodeId: string) => void;
};

type MapEdit = { id: string; title: string; summary: string; parent?: string; hidden?: boolean };
const validEdits = (rows: unknown): rows is MapEdit[] => Array.isArray(rows) && rows.every(row =>
  row && typeof row.id === "string" && typeof row.title === "string" && typeof row.summary === "string" &&
  (row.parent === undefined || typeof row.parent === "string"));
const EditContext = createContext<{
  edits: MapEdit[];
  change: (edit: MapEdit) => void;
}>({ edits: [], change: () => {} });

type MindMapBranchProps = {
  activeNodeId: string;
  collapsedNodeIds: ReadonlySet<string>;
  document: ThinReadingDocument;
  maxVisibleDepth: number;
  node: ThinReadingNode;
  onDragEnd: () => void;
  onDragStart: (event: DragEvent<HTMLElement>, nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onToggleNode: (nodeId: string) => void;
  path: ReadonlySet<string>;
  relativeDepth: number;
};

export function normalizeMindMapMarkdown(value: string) {
  return value
    .replace(/\\\((.+?)\\\)/gs, (_match, expression: string) => `$${expression}$`)
    .replace(/\\\[(.+?)\\\]/gs, (_match, expression: string) => `$$${expression}$$`)
    .replace(/`([^`\n]+)`/g, (match, expression: string) => (
      /(?:\\[a-z]+|[_^{}]|[=<>]|\b(?:sum|prod|frac|sqrt)\b)/i.test(expression)
        ? `$${expression}$`
        : match
    ));
}

function MindMapMarkdown({ children }: { children: string }) {
  return <ContentView inline content={legacyContent(normalizeMindMapMarkdown(children))} />;
}

function evidenceCount(node: ThinReadingNode) {
  return node.evidence.paperEvidenceSpans?.length ?? node.evidence.paperEvidence.length;
}

function MindMapBranch({
  activeNodeId,
  collapsedNodeIds,
  document,
  maxVisibleDepth,
  node,
  onDragEnd,
  onDragStart,
  onSelectNode,
  onToggleNode,
  path,
  relativeDepth
}: MindMapBranchProps) {
  const { edits, change } = useContext(EditContext);
  const saved = edits.find(item => item.id === node.id);
  const current = saved ?? { id: node.id, title: node.title, summary: node.summary };
  const [draft, setDraft] = useState<MapEdit>();
  const [full, setFull] = useState(false);
  const add = (parent: string) => {
    onToggleIfClosed();
    setDraft({ id: "custom-" + crypto.randomUUID(), parent, title: "", summary: "" });
  };
  function onToggleIfClosed() {
    if (collapsedNodeIds.has(node.id)) onToggleNode(node.id);
  }
  const nextPath = new Set(path).add(node.id);
  const children = node.childIds.flatMap((childId) => {
    const child = document.nodes[childId];
    return child && child.depth <= maxVisibleDepth && !nextPath.has(child.id) && !edits.some(item => item.id === child.id && item.hidden) ? [child] : [];
  });
  for (const item of edits) {
    if (item.parent !== node.id || item.hidden || nextPath.has(item.id)) continue;
    children.push({ ...node, id: item.id, title: item.title, summary: item.summary, childIds: [], depth: node.depth + 1 });
  }
  if (saved?.hidden) return null;
  const expanded = !collapsedNodeIds.has(node.id);
  const horizontal = relativeDepth < 2;
  const count = current.parent ? 0 : evidenceCount(node);
  const showSummary = current.summary.trim() && current.summary.trim() !== current.title.trim();

  return (
    <div
      className={`thin-reading__mindmap-branch ${horizontal ? "is-horizontal" : "is-vertical"}`}
      data-mindmap-depth={node.depth}
      data-mindmap-node-id={node.id}
    >
      <article
        className={`thin-reading__mindmap-node ${node.id === activeNodeId ? "is-active" : ""}`}
        draggable={!draft && !current.parent}
        tabIndex={0}
        onKeyDown={event => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !draft) { event.preventDefault(); add(node.id); }
          if (event.key === "Enter") {
            event.preventDefault();
            const parent = current.parent ?? Object.values(document.nodes).find(n => n.childIds.includes(node.id))?.id;
            if (parent) add(parent); else setDraft(current);
          }
          if (event.key === "Delete" && node.id !== document.rootNodeId) change({ ...current, hidden: true });
        }}
        onDragEnd={onDragEnd}
        onDragStart={(event) => onDragStart(event, node.id)}
      >
        <div className="thin-reading__mindmap-node-heading">
          {children.length > 0 ? (
            <button
              aria-expanded={expanded}
              aria-label={`${expanded ? "收起" : "展开"}：${node.title}`}
              className="thin-reading__mindmap-toggle"
              onClick={() => onToggleNode(node.id)}
              type="button"
            >
              <span aria-hidden="true">{expanded ? "−" : "+"}</span>
            </button>
          ) : <span aria-hidden="true" className="thin-reading__mindmap-leaf">•</span>}
          <Button size="small" appearance="subtle" className="thin-reading__mindmap-title" onClick={() => current.parent ? setDraft(current) : onSelectNode(node.id)} type="button">
            <MindMapMarkdown>{current.title}</MindMapMarkdown>
          </Button>
          {count > 0 ? <span className="thin-reading__mindmap-evidence">{count} 条证据</span> : null}
        </div>
        {showSummary ? (
          <div className={"thin-reading__mindmap-summary" + (full ? " is-expanded" : "")} onDoubleClick={() => setDraft(current)}>
            <MindMapMarkdown>{current.summary}</MindMapMarkdown>
          </div>
        ) : null}
        <div className="thin-reading__map-actions">
          {showSummary && <Button size="small" type="button" aria-expanded={full} onClick={() => setFull(!full)}>{full ? "收起正文" : "展开全文"}</Button>}
          <Button size="small" type="button" onClick={() => setDraft(current)}>编辑</Button>
          <Button size="small" type="button" onClick={() => add(node.id)}>添加子节点</Button>
          {node.id !== document.rootNodeId && <Button size="small" type="button" onClick={() => change({ ...current, hidden: true })}>移除分支</Button>}
        </div>
        {draft && <form className="thin-reading__map-edit" onSubmit={event => {
          event.preventDefault();
          if (!draft.title.trim()) return;
          change({ ...draft, title: draft.title.trim() });
          setDraft(undefined);
        }}>
          <Input autoFocus aria-label="节点标题" required value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} />
          <Textarea aria-label="节点正文" rows={5} value={draft.summary} onChange={e => setDraft({ ...draft, summary: e.target.value })} />
          <Button size="small" type="submit" disabled={!draft.title.trim()}>保存节点</Button>
          <Button size="small" type="button" onClick={() => setDraft(undefined)}>取消</Button>
        </form>}
      </article>
      {expanded && children.length > 0 ? (
        <div className={`thin-reading__mindmap-children ${horizontal ? "is-next-column" : "is-below"}`}>
          {children.map((child) => (
            <MindMapBranch
              activeNodeId={activeNodeId}
              collapsedNodeIds={collapsedNodeIds}
              document={document}
              key={child.id}
              maxVisibleDepth={maxVisibleDepth}
              node={child}
              onDragEnd={onDragEnd}
              onDragStart={onDragStart}
              onSelectNode={onSelectNode}
              onToggleNode={onToggleNode}
              path={nextPath}
              relativeDepth={relativeDepth + 1}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ThinReadingMindMap({
  activeNodeId,
  document,
  maxVisibleDepth,
  onSelectNode
}: ThinReadingMindMapProps) {
  const history = useVisualizationOverlay<MapEdit[]>("reading-map:" + document.artifactId, [], validEdits);
  const edits = history.value;
  const change = (edit: MapEdit) => history.update([...edits.filter(item => item.id !== edit.id), edit]);
  const [collapsedNodeIds, setCollapsedNodeIds] = useState<Set<string>>(() => new Set());
  const [draggedNodeId, setDraggedNodeId] = useState<string>();
  const [splitRootId, setSplitRootId] = useState<string>();
  const root = document.nodes[document.rootNodeId];
  const splitRoot = splitRootId ? document.nodes[splitRootId] : undefined;

  useEffect(() => {
    setCollapsedNodeIds(new Set());
    setDraggedNodeId(undefined);
    setSplitRootId(undefined);
  }, [document.artifactId]);

  useEffect(() => {
    if (splitRootId && !document.nodes[splitRootId]) setSplitRootId(undefined);
  }, [document.nodes, splitRootId]);

  const branchProps = useMemo(() => ({
    activeNodeId,
    collapsedNodeIds,
    document,
    maxVisibleDepth,
    onDragEnd: () => setDraggedNodeId(undefined),
    onDragStart: (event: DragEvent<HTMLElement>, nodeId: string) => {
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData("application/x-liteasy-thin-reading-node", nodeId);
      event.dataTransfer.setData("text/plain", nodeId);
      setDraggedNodeId(nodeId);
    },
    onSelectNode,
    onToggleNode: (nodeId: string) => setCollapsedNodeIds((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    }),
    path: new Set<string>()
  }), [activeNodeId, collapsedNodeIds, document, maxVisibleDepth, onSelectNode]);

  function acceptSplitDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    const nodeId = event.dataTransfer.getData("application/x-liteasy-thin-reading-node") ||
      event.dataTransfer.getData("text/plain") || draggedNodeId;
    if (nodeId && document.nodes[nodeId]) setSplitRootId(nodeId);
    setDraggedNodeId(undefined);
  }

  if (!root) return <div className="thin-reading__mindmap-empty">暂无可展示的薄读节点。</div>;

  return (
    <EditContext.Provider value={{ edits, change }}>
    <div onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey ||
        !(event.ctrlKey || event.metaKey) || (event.target as Element).closest("input,textarea,select,[contenteditable=true]")) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) history.redo();
      else history.undo();
    }}>
    <div className="thin-reading__map-actions">
      <Button size="small" type="button" disabled={!history.canUndo} onClick={history.undo}>撤销</Button>
      <Button size="small" type="button" disabled={!history.canRedo} onClick={history.redo}>重做</Button>
      <Button size="small" type="button" disabled={!edits.length} onClick={() => history.update([])}>恢复原始导图</Button>
      {history.saveFailed && <span role="alert">导图修改未能保存到本机</span>}
    </div>
    <div className={`thin-reading__mindmap-workspace ${splitRoot ? "has-split" : ""}`}>
      <div className="thin-reading__mindmap-panes">
        <section aria-label="完整思维导图" className="thin-reading__mindmap-pane">
          <div className="thin-reading__mindmap-pane-heading">
            <strong>完整导图</strong>
            <span>前两级向右展开，第三级起在父节点下方单列排列</span>
          </div>
          <div className="thin-reading__mindmap-scroll" data-testid="mindmap-primary-scroll">
            <div className="thin-reading__mindmap-tree">
              <MindMapBranch {...branchProps} node={root} relativeDepth={0} />
            </div>
          </div>
        </section>
        {splitRoot ? (
          <section aria-label={`对照阅读：${splitRoot.title}`} className="thin-reading__mindmap-pane is-split">
            <div className="thin-reading__mindmap-pane-heading">
              <div>
                <strong>对照阅读</strong>
                <span>{splitRoot.title}</span>
              </div>
              <button aria-label="关闭对照阅读" onClick={() => setSplitRootId(undefined)} title="关闭对照阅读" type="button">
                <DismissRegular aria-hidden="true" />
              </button>
            </div>
            <div className="thin-reading__mindmap-scroll" data-testid="mindmap-split-scroll">
              <div className="thin-reading__mindmap-tree is-copy">
                <MindMapBranch {...branchProps} node={splitRoot} relativeDepth={0} />
              </div>
            </div>
          </section>
        ) : null}
      </div>
      <div
        aria-label="拖到此处创建对照分栏"
        className={`thin-reading__mindmap-dropzone ${draggedNodeId ? "is-ready" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDrop={acceptSplitDrop}
        role="region"
      >
        <span>拖到这里<br />创建对照</span>
      </div>
    </div>
    </div>
    </EditContext.Provider>
  );
}
