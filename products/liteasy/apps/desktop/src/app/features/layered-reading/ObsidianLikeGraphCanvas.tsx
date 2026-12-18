import { Button, Tooltip } from "@fluentui/react-components";
import { FullScreenMaximizeRegular } from "@fluentui/react-icons";
import { Background, Controls, ReactFlow, type Edge, type Node, type NodeChange, type NodeMouseHandler } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation } from "d3-force";
import { useMemo, useState, type ReactNode } from "react";
import type { IntuitionGraphDocument, IntuitionGraphNode } from "../intuition-graph/intuitionGraph.types";
import { projectIntuitionGraph } from "./graphProjection";
import type { GraphViewState, GraphRadius, SemanticLevelPreference } from "./layeredReading.types";

type GraphCanvasProps = {
  graph: IntuitionGraphDocument;
  view: GraphViewState;
  onViewChange: (next: GraphViewState) => void;
  renderEvidence?: (ids: readonly string[]) => ReactNode;
  onExpand?: (nodeId: string) => void;
  onOpenInTab?: () => void;
};

type LayoutNode = { id: string; x: number; y: number };

function layout(nodes: IntuitionGraphNode[], edges: { sourceNodeId: string; targetNodeId: string }[]) {
  const points: LayoutNode[] = nodes.map((node, index) => {
    const angle = (index / Math.max(nodes.length, 1)) * Math.PI * 2;
    return { id: node.id, x: 280 + Math.cos(angle) * 160, y: 190 + Math.sin(angle) * 120 };
  });
  forceSimulation(points)
    .force("charge", forceManyBody().strength(-1400))
    .force("center", forceCenter(280, 190))
    .force("collide", forceCollide(145).iterations(3))
    .force("link", forceLink<LayoutNode, { source: string; target: string }>(edges.map((edge) => ({ source: edge.sourceNodeId, target: edge.targetNodeId }))).id((node) => node.id).distance(260).strength(0.5))
    .stop()
    .tick(180);
  return new Map(points.map((point) => [point.id, point]));
}

function nodeLabel(node: IntuitionGraphNode) {
  return node.status === "complete" ? node.label : `${node.label} · 待展开`;
}

export function ObsidianLikeGraphCanvas(props: GraphCanvasProps) {
  return <GraphCanvas key={props.graph.id} {...props} />;
}

