import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { EvidenceBindingV1, SemanticGraphSpecV1 } from "../app/features/visualization/visualizationArtifact.types";
import { SemanticGraphRenderer, renderSemanticGraph } from "../app/features/visualization/renderers/semanticGraphRenderer";

const validFlowchartFixture = {
  subtype: "flowchart",
  nodes: [
    { id: "start", label: "输入", kind: "step", objectPath: ["start"], evidenceClaimIds: ["claim-1"] },
    { id: "end", label: "输出", kind: "step", objectPath: ["end"], evidenceClaimIds: ["claim-1"] }
  ],
  edges: [{ id: "edge-1", from: "start", to: "end", kind: "precedes", evidenceClaimIds: ["claim-1"] }],
  groups: [],
  hierarchy: [],
  timeOrder: [],
  claims: [{ id: "claim-1", text: "输入先于输出", evidenceIds: ["evidence-1"] }]
} as const satisfies SemanticGraphSpecV1;

const evidenceBindings: EvidenceBindingV1[] = [{
  claimId: "claim-1",
  confidence: "direct",
  evidenceIds: ["evidence-1"]
}];

describe("renderSemanticGraph", () => {
  test("unit coordinates use the graph layout instead of overlapping at the origin", () => {
    const nodes = validFlowchartFixture.nodes.map((node, index) => ({ ...node, position: { x: index * 0.5, y: 0.4 } }));
    const rendered = renderSemanticGraph({ ...validFlowchartFixture, nodes }, { evidenceBindings, semanticObjects: [] });
    const storageKey = `liteasy.visualization.overlay.v1:${JSON.stringify(["device", "old-unit-graph"])}`;
    const view = render(<SemanticGraphRenderer artifactId="old-unit-graph" rendered={rendered} />);
    view.unmount();
    const cached = JSON.parse(localStorage.getItem(storageKey)!);
    cached.value.nodes.forEach((node: { x: number; y: number }) => { node.x = 0.4; node.y = 0.3; });
    cached.value.nodes[0].label = "编辑后的输入";
    localStorage.setItem(storageKey, JSON.stringify(cached));
    const { container } = render(<SemanticGraphRenderer artifactId="old-unit-graph" rendered={rendered} />);
    expect(screen.getByRole("button", { name: "编辑后的输入" })).toBeVisible();
    localStorage.removeItem(storageKey);
    const positions = Array.from(container.querySelectorAll("g[data-object-id] rect"), rect => Number(rect.getAttribute("x")));
    expect(Math.abs(positions[0] - positions[1])).toBeGreaterThanOrEqual(144);
  });

  test("a partial projection uses the same names in SVG, buttons and reading order without losing objects", () => {
    const rendered = renderSemanticGraph(validFlowchartFixture, { evidenceBindings, semanticObjects: [{
      objectId: "start", label: "输入资料", kind: "step", objectPath: ["start"], evidenceClaimIds: ["claim-1"], selectable: true
    }] });
    render(<SemanticGraphRenderer rendered={rendered} />);
    expect(screen.getByRole("img", { name: /输入资料, 输出/ })).toBeVisible();
    expect(screen.getByRole("button", { name: "输入资料" })).toHaveAttribute("data-object-id", "start");
    expect(screen.getByRole("button", { name: "输出" })).toHaveAttribute("data-object-id", "end");
    expect(within(screen.getByRole("list", { name: "语义图阅读顺序" })).getAllByRole("listitem").map(item => item.textContent)).toEqual(["输入资料", "输出"]);
  });
  test("renders selectable objects with accessible reading order", () => {
    const artifact = renderSemanticGraph(validFlowchartFixture, { evidenceBindings, semanticObjects: [] });

    expect(artifact.svg).toContain('role="img"');
    expect(artifact.selectableObjectIds).toEqual(["start", "end"]);
    expect(artifact.accessibility.objectReadingOrder).toEqual(["start", "end"]);
    expect(artifact.svg).not.toContain("<script>");
  });

  test("projects the trusted SVG and accessible object buttons", () => {
    const rendered = renderSemanticGraph(validFlowchartFixture, { evidenceBindings, semanticObjects: [] });
    render(<SemanticGraphRenderer rendered={rendered} />);

    expect(screen.getByRole("img", { name: /输入, 输出/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "输入" })).toHaveAttribute("data-object-id", "start");
    expect(screen.getByText("输入先于输出")).toBeInTheDocument();
  });

  test("persists edits separately from the source and restores them with undo and redo", () => {
    const rendered = renderSemanticGraph(validFlowchartFixture, { evidenceBindings, semanticObjects: [] });
    localStorage.clear();
    const view = render(<SemanticGraphRenderer artifactId="graph-edit-test" rendered={rendered} />);
    fireEvent.click(screen.getByRole("button", { name: "输入" }));
    fireEvent.change(screen.getByLabelText("节点标题"), { target: { value: "新标题" } });
    fireEvent.change(screen.getByLabelText("节点内容"), { target: { value: "补充内容" } });
    fireEvent.click(screen.getByRole("button", { name: "添加节点" }));
    fireEvent.change(screen.getByLabelText("连接起点"), { target: { value: "start" } });
    fireEvent.change(screen.getByLabelText("连接终点"), { target: { value: "node-1" } });
    fireEvent.change(screen.getByLabelText("连接标签"), { target: { value: "依赖" } });
    fireEvent.click(screen.getByRole("button", { name: "添加连接" }));
    expect(screen.getByRole("button", { name: "新标题 → 新节点 · 依赖" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(screen.queryByRole("button", { name: "新标题 → 新节点 · 依赖" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重做" }));
    expect(screen.getByRole("button", { name: "新标题 → 新节点 · 依赖" })).toBeInTheDocument();
    expect(validFlowchartFixture.nodes[0].label).toBe("输入");
    view.unmount();
    render(<SemanticGraphRenderer artifactId="graph-edit-test" rendered={rendered} />);
    expect(screen.getByRole("button", { name: "新标题" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "新标题 → 新节点 · 依赖" })).toBeInTheDocument();
    cleanup();
    localStorage.clear();
  });

  test("shows and allows removing hierarchy-only mindmap connections", () => {
    const spec = { ...validFlowchartFixture, subtype: "mindmap" as const, edges: [], hierarchy: [{ parentId: "start", childId: "end" }] };
    render(<SemanticGraphRenderer rendered={renderSemanticGraph(spec, { evidenceBindings, semanticObjects: [] })} />);
    const graph = screen.getByTestId("semantic-graph-renderer").querySelector(".visualization-semantic-graph__svg svg")!;
    expect(graph.querySelectorAll("path")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "输入 → 输出" }));
    fireEvent.click(screen.getByRole("button", { name: "删除连接" }));
    expect(graph.isConnected).toBe(false);
    expect(screen.getByTestId("semantic-graph-renderer").querySelectorAll(".visualization-semantic-graph__svg svg path")).toHaveLength(0);
  });
});
