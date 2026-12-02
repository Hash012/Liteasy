import { useEffect, useState } from "react";
import type { renderFunctionPlot } from "../../desktop/src/app/features/visualization/renderers/functionPlotRenderer";
import type { renderSemanticGraph } from "../../desktop/src/app/features/visualization/renderers/semanticGraphRenderer";
import type { FunctionPlotSpecV1, SemanticGraphSpecV1 } from "../../desktop/src/app/features/visualization/visualizationArtifact.types";

export function VisualizationSamplePreview({ artifact }: { artifact: { modality: string; spec: unknown } }) {
  const [preview, setPreview] = useState<string | null>();
  const graph = artifact.modality === "semantic_graph";
  useEffect(() => {
    let cancelled = false;
    setPreview(undefined);
    const rendered: Promise<ReturnType<typeof renderSemanticGraph> | ReturnType<typeof renderFunctionPlot>> = graph
      ? import("../../desktop/src/app/features/visualization/renderers/semanticGraphRenderer")
        .then(({ renderSemanticGraph }) => renderSemanticGraph(artifact.spec as SemanticGraphSpecV1, {
          evidenceBindings: [], semanticObjects: []
        }))
      : import("../../desktop/src/app/features/visualization/renderers/functionPlotRenderer")
        .then(({ renderFunctionPlot }) => renderFunctionPlot(artifact.spec as FunctionPlotSpecV1));
    void rendered.then(({ svg }) => { if (!cancelled) setPreview(svg); })
      .catch(() => { if (!cancelled) setPreview(null); });
    return () => { cancelled = true; };
  }, [artifact.spec, graph]);
  if (preview === undefined) return <p role="status">正在渲染样例…</p>;
  if (preview === null) return <p>该样例的图形暂不可预览。</p>;
  return <img className="viz-sample-preview" alt={graph ? "验收样例语义图" : "验收样例函数图"}
    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview)}`} />;
}
