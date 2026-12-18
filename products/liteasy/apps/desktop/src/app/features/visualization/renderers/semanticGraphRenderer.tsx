import { Button, Input, Select, Textarea } from "@fluentui/react-components";
import type { JSX, PointerEvent as ReactPointerEvent } from "react";
import { useMemo, useRef, useState } from "react";
import { z } from "zod";
import type {
  AccessibilityProjectionV1,
  EvidenceBindingV1,
  InteractionContractV1,
  SemanticGraphSpecV1,
  SemanticObjectV1,
  VisualizationArtifactV1
} from "../visualizationArtifact.types";
import { validateSemanticGraph } from "../kernels/semanticGraphKernel";
import { createSafeSvgScene } from "../rendering/safeSvgScene";
import { useVisualizationOverlay } from "../visualizationOverlay";
import "./semanticGraphRenderer.css";

export type SemanticGraphRenderContext = {
  evidenceBindings: readonly EvidenceBindingV1[];
  semanticObjects: readonly SemanticObjectV1[];
};

export type SemanticGraphRenderResult = {
  accessibility: AccessibilityProjectionV1;
  interaction: InteractionContractV1;
  selectableObjectIds: readonly string[];
  semanticObjects: readonly SemanticObjectV1[];
  spec: SemanticGraphSpecV1;
  svg: string;
};

const overlayNodeSchema = z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,119}$/),
  label: z.string().min(1).max(500),
  description: z.string().max(4000),
  x: z.number().finite().min(0).max(149808),
  y: z.number().finite().min(0).max(149896),
  originalId: z.string().optional(),
  originalLabel: z.string().optional()
}).strict();
const overlaySchema = z.object({
  nodes: z.array(overlayNodeSchema).max(512),
  edges: z.array(z.object({
    id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,119}$/),
    from: z.string(), to: z.string(), label: z.string().max(500), originalId: z.string().optional(), originalLabel: z.string().optional()
  }).strict()).max(1024)
}).strict().refine((graph) => {
  const nodes = new Set(graph.nodes.map((node) => node.id));
  return nodes.size === graph.nodes.length && new Set(graph.edges.map((edge) => edge.id)).size === graph.edges.length &&
    graph.edges.every((edge) => nodes.has(edge.from) && nodes.has(edge.to));
});
type GraphOverlay = z.infer<typeof overlaySchema>;

function assertEvidenceBindings(result: ReturnType<typeof validateSemanticGraph>, evidenceBindings: readonly EvidenceBindingV1[]): void {
  if (evidenceBindings.length === 0) return;
  const known = new Set(evidenceBindings.map((binding) => binding.claimId));
  if (result.semanticObjects.some((object) => object.evidenceClaimIds.some((claimId) => !known.has(claimId)))) {
    throw new Error("semantic_graph_evidence_missing");
  }
}

export function renderSemanticGraph(spec: SemanticGraphSpecV1, context: SemanticGraphRenderContext): SemanticGraphRenderResult {
  const result = validateSemanticGraph(spec);
  assertEvidenceBindings(result, context.evidenceBindings);
  const semanticObjects = result.semanticObjects.map((object) => {
    const projection = context.semanticObjects.find((item) => item.objectId === object.objectId);
    return { ...object, label: projection?.label.trim() || object.label };
  });
  const labels = new Map(semanticObjects.map((object) => [object.objectId, object.label]));
  const descriptions = new Map(spec.nodes.map((node) => [node.id, node.description]));
  const scene = createSafeSvgScene({
    description: semanticObjects.map((object) => object.label).join(", "),
    edges: result.layout.edges,
    height: result.layout.height,
    nodes: result.layout.nodes.map((node) => ({ ...node, label: labels.get(node.id) ?? "对象名称不可用", description: descriptions.get(node.id) })),
    width: result.layout.width
  });
  return {
    accessibility: result.accessibility,
    interaction: result.interaction,
    selectableObjectIds: result.interaction.selectableObjectIds,
    semanticObjects,
    spec,
    svg: scene.svg
  };
}

