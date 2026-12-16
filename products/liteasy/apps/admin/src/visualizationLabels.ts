import type { VisualizationModality } from "./types";

export const diagramNames: Record<VisualizationModality, string> = {
  semantic_graph: "流程图、结构图、概念关系图、思维导图、因果图与时间线", circuit: "电路图", physics_diagram: "物理示意图",
  biology_structure: "生物结构图", geometry_2d: "二维几何", geometry_3d: "三维几何", function_plot: "函数图",
  physics_process: "物理过程", reaction_process: "化学反应", raster_illustration: "科学示意图"
};
