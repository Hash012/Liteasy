import { beginAiOperation } from "../../ai-diagnostics/aiDiagnostics";
import { Button, Input, Textarea, Tooltip } from "@fluentui/react-components";
import { ArrowResetRegular, ZoomInRegular, ZoomOutRegular } from "@fluentui/react-icons";
import type { JSX, PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from "react";
import { useEffect, useRef, useState } from "react";
import type { RasterIllustrationSpecV1, VisualizationArtifactV1 } from "../visualizationArtifact.types";
import { loadConfiguredRasterAsset, type RasterAssetLoader } from "../rasterAssetClient";
import { validateRasterImage } from "../validators/rasterValidators";
import { useVisualizationOverlay } from "../visualizationOverlay";
import { z } from "zod";
import "./rasterIllustrationRenderer.css";

export type RasterIllustrationRenderResult = {
  selectableObjectIds: readonly string[];
  spec: RasterIllustrationSpecV1;
  summary: string;
  table: readonly { label: string; value: string }[];
};

type RasterViewport = { scale: number; x: number; y: number };
const annotationSchema = z.object({
  description: z.string().max(4000),
  annotations: z.array(z.object({ id: z.string(), text: z.string().min(1).max(500), x: z.number().min(0).max(100), y: z.number().min(0).max(100) }).strict()).max(256)
}).strict().refine((value) => new Set(value.annotations.map((item) => item.id)).size === value.annotations.length);
type RasterAnnotations = z.infer<typeof annotationSchema>;

function isRasterAnnotations(value: unknown): value is RasterAnnotations {
  return annotationSchema.safeParse(value).success;
}

export function renderRasterIllustration(spec: RasterIllustrationSpecV1): RasterIllustrationRenderResult {
  if (spec.evidenceClaimIds.length === 0 || spec.labels.length === 0 || spec.labels.some((label) => label.evidenceClaimIds.length === 0)) {
    throw new Error("raster_evidence_missing");
  }
  const asset = spec.asset;
  if (!asset || asset.assetRef !== `raster:${asset.sha256}` || asset.width !== spec.composition.width ||
    asset.height !== spec.composition.height || asset.mimeType !== "image/png" || asset.byteLength <= 0 ||
    asset.labelVerification.verifiedLabelIds.length !== spec.labels.length ||
    spec.labels.some((label) => !asset.labelVerification.verifiedLabelIds.includes(label.id))) {
    throw new Error("raster_asset_metadata_invalid");
  }
  return {
    selectableObjectIds: spec.labels.map((label) => label.id),
    spec,
    summary: spec.visualSchema,
    table: spec.labels.map((label) => ({ label: label.id, value: label.text }))
  };
}

export function RasterIllustrationRenderer({
  artifactId,
  loadAsset = loadConfiguredRasterAsset,
  rendered
}: {
  artifactId?: string;
  loadAsset?: RasterAssetLoader;
  rendered: RasterIllustrationRenderResult;
}): JSX.Element {
  const [assetUrl, setAssetUrl] = useState<string | null>(null);
  const [runtime, setRuntime] = useState<"error" | "loading" | "ready">("loading");
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<RasterViewport>({ scale: 1, x: 0, y: 0 });
  const annotations = useVisualizationOverlay(artifactId ? `${artifactId}:annotations` : undefined, { description: "", annotations: [] }, isRasterAnnotations);
  const [newAnnotation, setNewAnnotation] = useState("");
  const pointer = useRef<{ id: number; x: number; y: number } | null>(null);
  const asset = rendered.spec.asset!;

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let objectUrl: string | null = null;
    setRuntime("loading");
    setAssetUrl(null);
    const operation = beginAiOperation("visualization", "visualization");
    const attempt = operation.start();
    let phase: "download" | "render" = "download";
    void loadAsset(asset.assetRef, controller.signal)
      .then(async (loaded) => {
        phase = "render";
        await validateRasterImage({
          bytes: loaded.bytes,
          declaredSha256: asset.sha256,
          mimeType: loaded.mimeType,
          spec: rendered.spec
        });
        if (!active) return;
        objectUrl = URL.createObjectURL(new Blob([loaded.bytes as BlobPart], { type: loaded.mimeType }));
        setAssetUrl(objectUrl);
        setRuntime("ready");
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) return;
        operation.failure(attempt, error, controller.signal, phase, phase === "render" ? "desktop_response_invalid"
          : error instanceof TypeError ? "desktop_network" : "unknown");
        setRuntime("error");
      });
    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [asset.assetRef, asset.sha256, loadAsset, rendered.spec]);

  const zoom = (factor: number) => setViewport((current) => ({ ...current, scale: clampScale(current.scale * factor) }));
  const reset = () => setViewport({ scale: 1, x: 0, y: 0 });
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = pointer.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    setViewport((value) => ({ ...value, x: value.x + dx, y: value.y + dy }));
  };
  const releasePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pointer.current?.id === event.pointerId) pointer.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };
  const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12);
  };

  return (
    <section
      aria-label={rendered.summary}
      className="visualization-raster-illustration"
      data-runtime={runtime}
      data-testid="raster-illustration-runtime"
    >
      <div aria-label="插图视图控制" className="visualization-raster-illustration__toolbar">
        <Tooltip content="放大" relationship="label">
          <Button aria-label="放大生成插图" icon={<ZoomInRegular />} onClick={() => zoom(1.2)} size="small" />
        </Tooltip>
        <Tooltip content="缩小" relationship="label">
          <Button aria-label="缩小生成插图" icon={<ZoomOutRegular />} onClick={() => zoom(1 / 1.2)} size="small" />
        </Tooltip>
        <Tooltip content="重置视图" relationship="label">
          <Button aria-label="重置生成插图视图" icon={<ArrowResetRegular />} onClick={reset} size="small" />
        </Tooltip>
        <span className="visualization-raster-illustration__provenance"><span>生成插图</span> · 位图</span>
      </div>
      <div
        aria-label="生成插图画布"
        className="visualization-raster-illustration__stage"
        data-viewport={`${viewport.scale.toFixed(3)}:${viewport.x.toFixed(1)}:${viewport.y.toFixed(1)}`}
        onPointerCancel={releasePointer}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={releasePointer}
        onWheel={onWheel}
        style={{ aspectRatio: `${rendered.spec.composition.width} / ${rendered.spec.composition.height}` }}
        tabIndex={0}
      >
        {assetUrl ? <div className="visualization-raster-illustration__image" style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})` }}>
          <img
            alt={rendered.summary}
            draggable={false}
            height={rendered.spec.composition.height}
            src={assetUrl}
            width={rendered.spec.composition.width}
          />
          {annotations.value.annotations.map((item) => <span className="visualization-raster-illustration__annotation" key={item.id} style={{ left: `${item.x}%`, top: `${item.y}%` }}>{item.text}</span>)}
        </div> : (
          <div className="visualization-raster-illustration__status" role={runtime === "error" ? "alert" : "status"}>
            {runtime === "error" ? "插图不可用" : "正在载入插图"}
          </div>
        )}
        {selectedObjectId ? (
          <output className="visualization-raster-illustration__selection">
            {rendered.table.find((row) => row.label === selectedObjectId)?.value}
          </output>
        ) : null}
      </div>
      <div aria-label="插图标签" className="visualization-raster-illustration__objects">
        {rendered.selectableObjectIds.map((id) => (
          <Button
            appearance={selectedObjectId === id ? "primary" : "subtle"}
            aria-pressed={selectedObjectId === id}
            data-object-id={id}
            key={id}
            onClick={() => setSelectedObjectId((current) => current === id ? null : id)}
            size="small"
          >
            {rendered.table.find(row => row.label === id)?.value || "标注名称不可用"}
          </Button>
        ))}
      </div>
      <details className="visualization-raster-illustration__notes">
        <summary>说明与标注</summary>
        <label>说明<Textarea aria-label="位图说明" maxLength={4000} value={annotations.value.description} onChange={(_, data) => annotations.update({ ...annotations.value, description: data.value })} /></label>
        <label>新标注<Input aria-label="新标注" maxLength={500} value={newAnnotation} onChange={(_, data) => setNewAnnotation(data.value)} /></label>
        <Button size="small" disabled={!newAnnotation.trim() || annotations.value.annotations.length >= 256} onClick={() => {
          const id = `annotation-${crypto.randomUUID()}`;
          annotations.update({ ...annotations.value, annotations: [...annotations.value.annotations, { id, text: newAnnotation.trim(), x: 50, y: 50 }] });
          setNewAnnotation("");
        }}>添加标注</Button>
        {annotations.value.annotations.map((item) => <div className="visualization-raster-illustration__annotation-editor" key={item.id}>
          <label>标注文字<Input aria-label="标注文字" maxLength={500} value={item.text} onChange={(_, data) => {
            if (data.value) annotations.update({ ...annotations.value, annotations: annotations.value.annotations.map((entry) => entry.id === item.id ? { ...entry, text: data.value } : entry) });
          }} /></label>
          {(["x", "y"] as const).map((axis) => <label key={axis}>{axis === "x" ? "横向位置 %" : "纵向位置 %"}<Input aria-label={`${item.text} ${axis === "x" ? "横向" : "纵向"}位置`} type="number" min={0} max={100} value={String(item[axis])} onChange={(_, data) => {
            const value = Number(data.value);
            if (data.value && Number.isFinite(value) && value >= 0 && value <= 100) annotations.update({ ...annotations.value, annotations: annotations.value.annotations.map((entry) => entry.id === item.id ? { ...entry, [axis]: value } : entry) });
          }} /></label>)}
          <Button size="small" onClick={() => annotations.update({ ...annotations.value, annotations: annotations.value.annotations.filter((entry) => entry.id !== item.id) })}>删除标注</Button>
        </div>)}
        <div className="visualization-raster-illustration__objects"><Button size="small" disabled={!annotations.canUndo} onClick={annotations.undo}>撤销</Button><Button size="small" disabled={!annotations.canRedo} onClick={annotations.redo}>重做</Button></div>
        {annotations.saveFailed ? <p role="alert">本地保存失败，请检查存储空间。</p> : null}
      </details>
      <table className="visualization-raster-illustration__table">
        <tbody>
          {rendered.table.map((row, index) => (
            <tr className={selectedObjectId === row.label ? "is-selected" : undefined} key={row.label}>
              <th scope="row">标注 {index + 1}</th>
              <td>{row.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export const rasterIllustrationVisualizationRenderer = {
  id: "raster-illustration-svg",
  modality: "raster_illustration",
  render(artifact: VisualizationArtifactV1) {
    if (artifact.spec.modality !== "raster_illustration") throw new Error("raster_illustration_artifact_invalid");
    return <RasterIllustrationRenderer key={artifact.artifactId} artifactId={artifact.artifactId} rendered={renderRasterIllustration(artifact.spec.payload)} />;
  },
  version: "1.0.0"
} as const;

function clampScale(value: number): number {
  return Math.max(0.5, Math.min(4, value));
}
