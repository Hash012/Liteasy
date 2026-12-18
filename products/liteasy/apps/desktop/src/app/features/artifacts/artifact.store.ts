import { projectArtifactMetadata } from "./artifactMetadataProjection";
import type {
  ArtifactTab,
  ArtifactTask,
  ArtifactTaskFailure,
  ArtifactType
} from "./artifact.types";

export function createArtifactStore(taskNamespace = "") {
  const tasks = new Map<string, ArtifactTask>();
  const tabs: ArtifactTab[] = [];
  const catalog = new Map<string, ArtifactTab>();
  let sequence = 0;

  function upsertOpenTab(payload: ArtifactTab) {
    const existingIndex = tabs.findIndex((tab) => tab.artifactId === payload.artifactId);
    if (existingIndex >= 0) {
      tabs.splice(existingIndex, 1, payload);
    } else {
      tabs.unshift(payload);
    }
  }

  return {
    createTask(type: ArtifactType) {
      sequence += 1;
      const task: ArtifactTask = {
        operationId: globalThis.crypto?.randomUUID?.(),
        id: `artifact-task-${taskNamespace ? `${taskNamespace}-` : ""}${sequence}`,
        message: type === "thin_reading" ? "正在解析论文文本与证据位置" : "等待 PDF 解析与索引",
        progress: 5,
        stage: type === "thin_reading" ? "thin_reading_parsing_document" : "waiting_for_import",
        type,
        status: "queued"
      };
      tasks.set(task.id, task);
      return task.id;
    },
    startTask(id: string) {
      const task = tasks.get(id);
      if (!task || task.status === "cancelled") return;
      task.message = task.type === "thin_reading" ? "正在规划薄读路径与证据范围" : "正在准备 Agent 上下文";
      task.progress = Math.max(task.progress, 15);
      task.stage = task.type === "thin_reading" ? "thin_reading_planning" : "preparing_context";
      task.status = "running";
    },
    updateTask(id: string, patch: Partial<Omit<ArtifactTask, "id" | "type">>) {
      const task = tasks.get(id);
      if (!task) return;
      Object.assign(task, patch);
    },
    completeTask(id: string, payload: ArtifactTab) {
      const task = tasks.get(id);
      if (!task || task.status === "cancelled") return;
      task.message = "分析结果已保存";
      task.artifactId = payload.artifactId;
      task.progress = 100;
      task.stage = "completed";
      task.status = "completed";
      delete task.failure;
      // The final document now owns the result. Keeping its generation context
      // on every completed task retains another full set of parsed papers.
      delete task.pendingResult;
      delete task.recovery;
      delete task.thinReadingBranchRecovery;
      delete task.partialAnswer;
      delete task.partialOutlineNodes;
      payload = projectArtifactMetadata(payload);
      catalog.set(payload.artifactId, payload);
      if (payload.type !== "paper_variables") upsertOpenTab(payload);
    },
    upsertTab(payload: ArtifactTab) {
      payload = projectArtifactMetadata(payload);
      catalog.set(payload.artifactId, payload);
      upsertOpenTab(payload);
    },
    openPreviewTab(payload: ArtifactTab) {
      // Pending reading pages are visible without publishing an unfinished result.
      upsertOpenTab(payload);
    },
    upsertCatalogEntry(payload: ArtifactTab) {
      payload = projectArtifactMetadata(payload);
      catalog.set(payload.artifactId, payload);
    },
    renameCatalogEntry(artifactId: string, title: string) {
      const catalogEntry = catalog.get(artifactId);
      if (!catalogEntry) return false;
      const renamed = { ...catalogEntry, title };
      catalog.set(artifactId, renamed);
      const tabIndex = tabs.findIndex((tab) => tab.artifactId === artifactId);
      if (tabIndex >= 0) {
        tabs.splice(tabIndex, 1, renamed);
      }
      return true;
    },
    openCatalogEntry(artifactId: string) {
      const entry = catalog.get(artifactId);
      if (!entry) return false;
      upsertOpenTab(entry);
      return true;
    },
    closeTab(artifactId: string) {
      const tabIndex = tabs.findIndex((tab) => tab.artifactId === artifactId);
      if (tabIndex === -1) return;
      tabs.splice(tabIndex, 1);
    },
    removeCatalogEntry(artifactId: string) {
      catalog.delete(artifactId);
      const tabIndex = tabs.findIndex((tab) => tab.artifactId === artifactId);
      if (tabIndex >= 0) {
        tabs.splice(tabIndex, 1);
      }
    },
    replaceAccountCatalog(entries: ArtifactTab[]) {
      for (const [id, entry] of catalog) if (entry.type !== "skill_doc") catalog.delete(id);
      for (const entry of entries) catalog.set(entry.artifactId, projectArtifactMetadata(entry));
    },
    clearAccountArtifacts() {
      tasks.clear();
      for (const [artifactId, entry] of catalog) {
        if (entry.type !== "skill_doc") {
          catalog.delete(artifactId);
        }
      }
      const retainedTabs = tabs.filter((tab) => tab.type === "skill_doc");
      tabs.splice(0, tabs.length, ...retainedTabs);
    },
    failTask(id: string, failure?: ArtifactTaskFailure) {
      const task = tasks.get(id);
      if (!task || task.status === "cancelled") return;
      task.failure = failure;
      task.message = failure?.message
        ? `Agent 分析失败：${failure.message}`
        : "Agent 分析失败";
      task.stage = "failed";
      task.status = "failed";
    },
    restoreInterruptedTask(task: Pick<ArtifactTask, "operationId" | "generationKey" | "researchInvocation" | "origin" | "pendingResult" | "agentRunId" | "artifactId" | "id" | "message" | "progress" | "thinReadingBranchRecovery" | "type" | "recovery" | "publicReasoning" | "partialAnswer" | "partialOutlineNodes"> & Partial<Pick<ArtifactTask, "status" | "failure">>) {
      const variableWarning = task.type === "paper_variables" && task.status === "running" && !task.pendingResult
        ? task.recovery
          ? "变量解析已中断，原请求结果未知。继续将重新请求未保存的分段，可能消耗额度。"
          : "变量解析已中断，缺少恢复快照。请核对原请求状态后重新选择论文，重新解析可能消耗额度。"
        : undefined;
      const recovered: ArtifactTask = {
        operationId: task.operationId,
        generationKey: task.generationKey,
        sourcePaperIds: task.recovery?.papers.map(paper => paper.id),
        researchInvocation: task.researchInvocation, origin: task.origin, pendingResult: task.pendingResult, recovery: task.recovery, publicReasoning: task.publicReasoning,
        partialAnswer: task.partialAnswer, partialOutlineNodes: task.partialOutlineNodes,
        ...(task.agentRunId ? { agentRunId: task.agentRunId } : {}),
        ...(task.artifactId ? { artifactId: task.artifactId } : {}),
        ...(task.thinReadingBranchRecovery ? { thinReadingBranchRecovery: task.thinReadingBranchRecovery } : {}),
        failure: task.status === "failed" && task.failure ? task.failure : {
          failedStage: "failed",
          message: task.pendingResult ? "已生成结果尚未保存，可以重试保存，无需重新生成。" : task.type === "research_document" ? "生成已中断；原模型请求不会自动重放，请检查资料后重新发起。" : variableWarning ?? "应用在生成期间重启，请检查原任务状态后继续。",
          occurredAt: new Date().toISOString(),
          recovery: [task.pendingResult ? "重试保存已有结果" : task.type === "research_document" ? "检查资料后重新发起" : task.type === "thin_reading" ? "继续薄读" : "检查原任务后继续"]
        },
        id: task.id,
        message: task.status === "failed" && task.failure ? task.message : task.pendingResult ? "已有结果等待保存。" : variableWarning ?? "生成已中断，草稿与上下文已保留。",
        progress: Math.max(0, Math.min(100, task.progress)),
        recoveredAfterRestart: task.status !== "failed" && task.status !== "cancelled",
        stage: "failed",
        status: task.status === "cancelled" ? "cancelled" : "failed",
        type: task.type
      };
      tasks.set(recovered.id, recovered);
      const suffix = recovered.id.match(/artifact-task-(\d+)$/)?.[1];
      sequence = Math.max(sequence, Number(suffix) || 0);
    },
    cancelTask(id: string) {
      const task = tasks.get(id);
      if (!task || task.status === "completed" || task.status === "failed") return false;
      if (task.stage === "saving_result" || task.stage === "thin_reading_saving") return false;
      task.message = "用户已终止生成";
      task.stage = "cancelled";
      task.status = "cancelled";
      return true;
    },
    removeTask(id: string) { tasks.delete(id); },
    getTask(id: string) {
      return tasks.get(id);
    },
    getTasks() {
      return [...tasks.values()].reverse();
    },
    getOpenTabs() {
      return [...tabs];
    },
    getCatalog() {
      return [...catalog.values()].sort((left, right) =>
        (right.createdAt ?? "").localeCompare(left.createdAt ?? "")
      );
    }
  };
}