function initialOverlay(rendered: SemanticGraphRenderResult): GraphOverlay {
  const layout = validateSemanticGraph(rendered.spec).layout;
  // Some generated scenes use unit coordinates, while editable overlays use pixels.
  const unitPositions = rendered.spec.nodes.every(({ position }) => !position ||
    (position.x >= 0 && position.x <= 1 && position.y >= 0 && position.y <= 1));
  const nodesById = new Map(rendered.spec.nodes.map((node) => [node.id, node]));
  const labels = new Map(rendered.semanticObjects.map((object) => [object.objectId, object.label]));
  return {
    nodes: rendered.accessibility.objectReadingOrder.map((id) => {
      const node = layout.nodes.find((item) => item.id === id)!;
      const original = nodesById.get(node.id)!;
      return {
        id: node.id, originalId: node.id, originalLabel: labels.get(node.id) ?? node.label, label: labels.get(node.id) ?? node.label,
        description: original.description ?? "",
        x: unitPositions ? node.x : Math.max(0, Math.min(149808, original.position?.x ?? node.x)),
        y: unitPositions ? node.y : Math.max(0, Math.min(149896, original.position?.y ?? node.y))
      };
    }),
    edges: layout.edges.map(edge => {
      const original = rendered.spec.edges.find(item => item.id === edge.id);
      return { id: edge.id, from: edge.from, to: edge.to, label: edge.label ?? "",
        ...(original ? { originalId: original.id, originalLabel: original.label ?? "" } : {}) };
    })
  };
}

function isGraphOverlay(value: unknown): value is GraphOverlay {
  return overlaySchema.safeParse(value).success;
}

function graphSvg(graph: GraphOverlay): string {
  const width = Math.max(960, ...graph.nodes.map((node) => node.x + 192));
  const height = Math.max(540, ...graph.nodes.map((node) => node.y + 104));
  return createSafeSvgScene({
    width, height,
    description: graph.nodes.map((node) => node.label).join(", "),
    nodes: graph.nodes.map((node) => ({ ...node, width: 144, height: 76 })),
    edges: graph.edges.map((edge) => ({ ...edge, factual: Boolean(edge.originalId && (edge.originalLabel === undefined || edge.originalLabel === edge.label)) }))
  }).svg;
}

