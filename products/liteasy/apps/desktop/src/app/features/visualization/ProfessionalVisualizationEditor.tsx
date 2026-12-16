import { Button, Input } from "@fluentui/react-components";
import { useMemo, useRef, useState } from "react";
import { validateBiologyStructure } from "./kernels/biologyStructureKernel";
import { validateCircuit } from "./kernels/circuitKernel";
import { sampleFunctionPlot } from "./kernels/functionPlotKernel";
import { solveGeometry2D } from "./kernels/geometry2dKernel";
import { solveGeometry3D } from "./kernels/geometry3dKernel";
import { validatePhysicsDiagram } from "./kernels/physicsDiagramKernel";
import { simulatePhysicsProcess } from "./kernels/physicsProcessKernel";
import { validateReactionProcess } from "./kernels/reactionProcessKernel";
import { parseVisualizationArtifact } from "./visualizationArtifact.schema";
import type { VisualizationArtifactV1, VisualizationSpecV1 } from "./visualizationArtifact.types";
import { useVisualizationOverlay } from "./visualizationOverlay";
import type { VisualizationRenderer } from "./visualizationRendererRegistry";

type EditableSpec = Exclude<VisualizationSpecV1, { modality: "semantic_graph" | "source_figure" | "raster_illustration" }>;
type Field = { path: (string | number)[]; value: string | number; label: string };

const textFields = new Set(["label", "text", "expression", "formula", "state", "unit", "xLabel", "yLabel", "direction"]);
const protectedFields = new Set(["id", "kind", "objectId", "nodeId", "speciesId", "structureId", "parentId", "from", "to", "fromSpeciesId", "toSpeciesId", "stepId", "ontologyId", "ontologyVersion", "evidenceClaimIds", "evidenceBindings", "memberIds", "objectIds", "seed"]);
const pageSize = 40;

function fieldsFor(value: unknown, path: (string | number)[] = []): Field[] {
  if (typeof value === "number") return [{ path, value, label: fieldLabel(path) }];
  if (typeof value === "string") {
    const name = path[path.length - 1];
    const insideData = path.includes("data") || path.includes("initialState");
    return typeof name === "string" && (textFields.has(name) || insideData)
      ? [{ path, value, label: fieldLabel(path) }]
      : [];
  }
  if (Array.isArray(value)) return value.flatMap((item, index) => fieldsFor(item, [...path, index]));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([name, item]) => protectedFields.has(name) ? [] : fieldsFor(item, [...path, name]));
}

function fieldLabel(path: (string | number)[]): string {
  const names: Record<string, string> = {
    annotations: "注释", atomMap: "原子映射", auxiliaryCurves: "辅助曲线", axes: "坐标轴", camera: "相机", coefficient: "系数",
    components: "元件", composition: "画布", conditions: "条件", connections: "连接", constraints: "约束", data: "数据",
    direction: "方向", domain: "定义域", duration: "时长", equations: "方程", errorTolerance: "误差容限", events: "事件",
    expression: "表达式", faces: "面", formula: "化学式", frameRate: "帧率", initialState: "初始状态", invariants: "不变量",
    keyPoints: "关键点", label: "名称", magnitude: "大小", max: "最大值", maxDistance: "最大距离", min: "最小值",
    minDistance: "最小距离", objects: "对象", parameters: "参数", plane: "平面", position: "位置", products: "生成物",
    rays: "射线", reactants: "反应物", regions: "区域", sections: "截面", species: "物种", state: "状态", steps: "步骤",
    structures: "结构", target: "目标", text: "文字", time: "时间", unit: "单位", value: "数值", vectors: "向量",
    vertices: "顶点", viewport: "视口", xLabel: "横轴名称", yLabel: "纵轴名称"
  };
  return path.map((part) => typeof part === "number" ? String(part + 1) : names[part] ?? part).join(" / ");
}

function applyField(target: unknown, field: Field, input: string): void {
  let current = target as Record<string | number, unknown>;
  for (const part of field.path.slice(0, -1)) current = current[part] as Record<string | number, unknown>;
  const value = typeof field.value === "number" ? Number(input) : input;
  if (typeof field.value === "number" && (!input.trim() || !Number.isFinite(value))) throw new Error("请输入有效数值");
  current[field.path[field.path.length - 1]] = value;
}

