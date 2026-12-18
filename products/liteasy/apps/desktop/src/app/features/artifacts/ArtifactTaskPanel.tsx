import { useEffect, useRef } from "react";
import { Button, ProgressBar } from "@fluentui/react-components";
import { getGenerationCapability } from "../ai-workbench/generationCapabilities";
import { artifactTypeLabels } from "./artifactLibraryIndex";
import type { ArtifactTask } from "./artifact.types";

export type ArtifactTaskPanelProps = {
  focusId?: string;
  tasks: readonly ArtifactTask[];
  onOpenConversation?(taskId: string): void;
  onOpenTask?(taskId: string): void;
  onCancel?(taskId: string): void;
  onResume?(taskId: string): void;
  onRetrySave?(taskId: string): void;
  onOpenResult?(artifactId: string): void;
};

const stageLabels: Record<ArtifactTask["stage"], string> = {
  waiting_for_import: "等待 PDF 解析", preparing_context: "准备资料", retrieving_evidence: "整理章节证据",
  generating_answer: "正在生成", auditing_answer: "正在校验", structuring_artifact: "整理生成结果", saving_result: "正在保存",
  thin_reading_parsing_document: "解析论文", thin_reading_planning: "规划薄读路径", thin_reading_retrieving_evidence: "检索论文证据",
  thin_reading_retrieving_external_knowledge: "检索补充资料", thin_reading_generating_root: "生成薄读总述", thin_reading_generating_branch: "生成薄读章节",
  thin_reading_repairing_trace: "校验引用", thin_reading_validating: "校验薄读内容", thin_reading_saving: "保存薄读内容",
  completed: "已完成", failed: "生成失败", cancelled: "已取消"
};
export function taskStage(task: ArtifactTask) { return stageLabels[task.stage] ?? task.stage.replaceAll("_", " "); }
function sourceTitles(task: ArtifactTask) { return task.recovery?.papers.map((paper) => paper.title).join("、") || `${task.sourcePaperIds?.length ?? 0} 篇论文`; }

export function ArtifactTaskPanel({ tasks, focusId, onOpenTask, onOpenConversation, onCancel, onResume, onRetrySave, onOpenResult }: ArtifactTaskPanelProps) {
  const target = useRef<HTMLElement>(null);
  const match = tasks.find(task => task.id === focusId);
  useEffect(() => {
    if (!match) return;
    target.current?.focus({ preventScroll: true });
    target.current?.scrollIntoView?.({ block: "nearest" });
  }, [match?.id, match?.status]);
  const groups: Array<[string, ArtifactTask[]]> = [
    ["进行中", tasks.filter((task) => task.status === "running")],
    ["等待执行", tasks.filter((task) => task.status === "queued")],
    ["需要处理", tasks.filter((task) => task.status === "failed" || task.status === "cancelled")],
    ["已完成", tasks.filter((task) => task.status === "completed")]
  ];
  return <section className="artifact-task-panel" aria-label="生成任务">
    <h2>任务 <span>{tasks.filter((task) => task.status === "queued" || task.status === "running").length || ""}</span></h2>
    {focusId && !match ? <p role="status">暂未找到该任务，正在等待同步或任务已删除。</p> : null}
    {!tasks.length ? <p>暂无任务</p> : null}
    {!tasks.length ? <p>生成任务会显示在这里，可随时回来查看进度或恢复失败的任务。</p> : null}
    {groups.map(([title, items]) => items.length ? <section key={title} aria-label={title}>
      <h3>{title}</h3>{items.map((task) => <article ref={task === match ? target : undefined} tabIndex={-1} aria-current={task === match || undefined} className="artifact-task-row" key={task.id}>
        <strong>{getGenerationCapability(task.type)?.label ?? artifactTypeLabels[task.type]} · {sourceTitles(task)}</strong>
        <p>{task.status === "failed" ? task.failure?.message ?? "任务失败，资料已保留。" : taskStage(task)}</p>
        {task.message && task.message !== taskStage(task) ? <small>{task.message}</small> : null}
        {task.status === "running" ? task.progress > 0 ? <ProgressBar value={task.progress / 100} /> : <ProgressBar /> : null}
        {task === match && <p>当前任务 · {taskStage(task)}{task.status === "running" ? " " + Math.round(task.progress) + "%" : ""}</p>}
        <div className="artifact-task-actions">
          {task.status !== "completed" && task.status !== "cancelled" ? <Button size="small" onClick={() => onOpenTask?.(task.id)}>查看详情</Button> : null}
          {task.status === "completed" && task.artifactId && onOpenResult ? <Button size="small" onClick={() => onOpenResult?.(task.artifactId!)}>打开结果</Button> : null}
          {(task.status === "queued" || task.status === "running") ? <Button size="small" onClick={() => onCancel?.(task.id)}>取消</Button> : null}
          {(task.status === "failed" || task.status === "cancelled") && task.pendingResult ? <Button size="small" onClick={() => onRetrySave?.(task.id)}>重试保存</Button> : null}
          {(task.status === "failed" || task.status === "cancelled") && !task.pendingResult ? task.recovery || task.thinReadingBranchRecovery
            ? <Button size="small" onClick={() => onResume?.(task.id)}>重试</Button>
            : <small>缺少恢复资料；可查看任务详情了解处理建议。</small> : null}
          {onOpenConversation ? <Button size="small" appearance="subtle" onClick={() => onOpenConversation(task.id)}>返回发起对话</Button> : null}
        </div>
        {task.failure ? <details><summary>技术诊断</summary><p>{task.failure.message}</p>{task.failure.traceId ? <small>追踪 ID：{task.failure.traceId}</small> : null}</details> : null}
      </article>)}
    </section> : null)}
  </section>;
}
