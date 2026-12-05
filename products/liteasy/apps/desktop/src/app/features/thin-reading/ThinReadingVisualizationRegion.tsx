import type { ThinReadingVisualizationOmissionReason, ThinReadingVisualizationStatus } from "../artifacts/artifact.types";
import type { VisualizationArtifactV1 } from "../visualization/visualizationArtifact.types";
import type { DeepDiveTargetV1 } from "../visualization/visualizationArtifact.types";
import { VisualizationArtifactHost } from "../visualization/VisualizationArtifactHost";

type ThinReadingVisualizationRegionProps = {
  artifacts: readonly VisualizationArtifactV1[];
  explicit?: boolean;
  onDeepDiveTarget?: (target: DeepDiveTargetV1) => void;
  status?: ThinReadingVisualizationStatus;
};

const omissionCopy: Record<ThinReadingVisualizationOmissionReason, string> = {
  capability_unavailable: "当前账号未开通可视化。",
  explicit_request_unavailable: "当前账号未开通手动生成。",
  generation_failed: "本次可视化生成失败，可再次选择同一段文字重试。",
  intent_unavailable: "这段内容缺少适合绘图的原文证据，可选择包含明确步骤或关系的段落。",
  modality_unavailable: "这种图目前不可用。",
  preference_disabled: "请开启多模态后重试。",
  quota_unavailable: "云端模型每日额度不足。",
  result_invalid: "可视化未通过校验，可再次选择同一段文字重试。",
  service_unavailable: "可视化服务暂不可用。",
  source_unavailable: "无法核对来源 PDF 和当前摘录。请确认原文件可打开，并重新选择一段可提取的正文。",
  stale_request: "本次可视化已中止，可再次选择同一段文字重试。"
};

function statusCopy(status: ThinReadingVisualizationStatus | undefined, explicit: boolean) {
  if (status?.status === "planning") return "正在判断原文是否适合出图";
  if (status?.status === "generating") return "生成中";
  if (explicit && status?.status === "omitted") {
    return omissionCopy[status.reasonCode];
  }
  return explicit || status?.status === "ready" ? "未生成" : undefined;
}

export function ThinReadingVisualizationRegion({ artifacts, explicit = false, onDeepDiveTarget, status }: ThinReadingVisualizationRegionProps) {
  const copy = statusCopy(status, explicit);
  if (!artifacts.length && !copy) return null;
  return (
    <section aria-label="生成可视化" className="thin-reading__visualizations" data-testid="thin-reading-visuals">
      {artifacts.length > 0 ? artifacts.map((artifact) => (
        <VisualizationArtifactHost artifact={artifact} key={artifact.artifactId} onDeepDiveTarget={onDeepDiveTarget} />
      )) : (
        <div className="thin-reading__visualizations-empty" role="status">{copy}</div>
      )}
    </section>
  );
}