function makeId(prefix: string, ids: readonly string[]) {
  let index = 1;
  while (ids.includes(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

export function SemanticGraphRenderer({ rendered, artifactId }: { rendered: SemanticGraphRenderResult; artifactId?: string }): JSX.Element {
  const initial = useMemo(() => initialOverlay(rendered), [rendered]);
  const overlay = useVisualizationOverlay(artifactId, initial, isGraphOverlay);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [from, setFrom] = useState(initial.nodes[0]?.id ?? "");
  const [to, setTo] = useState(initial.nodes[1]?.id ?? initial.nodes[0]?.id ?? "");
  const [edgeLabel, setEdgeLabel] = useState("");
  const [draft, setDraft] = useState<GraphOverlay | null>(null);
  const dragDraft = useRef<GraphOverlay | null>(null);
  const [nodeLabelDraft, setNodeLabelDraft] = useState<string | null>(null);
  const drag = useRef<{ id: string; pointerId: number; x: number; y: number; origin: GraphOverlay } | null>(null);
  // Older builds cached the original unit positions even when the reader made no edits.
  const restored = useMemo(() => {
    const saved = overlay.value;
    if (saved.nodes.length < 2 || saved.nodes.some(node => node.x > 1 || node.y > 1)) return saved;
    const positions = new Map(initial.nodes.map(node => [node.id, node]));
    return { ...saved, nodes: saved.nodes.map(node => {
      const position = positions.get(node.id);
      return position ? { ...node, x: position.x, y: position.y } : node;
    }) };
  }, [initial, overlay.value]);
  const graph = draft ?? restored;
  const selected = graph.nodes.find((node) => node.id === selectedObjectId);
  const selectedEdge = graph.edges.find((edge) => edge.id === selectedEdgeId);
  const svg = useMemo(() => graphSvg(graph), [graph]);
  const summary = graph.nodes.map((node) => node.label).join(", ");
  const updateNode = (id: string, patch: Partial<GraphOverlay["nodes"][number]>) => {
    const next = { ...graph, nodes: graph.nodes.map((node) => node.id === id ? { ...node, ...patch } : node) };
    if (isGraphOverlay(next)) overlay.update(next);
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = (event.target as Element).closest<SVGGElement>("g[data-object-id]");
    const id = target?.dataset.objectId;
    if (!id || event.button !== 0) return;
    event.preventDefault();
    const svgElement = event.currentTarget.querySelector("svg");
    const box = svgElement?.getBoundingClientRect();
    if (!box?.width || !box.height) return;
    drag.current = { id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, origin: graph };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setSelectedEdgeId(null);
    setSelectedObjectId(id);
    setNodeLabelDraft(null);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const svgElement = event.currentTarget.querySelector("svg");
    const box = svgElement?.getBoundingClientRect();
    const viewBox = svgElement?.viewBox.baseVal;
    if (!box?.width || !box.height || !viewBox) return;
    const dx = (event.clientX - current.x) * viewBox.width / box.width;
    const dy = (event.clientY - current.y) * viewBox.height / box.height;
    const next = { ...current.origin, nodes: current.origin.nodes.map((node) => node.id === current.id
      ? { ...node, x: Math.max(0, Math.min(149808, node.x + dx)), y: Math.max(30, Math.min(149896, node.y + dy)) }
      : node) };
    dragDraft.current = next;
    setDraft(next);
  };
  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (dragDraft.current && isGraphOverlay(dragDraft.current)) overlay.update(dragDraft.current);
    dragDraft.current = null;
    setDraft(null);
  };
  return (
    <section aria-label={summary} className="visualization-semantic-graph" data-testid="semantic-graph-renderer">
      <div className="visualization-semantic-graph__toolbar">
        <Button size="small" onClick={() => {
          const id = makeId("node", graph.nodes.map((node) => node.id));
          overlay.update({ ...graph, nodes: [...graph.nodes, { id, label: "新节点", description: "", x: 48, y: 48 }] });
          setSelectedObjectId(id); setNodeLabelDraft(null);
          setSelectedEdgeId(null);
        }} disabled={graph.nodes.length >= 512}>添加节点</Button>
        <Button size="small" onClick={overlay.undo} disabled={!overlay.canUndo}>撤销</Button>
        <Button size="small" onClick={overlay.redo} disabled={!overlay.canRedo}>重做</Button>
        {overlay.saveFailed ? <span role="alert">本地保存失败，请检查存储空间。</span> : null}
      </div>
      <div aria-label={summary} className="visualization-semantic-graph__svg" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} dangerouslySetInnerHTML={{ __html: svg }} />
      <div aria-label="语义图对象" className="visualization-semantic-graph__objects">
        {graph.nodes.map((node) => (
          <Button appearance={selectedObjectId === node.id ? "primary" : "subtle"} aria-pressed={selectedObjectId === node.id} data-object-id={node.id} key={node.id} onClick={() => { setSelectedObjectId(node.id); setSelectedEdgeId(null); setNodeLabelDraft(null); }} size="small">{node.label}</Button>
        ))}
      </div>
      {selected ? <div className="visualization-semantic-graph__editor">
        {!selected.originalId || selected.originalLabel !== selected.label || selected.description !== (rendered.spec.nodes.find((node) => node.id === selected.originalId)?.description ?? "")
          ? <span>用户编辑</span> : null}
        <label>节点标题<Input aria-label="节点标题" value={nodeLabelDraft ?? selected.label} maxLength={500} onChange={(_, data) => { setNodeLabelDraft(data.value); if (data.value.trim()) updateNode(selected.id, { label: data.value }); }} onBlur={() => setNodeLabelDraft(null)} /></label>
        <label>节点内容<Textarea aria-label="节点内容" value={selected.description} maxLength={4000} onChange={(_, data) => updateNode(selected.id, { description: data.value })} /></label>
        <label>横坐标<Input aria-label="横坐标" type="number" value={String(Math.round(selected.x))} onChange={(_, data) => { if (data.value !== "" && Number.isFinite(Number(data.value))) updateNode(selected.id, { x: Math.max(0, Math.min(149808, Number(data.value))) }); }} /></label>
        <label>纵坐标<Input aria-label="纵坐标" type="number" value={String(Math.round(selected.y))} onChange={(_, data) => { if (data.value !== "" && Number.isFinite(Number(data.value))) updateNode(selected.id, { y: Math.max(0, Math.min(149896, Number(data.value))) }); }} /></label>
        <Button size="small" onClick={() => { overlay.update({ nodes: graph.nodes.filter((node) => node.id !== selected.id), edges: graph.edges.filter((edge) => edge.from !== selected.id && edge.to !== selected.id) }); setSelectedObjectId(null); }}>删除节点</Button>
      </div> : null}
      <details className="visualization-semantic-graph__connections">
        <summary>连接</summary>
        <div className="visualization-semantic-graph__editor">
          <label>起点<Select aria-label="连接起点" value={from} onChange={(_, data) => setFrom(data.value)}>{graph.nodes.map((node) => <option key={node.id} value={node.id}>{node.label}</option>)}</Select></label>
          <label>终点<Select aria-label="连接终点" value={to} onChange={(_, data) => setTo(data.value)}>{graph.nodes.map((node) => <option key={node.id} value={node.id}>{node.label}</option>)}</Select></label>
          <label>连接标签<Input aria-label="连接标签" value={edgeLabel} maxLength={500} onChange={(_, data) => setEdgeLabel(data.value)} /></label>
          <Button size="small" disabled={!graph.nodes.some((node) => node.id === from) || !graph.nodes.some((node) => node.id === to) || graph.edges.length >= 1024} onClick={() => {
            const id = makeId("edge", graph.edges.map((edge) => edge.id));
            overlay.update({ ...graph, edges: [...graph.edges, { id, from, to, label: edgeLabel }] });
            setEdgeLabel(""); setSelectedObjectId(null); setSelectedEdgeId(id);
          }}>添加连接</Button>
        </div>
        <div className="visualization-semantic-graph__objects">{graph.edges.map((edge) => <Button key={edge.id} appearance={selectedEdgeId === edge.id ? "primary" : "subtle"} size="small" onClick={() => { setSelectedEdgeId(edge.id); setSelectedObjectId(null); }}>{graph.nodes.find((node) => node.id === edge.from)?.label} → {graph.nodes.find((node) => node.id === edge.to)?.label}{edge.label ? ` · ${edge.label}` : ""}</Button>)}</div>
        {selectedEdge ? <div className="visualization-semantic-graph__editor">
          {!selectedEdge.originalId || selectedEdge.originalLabel !== selectedEdge.label ? <span>用户编辑</span> : null}
          <label>连接标签<Input aria-label="编辑连接标签" value={selectedEdge.label} maxLength={500} onChange={(_, data) => overlay.update({ ...graph, edges: graph.edges.map((edge) => edge.id === selectedEdge.id ? { ...edge, label: data.value } : edge) })} /></label>
          <Button size="small" onClick={() => { overlay.update({ ...graph, edges: graph.edges.filter((edge) => edge.id !== selectedEdge.id) }); setSelectedEdgeId(null); }}>删除连接</Button>
        </div> : null}
      </details>
      <details><summary>阅读顺序与依据</summary><ol aria-label="语义图阅读顺序">{graph.nodes.map((node) => <li key={node.id}>{node.label}</li>)}</ol><p>{rendered.accessibility.summary}</p></details>
    </section>
  );
}

export const semanticGraphVisualizationRenderer = {
  id: "semantic-graph-svg",
  modality: "semantic_graph",
  render(artifact: VisualizationArtifactV1) {
    if (artifact.spec.modality !== "semantic_graph") throw new Error("semantic_graph_artifact_invalid");
    return <SemanticGraphRenderer key={artifact.artifactId} artifactId={artifact.artifactId} rendered={renderSemanticGraph(artifact.spec.payload, { evidenceBindings: artifact.evidenceBindings, semanticObjects: artifact.semanticObjects })} />;
  },
  version: "1.0.0"
} as const;
