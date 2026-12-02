import { beginAiOperation } from "../ai-diagnostics/aiDiagnostics";
import { useEffect, useState } from "react";
import { Button } from "@fluentui/react-components";
import type { VisualizationArtifactV1 } from "./visualizationArtifact.types";
import { createGeneratedObjectTarget } from "../thin-reading/thinReadingDeepDiveTarget";
import type { DeepDiveTargetV1 } from "./visualizationArtifact.types";
import { loadVisualizationRenderer, type VisualizationRenderer } from "./visualizationRendererRegistry";

export function VisualizationArtifactHost({
  artifact,
  onDeepDiveTarget
}: {
  artifact: VisualizationArtifactV1;
  onDeepDiveTarget?: (target: DeepDiveTargetV1) => void;
}) {
  const [renderer, setRenderer] = useState<VisualizationRenderer | null>(null);

  useEffect(() => {
    let active = true;
    const operation = beginAiOperation("visualization", "visualization");
    const attempt = operation.start();
    setRenderer(null);
    void loadVisualizationRenderer(artifact.implementation.rendererId)
      .then((loaded) => {
        if (active) setRenderer(loaded);
      })
      .catch((error: unknown) => {
        if (active) operation.failure(attempt, error, undefined, "render");
      });
    return () => {
      active = false;
    };
  }, [artifact.artifactId, artifact.implementation.rendererId]);

  let rendered: unknown = null;
  let renderFailed = false;
  if (renderer?.render) {
    try {
      rendered = renderer.render(artifact);
    } catch {
      renderFailed = true;
    }
  }

  useEffect(() => {
    if (!renderFailed) return;
    const operation = beginAiOperation("visualization", "visualization");
    operation.failure(operation.start(), undefined, undefined, "render", "desktop_response_invalid");
  }, [artifact.artifactId, renderFailed]);

  return (
    <div
      aria-label={artifact.accessibility.summary}
      className="visualization-artifact-host"
      data-artifact-id={artifact.artifactId}
      data-testid="visualization-artifact-stage"
    >
      {rendered && typeof rendered !== "string" ? rendered as JSX.Element : null}
      {!rendered ? (
        <div className="visualization-artifact-host__fallback">
          <strong>{artifact.accessibility.summary}</strong>
          <span>{artifact.semanticObjects.length > 0 ? `${artifact.semanticObjects.length} 个可深入对象` : "已简化为可访问摘要"}</span>
        </div>
      ) : null}
      {onDeepDiveTarget && artifact.semanticObjects.some((object) => object.selectable) ? (
        <div aria-label="可深入对象" className="visualization-artifact-host__deep-dive-actions">
          {artifact.semanticObjects.filter((object) => object.selectable).map((object) => (
            <Button key={object.objectId} onClick={() => {
              try {
                onDeepDiveTarget(createGeneratedObjectTarget(artifact, object));
              } catch {
                // Invalid or stale evidence stays non-actionable.
              }
            }}>
              深入 {object.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