function validateProfessionalSpec(artifact: VisualizationArtifactV1, spec: EditableSpec): void {
  parseVisualizationArtifact({ ...artifact, spec });
  switch (spec.modality) {
    case "biology_structure": validateBiologyStructure(spec.payload); break;
    case "circuit":
      if (validateCircuit(spec.payload).invariants.kcl === "fail") throw new Error("circuit_kcl_failed");
      break;
    case "function_plot": sampleFunctionPlot(spec.payload); break;
    case "geometry_2d": solveGeometry2D(spec.payload); break;
    case "geometry_3d": solveGeometry3D(spec.payload); break;
    case "physics_diagram": validatePhysicsDiagram(spec.payload); break;
    case "physics_process": simulatePhysicsProcess(spec.payload); break;
    case "reaction_process": validateReactionProcess(spec.payload); break;
  }
}

export function ProfessionalVisualizationEditor({ artifact, renderer }: { artifact: VisualizationArtifactV1; renderer: VisualizationRenderer }) {
  const original = artifact.spec as EditableSpec;
  const isValid = (value: unknown): value is EditableSpec => {
    if (!value || typeof value !== "object" || (value as { modality?: unknown }).modality !== original.modality) return false;
    try {
      validateProfessionalSpec(artifact, value as EditableSpec);
      return true;
    } catch {
      return false;
    }
  };
  const overlay = useVisualizationOverlay(`${artifact.artifactId}:parameters`, original, isValid);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const nextRevision = useRef(1);
  const fields = useMemo(() => fieldsFor(overlay.value.payload), [overlay.value]);
  const pages = Math.max(1, Math.ceil(fields.length / pageSize));
  const apply = () => {
    try {
      const spec = structuredClone(overlay.value);
      for (const field of fields) {
        const key = JSON.stringify(field.path);
        if (Object.hasOwn(draft, key)) applyField(spec.payload, field, draft[key]);
      }
      validateProfessionalSpec(artifact, spec);
      overlay.update(spec);
      setRevision(nextRevision.current++);
      setDraft({});
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "参数校验未通过");
    }
  };
  let rendered: unknown = null;
  try {
    rendered = renderer.render?.({ ...artifact, spec: overlay.value });
  } catch {
    rendered = null;
  }
  return <>
    <div key={revision}>{rendered && typeof rendered !== "string" ? rendered as JSX.Element : null}</div>
    {!rendered ? <p role="alert">图形暂时无法显示。</p> : null}
    <details className="visualization-parameter-editor">
      <summary>编辑专业参数</summary>
      <p>修改后将重新校验图形，原始生成结果和依据会保留。</p>
      {fields.length === 0 ? <p>此图形没有可编辑参数。</p> : <>
        <div className="visualization-parameter-editor__fields">{fields.slice(page * pageSize, (page + 1) * pageSize).map((field) => {
          const key = JSON.stringify(field.path);
          return <label key={key}>{field.label}<Input aria-label={field.label} type={typeof field.value === "number" ? "number" : "text"} value={draft[key] ?? String(field.value)} onChange={(_, data) => setDraft((current) => ({ ...current, [key]: data.value }))} /></label>;
        })}</div>
        {pages > 1 ? <div className="visualization-parameter-editor__actions"><Button size="small" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</Button><span>{page + 1} / {pages}</span><Button size="small" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>下一页</Button></div> : null}
        <div className="visualization-parameter-editor__actions">
          <Button size="small" appearance="primary" disabled={Object.keys(draft).length === 0} onClick={apply}>校验并应用</Button>
          <Button size="small" disabled={!overlay.canUndo} onClick={() => { overlay.undo(); setRevision(nextRevision.current++); setDraft({}); setError(""); }}>撤销</Button>
          <Button size="small" disabled={!overlay.canRedo} onClick={() => { overlay.redo(); setRevision(nextRevision.current++); setDraft({}); setError(""); }}>重做</Button>
        </div>
      </>}
      {error ? <p role="alert">参数未通过校验：{error}</p> : null}
      {overlay.saveFailed ? <p role="alert">本地保存失败，请检查存储空间。</p> : null}
    </details>
  </>;
}
