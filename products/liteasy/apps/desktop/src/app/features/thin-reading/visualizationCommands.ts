import type { GeneratedVisualizationModality, SemanticGraphSpecV1 } from "../visualization/visualizationArtifact.types";
import type { VisualizationIntentV1 } from "./thinReading.types";

type ChartChoice = {
  label: string;
  modality?: GeneratedVisualizationModality;
  graphSubtype?: SemanticGraphSpecV1["subtype"];
  purpose?: Exclude<VisualizationIntentV1["purpose"], "compare">;
};

export const chartChoices = {
  visualize_auto: { label: "自动选择" },
  visualize_flow: { label: "流程图", modality: "semantic_graph", graphSubtype: "flowchart", purpose: "show_process" },
  visualize_structure: { label: "结构图", modality: "semantic_graph", graphSubtype: "architecture_diagram", purpose: "explain_structure" },
  visualize_concept: { label: "概念关系图", modality: "semantic_graph", graphSubtype: "concept_graph", purpose: "explain_structure" },
  visualize_image: { label: "科学示意图", modality: "raster_illustration", purpose: "explain_structure" },
  visualize_mindmap: { label: "思维导图", modality: "semantic_graph", graphSubtype: "mindmap", purpose: "explain_structure" },
  visualize_causal: { label: "因果图", modality: "semantic_graph", graphSubtype: "causal_graph", purpose: "explain_structure" },
  visualize_timeline: { label: "时间线", modality: "semantic_graph", graphSubtype: "timeline", purpose: "show_process" },
  visualize_circuit: { label: "电路图", modality: "circuit", purpose: "explain_structure" },
  visualize_physics: { label: "物理示意图", modality: "physics_diagram", purpose: "explain_structure" },
  visualize_process: { label: "物理过程图", modality: "physics_process", purpose: "show_process" },
  visualize_biology: { label: "生物结构图", modality: "biology_structure", purpose: "explain_structure" },
  visualize_geometry2d: { label: "二维几何图", modality: "geometry_2d", purpose: "show_geometry" },
  visualize_geometry3d: { label: "三维几何图", modality: "geometry_3d", purpose: "show_geometry" },
  visualize_plot: { label: "函数图", modality: "function_plot", purpose: "show_geometry" },
  visualize_reaction: { label: "化学反应过程图", modality: "reaction_process", purpose: "show_process" }
} as const satisfies Record<string, ChartChoice>;

export type ChartCommand = keyof typeof chartChoices;
export function isChartCommand(command: unknown): command is ChartCommand {
  return typeof command === "string" && Object.hasOwn(chartChoices, command);
}
export function chartChoice(command: ChartCommand): ChartChoice {
  return chartChoices[command];
}
