import { Button } from "@fluentui/react-components";
import type { ArtifactType } from "../artifacts/artifact.types";
import { getGenerationCapability } from "../ai-workbench/generationCapabilities";
import { requestedArtifactType } from "../artifacts/artifactInvocation";

export type GenerationConfirmationCardProps = {
  type: ArtifactType;
  sources: readonly string[];
  requirements?: string;
  input?: string;
  onAdjust?(): void;
  onCancel(): void;
  onConfirm(): void;
};

export function GenerationConfirmationCard({ type, sources, requirements, input, onAdjust, onCancel, onConfirm }: GenerationConfirmationCardProps) {
  const capability = getGenerationCapability(type);
  if (!capability) return null;
  const displayRequirement = requirements?.trim() && requestedArtifactType(requirements) !== type ? requirements.trim() : "";
  return <section className="assistant-generation-confirmation" aria-label="生成任务确认">
    <strong>{capability.label}</strong>
    <dl><div><dt>资料</dt><dd>{sources.join("、") || "尚未选择资料"}</dd></div>
      <div><dt>范围</dt><dd>所选资料与选区</dd></div>
      <div><dt>规模</dt><dd>{capability.defaultScale}</dd></div>
      {displayRequirement ? <div><dt>要求</dt><dd>{displayRequirement}</dd></div> : null}
      {input && input.trim() !== requirements?.trim() ? <div><dt>原请求</dt><dd>{input.trim()}</dd></div> : null}</dl>
    {sources.length < capability.minimumSources ? <p role="alert">请使用 @ 添加至少 {capability.minimumSources} 份资料。</p> : null}
    <div className="assistant-generation-confirmation-actions">
      <Button appearance="subtle" onClick={onCancel}>取消</Button>
      {onAdjust ? <Button appearance="subtle" onClick={onAdjust}>调整设置</Button> : null}
      <Button appearance="primary" disabled={sources.length < capability.minimumSources} onClick={onConfirm}>{capability.label}</Button>
    </div>
  </section>;
}
