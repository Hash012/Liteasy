import { useEffect, useMemo, useRef, useState } from "react";
import type { ArtifactType } from "../features/artifacts/artifact.types";
import type { Paper } from "../features/workspace/workspace.types";

type Input = {
  scopeId: string;
  papers: Paper[];
  openedPapers: Paper[];
  activePaperId?: string;
  onTaskStarted?: (taskId: string) => void;
  startAnalysis(type: ArtifactType, papers: Paper[], options?: import("../features/artifacts/useArtifactActions").AgentArtifactGenerationOptions): { message: string; taskIds: string[] };
};

/** A confirmed selection belongs to this launch only; library selection never changes it. */
export function useAiWorkbenchController(input: Input) {
  const [openedScope, setOpenedScope] = useState<string>();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const launching = useRef(false);
  const papers = useMemo(() => [...new Map([...input.openedPapers, ...input.papers].map((paper) => [paper.id, paper])).values()], [input.openedPapers, input.papers]);
  useEffect(() => { setOpenedScope(undefined); setSelectedIds([]); setMessage(""); }, [input.scopeId]);
  const available = new Set(papers.filter((paper) => paper.sourcePath).map((paper) => paper.id));
  const selectionValid = selectedIds.length > 0 && selectedIds.every((id) => available.has(id));
  function revise(ids: string[]) {
    setSelectedIds([...new Set(ids)].filter((id) => available.has(id)));
    setMessage("");
  }
  return {
    open: openedScope === input.scopeId, papers, selectedIds, confirmed: selectionValid ? selectedIds.map(id => papers.find(p => p.id === id)!) : null,
    message, selectionValid,
    show() {
      revise(input.activePaperId ? [input.activePaperId] : []);
      setOpenedScope(input.scopeId);
    },
    close() { setOpenedScope(undefined); },
    toggle(id: string) { revise(selectedIds.includes(id) ? selectedIds.filter((value) => value !== id) : [...selectedIds, id]); },
    includeOpened() { revise([...selectedIds, ...input.openedPapers.map((paper) => paper.id)]); },
    clear() { revise([]); },
    start(type: ArtifactType, systemPrompt?: string, supplementalContext?: string) {
      if (!selectionValid || openedScope !== input.scopeId || launching.current) return;
      if (type === "comparison_table" && selectedIds.length < 2) return;
      const confirmed = selectedIds.map(id => ({ ...papers.find(p => p.id === id)! }));
      launching.current = true;
      try {
        // Thin reading is one document per task; other capabilities use the entire confirmed set.
        const groups = type === "thin_reading" ? confirmed.map(paper => [paper]) : [confirmed];
        const failures = groups.flatMap(group => {
          const receipt = systemPrompt || supplementalContext
            ? input.startAnalysis(type, group, { systemPrompt, supplementalContext })
            : input.startAnalysis(type, group);
          if (type !== "thin_reading" && receipt.taskIds[0]) input.onTaskStarted?.(receipt.taskIds[0]);
          return receipt.taskIds.length ? [] : [`《${group[0].title}》：${receipt.message}`];
        });
        if (failures.length) setMessage(failures.join("\n"));
        else setOpenedScope(undefined);
      } catch (error) { setMessage(error instanceof Error ? error.message : "任务启动失败，请重试。"); }
      finally { launching.current = false; }
    }
  };
}
export type AiWorkbenchModel = ReturnType<typeof useAiWorkbenchController>;
