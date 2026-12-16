import { beginAiOperation } from "../ai-diagnostics/aiDiagnostics";
import { useEffect, useRef, useState } from "react";
import { Button, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip } from "@fluentui/react-components";
import { MoreHorizontalRegular } from "@fluentui/react-icons";
import type { VisualizationArtifactV1 } from "./visualizationArtifact.types";
import { createGeneratedObjectTarget } from "../thin-reading/thinReadingDeepDiveTarget";
import type { DeepDiveTargetV1 } from "./visualizationArtifact.types";
import { loadVisualizationRenderer, type VisualizationRenderer } from "./visualizationRendererRegistry";
import { exportSvg, exportSvgPng } from "./visualizationExport";

export type VisualizationFeedbackAction = "helpful" | "incorrect_content" | "incorrect_relationship" | "display_issue" | "not_grounded";

export function VisualizationArtifactHost({
  artifact,
  onDeepDiveTarget,
  onFeedback,
  onRegenerate
}: {
  artifact: VisualizationArtifactV1;
  onDeepDiveTarget?: (target: DeepDiveTargetV1) => void;
  onFeedback?: (input: { artifact: VisualizationArtifactV1; action: VisualizationFeedbackAction }) => void | Promise<void>;
  onRegenerate?: (artifact: VisualizationArtifactV1) => void;
}) {
  const [renderer, setRenderer] = useState<VisualizationRenderer | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackFailed, setFeedbackFailed] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const professional = artifact.modality !== "semantic_graph" && artifact.modality !== "source_figure" && artifact.modality !== "raster_illustration";
  const [ParameterEditor, setParameterEditor] = useState<typeof import("./ProfessionalVisualizationEditor").ProfessionalVisualizationEditor | null>(null);
  const exportGraph = (format: "svg" | "png") => {
    const svg = stage.current?.querySelector<SVGSVGElement>("svg");
    if (!svg) { setExportFailed(true); return; }
    setExportFailed(false);
    if (format === "svg") exportSvg(svg, `liteasy-${artifact.artifactId}`);
    else void exportSvgPng(svg, `liteasy-${artifact.artifactId}`).catch(() => setExportFailed(true));
  };
  async function sendFeedback(action: VisualizationFeedbackAction) {
    if (!onFeedback || feedback) return;
    setFeedbackFailed(false);
    setFeedback("正在提交");
    try {
      await onFeedback({ artifact, action });
      setFeedback("反馈已提交");
    } catch {
      setFeedback(null);
      setFeedbackFailed(true);
    }
  }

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

  useEffect(() => {
    if (!professional) return;
    let active = true;
    void import("./ProfessionalVisualizationEditor").then((module) => {
      if (active) setParameterEditor(() => module.ProfessionalVisualizationEditor);
    });
    return () => { active = false; };
  }, [professional]);

  let rendered: unknown = null;
  let renderFailed = false;
  if (renderer?.render && !professional) {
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
      <header className="visualization-artifact-host__toolbar">
        <strong>{artifact.modality === "semantic_graph" ? "可编辑矢量图" : artifact.modality === "raster_illustration" ? "科学位图" : "专业图形"}</strong>
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <Tooltip content="图解选项" relationship="label">
              <Button aria-label="图解选项" appearance="subtle" icon={<MoreHorizontalRegular />} size="small" />
            </Tooltip>
          </MenuTrigger>
          <MenuPopover><MenuList>
            <MenuItem onClick={() => onRegenerate?.(artifact)} disabled={!onRegenerate}>重新生成</MenuItem>
            {artifact.modality !== "raster_illustration" && artifact.modality !== "source_figure" ? <>
              <MenuItem onClick={() => exportGraph("svg")}>导出 SVG</MenuItem>
              <MenuItem onClick={() => exportGraph("png")}>导出 PNG</MenuItem>
            </> : null}
          </MenuList></MenuPopover>
        </Menu>
      </header>
      {exportFailed ? <span role="alert">导出失败，请重试。</span> : null}
      <div ref={stage}>
        {professional && renderer && ParameterEditor ? <ParameterEditor key={artifact.artifactId} artifact={artifact} renderer={renderer} /> : rendered && typeof rendered !== "string" ? rendered as JSX.Element : null}
      </div>
      {!rendered && !(professional && renderer && ParameterEditor) ? (
        <div className="visualization-artifact-host__fallback">
          <strong>{artifact.accessibility.summary}</strong>
          <span>{artifact.semanticObjects.length > 0 ? `${artifact.semanticObjects.length} 个可深入对象` : "已简化为可访问摘要"}</span>
        </div>
      ) : null}
      <footer className="visualization-artifact-host__feedback">
        <details>
          <summary>查看依据</summary>
          {artifact.evidenceBindings.length ? <ul>{Array.from(new Set(artifact.evidenceBindings.flatMap((binding) => binding.evidenceIds))).map((id) => <li key={id}>{id}</li>)}</ul> : <p>此图解没有关联原文依据。</p>}
        </details>
        {onFeedback ? <>
          <Button appearance="subtle" size="small" disabled={Boolean(feedback)} onClick={() => {
            void sendFeedback("helpful");
          }}>有帮助</Button>
          <Menu>
            <MenuTrigger disableButtonEnhancement><Button appearance="subtle" size="small" disabled={Boolean(feedback)}>反馈</Button></MenuTrigger>
            <MenuPopover><MenuList>
              {([["incorrect_content", "内容有误"], ["incorrect_relationship", "图形关系不正确"], ["display_issue", "显示异常"], ["not_grounded", "与原文不符"]] as const).map(([action, label]) => <MenuItem key={action} onClick={() => {
                void sendFeedback(action);
              }}>{label}</MenuItem>)}
            </MenuList></MenuPopover>
          </Menu>
          {feedbackFailed ? <span role="alert">未能提交反馈，请检查账号和连接后重试。</span> : null}
          {feedback ? <span role="status">{feedback}</span> : null}
        </> : null}
      </footer>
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
              深入原始对象 {object.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
