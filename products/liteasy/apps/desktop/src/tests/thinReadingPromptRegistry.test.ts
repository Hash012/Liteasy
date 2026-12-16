import { describe, expect, test } from "vitest";
import {
  buildThinReadingPromptGuidance,
  classifyThinReadingPaperWithDiagnostics,
  getThinReadingFewShotExamples,
  resolveThinReadingVisualizationIntentRequest,
  thinReadingPaperTypes
} from "../app/features/thin-reading/thinReadingPromptRegistry";
import type { ThinReadingGenerationContext } from "../app/features/thin-reading/thinReading.types";

const rootContext: ThinReadingGenerationContext = {
  artifactId: "artifact-prompt-registry",
  depth: 0,
  paperIds: ["paper-hybrid"],
  primaryPaperId: "paper-hybrid",
  primaryPaperTitle: "A Benchmark Dataset for Retrieval",
  source: { kind: "root_overview" },
  targetLanguage: "zh-CN"
};

describe("thinReadingPromptRegistry", () => {
  test("maps legacy and current visualization commands to typed intent requests", () => {
    expect(resolveThinReadingVisualizationIntentRequest({
      excerpt: "先说明组件如何按依赖顺序执行。",
      kind: "selected_text",
      quickCommand: "mermaid_causal"
    })).toEqual({
      candidateModalities: ["semantic_graph"],
      explicit: true,
      purpose: "show_process"
    });
    expect(resolveThinReadingVisualizationIntentRequest({
      excerpt: "说明结构层次。",
      kind: "selected_text",
      quickCommand: "visualize_structure"
    })).toEqual({
      graphSubtype: "architecture_diagram",
      candidateModalities: ["semantic_graph"],
      explicit: true,
      purpose: "explain_structure"
    });
  });

  test("keeps generic typed requests explicit while constraining reliable process cues", () => {
    expect(resolveThinReadingVisualizationIntentRequest({
      excerpt: "解释这里。",
      kind: "selected_text",
      prompt: "请展开说明。",
      requestedOutput: "visualization_intent"
    })).toEqual({ explicit: true });
    expect(resolveThinReadingVisualizationIntentRequest({
      excerpt: "解释步骤。",
      kind: "selected_text",
      prompt: "请用可视化说明这个过程。",
      requestedOutput: "visualization_intent"
    })).toEqual({
      candidateModalities: ["physics_process"],
      explicit: true,
      purpose: "show_process"
    });
  });

  test("keeps mixed and comparison typed prompts provenance-only", () => {
    for (const prompt of ["比较结构和过程", "请比较两个方案"]) {
      expect(resolveThinReadingVisualizationIntentRequest({
        excerpt: "解释这里。",
        kind: "selected_text",
        prompt,
        requestedOutput: "visualization_intent"
      })).toEqual({ explicit: true });
    }
  });

  test.each([
    ["geometry and process", "show the geometry of this process"],
    ["evidence and structure", "展示该结构的证据关系"]
  ])("keeps %s typed prompts provenance-only", (_description, prompt) => {
    expect(resolveThinReadingVisualizationIntentRequest({
      excerpt: "解释这里。",
      kind: "selected_text",
      prompt,
      requestedOutput: "visualization_intent"
    })).toEqual({ explicit: true });
  });

  test("provides exactly three original retention examples for every paper type and language", () => {
    for (const paperType of thinReadingPaperTypes) {
      const zhExamples = getThinReadingFewShotExamples(paperType, "zh-CN");
      const enExamples = getThinReadingFewShotExamples(paperType, "en-US");

      expect(zhExamples).toHaveLength(3);
      expect(enExamples).toHaveLength(3);
      expect(new Set(zhExamples).size).toBe(3);
      expect(new Set(enExamples).size).toBe(3);
      expect(zhExamples.every((example) => example.includes("留存"))).toBe(true);
      expect(enExamples.every((example) => example.includes("Retain"))).toBe(true);
    }
  });

  test("surfaces a benchmark-versus-dataset conflict with deterministic diagnostics", () => {
    const classification = classifyThinReadingPaperWithDiagnostics({
      evidencePrompt: "The evaluation suite includes a leaderboard, corpus collection protocol, and expert annotations.",
      title: "A Benchmark Dataset for Retrieval"
    });

    expect(classification.paperType).toBe("benchmark");
    expect(classification.conflict).toBe(true);
    expect(classification.confidence).toBe("low");
    expect(classification.winner).toMatchObject({
      evidenceScore: 5,
      paperType: "benchmark",
      titleScore: 5,
      totalScore: 15
    });
    expect(classification.runnerUp).toMatchObject({
      evidenceScore: 5,
      paperType: "dataset",
      titleScore: 5,
      totalScore: 15
    });
  });

  test("keeps a systems contribution primary even when its evidence contains experiments", () => {
    const classification = classifyThinReadingPaperWithDiagnostics({
      evidencePrompt: "Experiments and ablations report latency, throughput, baseline results, and scaling behavior.",
      title: "A Distributed Runtime Architecture for Production Search Systems"
    });

    expect(classification.paperType).toBe("systems");
    expect(classification.conflict).toBe(false);
    expect(classification.winner?.totalScore).toBeGreaterThan(
      classification.runnerUp?.totalScore ?? 0
    );
  });

  test("classifies pre-training and downstream fine-tuning papers as experimental", () => {
    const classification = classifyThinReadingPaperWithDiagnostics({
      evidencePrompt: "The model is pre-trained with a paired-text objective, then fine-tuned end-to-end for downstream tasks.",
      title: "BERT: Pre-training of Deep Bidirectional Transformers"
    });

    expect(classification.paperType).toBe("experimental");
    expect(classification.confidence).not.toBe("low");
  });

  test("injects only the selected profile examples and an explicit conflict arbitration rule", () => {
    const prompt = buildThinReadingPromptGuidance({
      context: rootContext,
      evidencePrompt: "The evaluation suite includes a leaderboard, corpus collection protocol, and expert annotations.",
      selectedPaperTitle: "A Benchmark Dataset for Retrieval"
    });
    const benchmarkExamples = getThinReadingFewShotExamples("benchmark", "zh-CN");
    const datasetExamples = getThinReadingFewShotExamples("dataset", "zh-CN");

    for (const example of benchmarkExamples) {
      expect(prompt).toContain(example);
    }
    expect(prompt).not.toContain(datasetExamples[0]);
    expect(prompt).toContain("类型冲突：benchmark 与 dataset 分数接近");
    expect(prompt).toContain("不能按章节名或发表场景机械选择");
    expect(prompt).toContain("只借鉴取舍模式，不复制文案");
    expect(prompt).toContain("JSON 中默认保持这一 paperType");
  });

  test("uses type-specific private coverage audits without turning them into a fixed outline", () => {
    const systemsPrompt = buildThinReadingPromptGuidance({
      context: rootContext,
      evidencePrompt: "The runtime improves throughput and latency through a distributed data pipeline.",
      selectedPaperTitle: "A Distributed Runtime Architecture"
    });
    const humanitiesPrompt = buildThinReadingPromptGuidance({
      context: rootContext,
      evidencePrompt: "The archival interpretation traces a conceptual genealogy and considers a counter-reading.",
      selectedPaperTitle: "An Archival Interpretation"
    });

    expect(systemsPrompt).toContain("私有覆盖审计：检查 部署场景、架构、关键数据/控制路径、组件职责、实测运行结果和取舍或失效边界");
    expect(systemsPrompt).toContain("不要输出这份审计");
    expect(systemsPrompt).toContain("不要用固定章节清单填补未覆盖内容");
    expect(systemsPrompt).not.toContain("遗漏板块入口");
    expect(humanitiesPrompt).toContain("私有覆盖审计：检查 中心论题、材料、历史或概念语境、解释路径、反向解读和解释边界");
    expect(humanitiesPrompt).not.toContain("部署场景、架构、关键数据/控制路径");
  });

  test("returns unknown with low confidence when neither title nor evidence has type signals", () => {
    const classification = classifyThinReadingPaperWithDiagnostics({
      evidencePrompt: "The paper discusses a topic and provides several observations.",
      title: "Notes on a Research Question"
    });

    expect(classification).toMatchObject({
      confidence: "low",
      conflict: false,
      paperType: "unknown"
    });
    expect(classification.winner).toBeUndefined();
  });
});