function GraphCanvas({ graph, view, onViewChange, onExpand, onOpenInTab, renderEvidence }: GraphCanvasProps) {
  const [hoveredNodeId, setHoveredNodeId] = useState<string>();
  const projection = useMemo(() => projectIntuitionGraph(graph, view), [graph, view]);
  const positions = useMemo(() => layout(projection.nodes, projection.edges), [projection.edges, projection.nodes]);
  const neighborhood = useMemo(() => {
    if (!hoveredNodeId || !projection.nodes.some(node => node.id === hoveredNodeId)) return new Set<string>();
    return new Set([hoveredNodeId, ...projection.edges.flatMap((edge) => edge.sourceNodeId === hoveredNodeId ? [edge.targetNodeId] : edge.targetNodeId === hoveredNodeId ? [edge.sourceNodeId] : [])]);
  }, [hoveredNodeId, projection.edges, projection.nodes]);
  // React Flow needs its measured sizes back when controlled nodes are recreated
  // on hover or focus. Otherwise nodes can stay hidden after the first render.
  const [geometry, setGeometry] = useState(new Map<string, Partial<Pick<Node, "measured" | "position">>>());
  function updateGeometry(changes: NodeChange[]) {
    setGeometry(previous => {
      const next = new Map(previous);
      for (const change of changes) {
        if (change.type === "dimensions" && change.dimensions) {
          next.set(change.id, { ...next.get(change.id), measured: change.dimensions });
        } else if (change.type === "position" && change.position) {
          next.set(change.id, { ...next.get(change.id), position: change.position });
        }
      }
      return next;
    });
  }
  const nodes: Node[] = projection.nodes.map((node) => {
    const point = positions.get(node.id) ?? { x: 0, y: 0 };
    const focused = node.id === projection.focusNodeId;
    const faded = neighborhood.size > 0 && !neighborhood.has(node.id);
    return {
      data: { label: nodeLabel(node).length > 100 ? `${nodeLabel(node).slice(0, 100)}…` : nodeLabel(node) }, id: node.id, position: { x: point.x, y: point.y },
      ...geometry.get(node.id),
      style: {
        background: node.status === "stub" ? "#e8eef6" : node.kind === "intuition" ? "#e7d9ff" : node.kind === "limitation" ? "#ffe5df" : "#d9f2ec",
        border: focused ? "3px solid #125d71" : "1px solid #5c7180", borderRadius: 8, color: "#173844",
        fontSize: 13, width: 220, whiteSpace: "normal", overflowWrap: "anywhere", opacity: faded ? 0.22 : 1, padding: "10px 14px", transition: "opacity 120ms ease"
      }
    };
  });
  const edges: Edge[] = projection.edges.map((edge) => ({
    id: edge.id, source: edge.sourceNodeId, target: edge.targetNodeId,
    animated: edge.kind === "expands", label: edge.label,
    style: { opacity: !neighborhood.size || neighborhood.has(edge.sourceNodeId) && neighborhood.has(edge.targetNodeId) ? 0.78 : 0.12, stroke: "#78909c" }
  }));
  const focus = projection.nodes.find((node) => node.id === projection.focusNodeId);
  const changeLevel = (semanticLevel: SemanticLevelPreference) => onViewChange({ ...view, semanticLevel });
  const onNodeClick: NodeMouseHandler = (_, node) => onViewChange({ ...view, focusNodeId: node.id });

  return (
    <section className="layered-graph" aria-label="论文认知图">
      <header className="layered-graph-toolbar">
        <div className="layered-graph-control">
          <span>内容</span>
          {(["auto", 0, 1, 2, 3, 4] as SemanticLevelPreference[]).map(level => (
            <Button size="small" aria-pressed={view.semanticLevel === level} className={view.semanticLevel === level ? "active" : ""}
              key={String(level)} onClick={() => changeLevel(level)}>{level === "auto" ? "自动" : `L${level}`}</Button>
          ))}
        </div>
        <div className="layered-graph-control">
          <span>邻域</span>
          {([1, 2, 3] as GraphRadius[]).map(radius => (
            <Button size="small" aria-pressed={view.graphRadius === radius} className={view.graphRadius === radius ? "active" : ""}
              key={radius} onClick={() => onViewChange({ ...view, graphRadius: radius })}>{radius} 跳</Button>
          ))}
        </div>
        {onOpenInTab ? <Tooltip content="在独立标签页放大查看" relationship="label"><Button appearance="subtle" aria-label="放大查看认知图" icon={<FullScreenMaximizeRegular />} onClick={onOpenInTab} size="small" /></Tooltip> : null}
      </header>
      <div className="layered-graph-content">
        <div className="layered-graph-canvas">
          <ReactFlow onNodesChange={updateGeometry} nodesConnectable={false} edges={edges} fitView nodes={nodes} onNodeClick={onNodeClick} onNodeMouseEnter={(_, node) => setHoveredNodeId(node.id)} onNodeMouseLeave={() => setHoveredNodeId(undefined)} proOptions={{ hideAttribution: true }}>
            <Background gap={18} size={1} /><Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <aside className="layered-graph-detail" aria-live="polite">
          {focus ? <><strong>{nodeLabel(focus)}</strong>{focus.status === "complete" ? <>{focus.summary !== focus.label && <p>{focus.summary}</p>}<small>L{focus.baseLevel} · {focus.evidenceIds.length} 条证据</small>{renderEvidence?.(focus.evidenceIds)}</> : <p>这是尚未生成详细解释的入口节点。</p>}{focus.expandable && onExpand ? <button onClick={() => onExpand(focus.id)} type="button">深入一层</button> : null}</> : <p>选择一个节点查看详情。</p>}
        </aside>
      </div>
      <ul className="layered-graph-accessible-list" aria-label="论文认知图节点列表">
        {projection.nodes.map((node) => <li key={node.id}><button onClick={() => onViewChange({ ...view, focusNodeId: node.id })} type="button">{nodeLabel(node)}</button>{node.status === "complete" ? <span>{node.summary}</span> : null}</li>)}
      </ul>
    </section>
  );
}
