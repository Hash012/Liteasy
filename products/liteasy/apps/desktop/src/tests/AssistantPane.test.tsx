import { mockFocusLayout } from "./fixtures/mockFocusLayout";
import { generationPromptTasks } from "../app/features/ai-prompts/generationPrompts";
import { startResearchTask, stopResearchTask } from "../app/features/research-loop/researchLoop";
import { createAgentApplicationService } from "../app/controllers/agent/agentApplicationService";
import { createFrontendAgentClient } from "../app/features/agent-api/frontendAgentClient";
import { ObjectWorkbenchContext, type ObjectWorkbenchPort } from "../app/features/objects/objectWorkbenchPort";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, vi } from "vitest";
import {
  AssistantSessionController as RuntimeAssistantPane,
  hasPaperGroundedAuditScope
} from "../app/controllers/assistant/AssistantSessionController";
import { presetGenerationPrompt } from "../app/features/ai-prompts/generationPrompts";
import { createSettingsStore } from "../app/features/settings/settings.store";
import type { FrontendAgentClient } from "../app/features/agent-api/frontendAgentClient";
import type { AgentEvent } from "../app/features/agent-api/agentApi.types";
import type { ModelTransport } from "../app/features/models/modelHttpClient";
import type { ModelAuditTransport } from "../app/features/models/modelAuditClient";

const testQuestions = [
  "解释这一段",
  "总结这篇论文的核心方法",
  "这篇论文讲了什么？",
  "这篇综述如何定义向量数据库系统？",
  "这篇论文的实验结论是什么？"
];

const testModelTransport: ModelTransport = async ({ body }) => {
  const serialized = String(body ?? "");
  const question = testQuestions.find((candidate) => serialized.includes(candidate)) ?? "测试请求";
  return {
    json: async () => ({
      answer: `云端回答：${question}`,
      execution: { backend: "dev_cloud", mode: "live", provider: "openai" }
    }),
    ok: true,
    status: 200
  };
};

const testAuditTransport: ModelAuditTransport = async () => ({
  json: async () => ({
    audit: {
      model: "gpt-6.1-terra",
      rationale: "测试审计通过。",
      score: 0.84,
      verdict: "pass"
    }
  }),
  ok: true,
  status: 200
});

function AssistantPane(props: ComponentProps<typeof RuntimeAssistantPane>) {
  return (
    <RuntimeAssistantPane
      auditTransport={testAuditTransport}
      modelTransport={testModelTransport}
      {...props}
    />
  );
}

let restoreFocusLayout: () => void;
beforeEach(() => { restoreFocusLayout = mockFocusLayout(); });
afterEach(() => {
  restoreFocusLayout();
  vi.unstubAllGlobals();
});

test("limits paper evidence audits to runs with paper grounding", () => {
  const baseRun = {
    apiVersion: "liteasy.agent/v1" as const,
    createdAt: "2026-09-02T00:00:00.000Z",
    events: [],
    idempotencyKey: "audit-scope",
    input: { message: "你好", mode: "qa" as const },
    runId: "run-audit-scope",
    sessionId: "session-audit-scope",
    status: "completed" as const
  };

  expect(hasPaperGroundedAuditScope(baseRun)).toBe(false);
  expect(hasPaperGroundedAuditScope({
    ...baseRun,
    attachments: [{ source: "paper", uri: "liteasy://paper/paper-1" }]
  })).toBe(true);
});

async function selectInitialAssistantMode(user: ReturnType<typeof userEvent.setup>, mode: "名词解释" | "命令" | "问答") {
  if (mode === "命令") {
    await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/");
  }
}


test("shows the unified composer before a conversation starts", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  expect(screen.getByLabelText("助手首页")).toBeInTheDocument();
  expect(screen.queryByLabelText("对话模式切换")).not.toBeInTheDocument();
  expect(screen.getByPlaceholderText("输入你的问题或命令")).toHaveAttribute(
    "title",
    "普通输入会结合 PDF 选区或当前文献上下文回答。"
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "总结这篇论文的核心方法");
  await user.click(screen.getByRole("button", { name: "发送" }));

  await waitFor(() => {
    expect(screen.queryByLabelText("助手首页")).not.toBeInTheDocument();
  });
  expect(await screen.findByText(/云端回答：总结这篇论文的核心方法/)).toBeInTheDocument();
});

test.each([false, true])("creates a background thin-reading session without changing the conversation (diagnostics=%s)", async (developerDiagnostics) => {
  const task = { id: "artifact-task-thin-root", message: "正在规划薄读路径与证据范围",
    partialAnswer: "尚未审计的薄读正文", progress: 43, stage: "thin_reading_planning" as const,
    status: "running" as const, type: "thin_reading" as const };
  const props = { developerDiagnostics, onGenerateArtifact: () => "unused",
    selectedSetStatus: { importedCount: 1, selectedCount: 1, selectionLocked: true } };
  const { rerender } = render(<AssistantPane {...props} artifactTasks={[]} />);
  const user = userEvent.setup();
  const input = screen.getByPlaceholderText("输入你的问题或命令");
  await user.type(input, "当前对话的草稿");
  rerender(<AssistantPane {...props} artifactTasks={[task]} />);
  await waitFor(() => expect(screen.getByLabelText("当前会话")).toHaveTextContent("新对话"));
  expect(input).toHaveValue("当前对话的草稿");
  expect(screen.queryByText(/正在规划薄读路径与证据范围/)).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "任务 1" }));
  expect(screen.getByRole("button", { name: "打开会话：生成：薄读" })).toBeInTheDocument();
  rerender(<AssistantPane {...props} artifactTasks={[task]}
    artifactSessionOpenRequest={{ requestId: "details-1", taskId: task.id }} />);
  await waitFor(() => expect(screen.getByLabelText("当前会话")).toHaveTextContent("生成：薄读"));
  expect(screen.getAllByText(/正在规划薄读路径与证据范围/).length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "运行详情" })).toHaveAttribute("aria-expanded", "false");
  await user.click(screen.getByRole("button", { name: "运行详情" }));
  expect(screen.getByRole("button", { name: "中断薄读" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "查看 Agent 执行过程" }));
  await user.click(screen.getByRole("button", { name: "正文草稿" }));
  expect(screen.getByText(/尚未审计的薄读正文/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "历史" }));
  await user.click(screen.getByRole("button", { name: "打开会话：新对话" }));
  expect(screen.getByPlaceholderText("输入你的问题或命令")).toHaveValue("当前对话的草稿");
  // Assigning the artifact ID and changing diagnostic access must retain this session.
  rerender(<AssistantPane {...props} developerDiagnostics={!developerDiagnostics}
    artifactTasks={[{ ...task, artifactId: "thin-paper", message: "正在核验薄读证据" }]}
    artifactSessionOpenRequest={{ requestId: "details-2", taskId: task.id }} />);
  await waitFor(() => expect(screen.getByLabelText("当前会话")).toHaveTextContent("生成：薄读"));
  expect(screen.getAllByText(/正在核验薄读证据/).length).toBeGreaterThan(0);
  await user.click(screen.getByRole("button", { name: "新建" }));
  rerender(<AssistantPane {...props} artifactTasks={[{ ...task, artifactId: "thin-paper", progress: 70 }]}
    artifactSessionOpenRequest={{ requestId: "details-2", taskId: task.id }} />);
  await waitFor(() => expect(screen.getByLabelText("当前会话")).toHaveAttribute("data-session-kind", "conversation"));
  expect(screen.queryByRole("button", { name: "中断薄读" })).not.toBeInTheDocument();
});

test("task details require a saved result before starting a discussion", async () => {
  const task = { id: "task-details", artifactId: "thin-paper", type: "thin_reading" as const,
    message: "正在生成", status: "running" as const, stage: "generating_answer" as const, progress: 30 };
  const props = { onGenerateArtifact: () => "unused", artifactSessionOpenRequest: { requestId: "open", taskId: task.id },
    selectedSetStatus: { importedCount: 1, selectedCount: 1, selectionLocked: true } };
  const { rerender } = render(<AssistantPane {...props} artifactTasks={[task]} />);
  await waitFor(() => expect(screen.getByLabelText("当前会话")).toHaveTextContent("生成：薄读"));
  expect(screen.getByRole("button", { name: "围绕此结果提问" })).toBeDisabled();
  expect(screen.queryByPlaceholderText("输入你的问题或命令")).not.toBeInTheDocument();
  rerender(<AssistantPane {...props} artifactTasks={[{ ...task, status: "completed", stage: "completed", progress: 100 }]} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "围绕此结果提问" })).toBeEnabled());
});

test("keeps the cancel target on a resumed older layer after a newer layer completed", async () => {
  const older = { id: "old-layer", artifactId: "thin-paper", type: "thin_reading" as const,
    message: "继续生成旧层", status: "running" as const, stage: "generating_answer" as const, progress: 30 };
  const newer = { ...older, id: "new-layer", message: "新层已完成", status: "completed" as const, progress: 100 };
  const cancel = vi.fn(async () => "已中断");
  render(<AssistantPane onGenerateArtifact={() => "unused"} onCancelArtifactTask={cancel}
    artifactSessionOpenRequest={{ requestId: "details", taskId: older.id }} artifactTasks={[newer, older]}
    selectedSetStatus={{ importedCount: 1, selectedCount: 1, selectionLocked: true }} />);
  await userEvent.setup().click(await screen.findByRole("button", { name: "终止", exact: true }));
  expect(cancel).toHaveBeenCalledWith(older.id);
});

test("keeps thin-reading branch progress on the active reading page", async () => {
  render(
    <AssistantPane
      artifactTasks={[{
        artifactId: "artifact-thin-existing",
        id: "artifact-task-thin-branch",
        message: "正在生成薄读下一层",
        progress: 58,
        stage: "thin_reading_generating_branch",
        status: "running",
        type: "thin_reading"
      }]}
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await waitFor(() => {
    expect(screen.getByLabelText("当前会话")).toHaveTextContent("新对话");
  });
});

test("shows public workflow audit summaries after a public Agent run when enabled", async () => {
  const user = userEvent.setup();
  const settingsStore = createSettingsStore();
  settingsStore.apply({
    intent: "update_setting",
    target: "assistant.public_audit.enabled",
    value: true
  });
  const listPublicWorkflowAuditSummaries = vi.fn(async () => ({
    data: [
      {
        auditLevel: "brief" as const,
        checks: [
          { label: "任务范围", status: "passed" as const },
          { label: "证据与来源", status: "blocked" as const }
        ],
        disclosure: "public" as const,
        issueLabels: ["选中文献证据覆盖不足"],
        status: "blocked" as const
      }
    ],
    ok: true as const
  }));
  const agentClient: FrontendAgentClient = {
    cancel: vi.fn(),
    close: vi.fn(),
    connect: vi.fn(),
    confirm: vi.fn(),
    getSession: () => ({ sessionId: "session-public-audit", status: "active" }),
    listPublicWorkflowAuditSummaries,
    send: vi.fn(async () => ({
      data: {
        apiVersion: "liteasy.agent/v1",
        attachments: [{ source: "paper" as const, uri: "liteasy://paper/paper-1" }],
        createdAt: "2026-07-26T00:00:00.000Z",
        events: [
          {
            apiVersion: "liteasy.agent/v1",
            emittedAt: "2026-07-26T00:00:01.000Z",
            eventId: "event-message",
            message: "思维导图已生成",
            runId: "run-public-audit",
            sequence: 1,
            sessionId: "session-public-audit",
            type: "assistant.message"
          }
        ],
        idempotencyKey: "conversation:qa:test",
        input: { message: "解释论文的方法", mode: "qa" },
        runId: "run-public-audit",
        sessionId: "session-public-audit",
        status: "completed"
      },
      ok: true as const
    })),
    subscribe: vi.fn(() => vi.fn())
  };

  render(
    <AssistantPane
      agentClient={agentClient}
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
      settingsStore={settingsStore}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "解释论文的方法");
  await user.click(screen.getByRole("button", { name: "发送" }));

  await user.click(await screen.findByRole("button", { name: /0 篇来源/ }));
  await user.click(screen.getByRole("button", { name: "查看全部证据" }));
  expect(screen.getByText("流程检查记录（非逐条语义核验）")).toBeInTheDocument();
  expect(screen.getByText(/选中文献证据覆盖不足/)).toBeInTheDocument();
  expect(listPublicWorkflowAuditSummaries).toHaveBeenCalledWith({
    runId: "run-public-audit",
    sessionId: "session-public-audit"
  });
});

test("projects public Agent streaming events into the expandable work status card", async () => {
  const user = userEvent.setup();
  const listeners = new Set<(event: AgentEvent) => void>();
  const runId = "run-streaming-worklog";
  const sessionId = "session-streaming-worklog";
  const agentClient: FrontendAgentClient = {
    cancel: vi.fn(),
    close: vi.fn(),
    connect: vi.fn(),
    confirm: vi.fn(),
    getSession: () => ({ sessionId, status: "active" }),
    listPublicWorkflowAuditSummaries: vi.fn(),
    send: vi.fn(async (_input, options) => {
      const base = {
        apiVersion: "liteasy.agent/v1" as const,
        emittedAt: "2026-07-31T00:00:00.000Z",
        runId,
        sessionId
      };
      const events = [
        {
          ...base,
          eventId: "stream-started",
          idempotencyKey: options?.idempotencyKey ?? "missing-key",
          inputMode: "qa" as const,
          message: "解释方法",
          sequence: 1,
          type: "run.started" as const
        },
        { ...base, eventId: "stream-context", sequence: 2, type: "context.prepared" as const },
        { ...base, eventId: "stream-usage", sequence: 2.1, type: "context.usage" as const, usedTokens: 4096, maxTokens: 16384, estimated: true },
        {
          ...base,
          detail: "本轮由已注入的 OpenAI Agents SDK Manager 负责执行。",
          eventId: "stream-route",
          label: "OpenAI Agents SDK Manager",
          runtime: "openai_agents_sdk" as const,
          sequence: 3,
          type: "execution.route" as const
        },
        {
          ...base,
          activityId: "reasoning-1",
          detail: "先理解用户问题，再决定是否调用工具。",
          eventId: "stream-reasoning",
          kind: "reasoning_summary" as const,
          label: "理解用户问题",
          sequence: 4,
          status: "completed" as const,
          type: "manager.activity" as const
        },
        {
          ...base,
          activityId: "tool-1",
          detail: "调用结构生成工具。",
          eventId: "stream-tool",
          kind: "tool_call" as const,
          label: "生成结构",
          sequence: 5,
          status: "running" as const,
          type: "manager.activity" as const
        },
        {
          ...base,
          activityId: "tool-1",
          detail: "结构生成工具已返回。",
          eventId: "stream-output",
          kind: "tool_result" as const,
          label: "结构生成完成",
          sequence: 6,
          status: "completed" as const,
          type: "manager.activity" as const
        },
        {
          ...base,
          eventId: "stream-message",
          message: "已生成结构化说明。",
          sequence: 7,
          type: "assistant.message" as const
        },
        { ...base, eventId: "stream-write", sequence: 7.5, type: "asset.written" as const,
          receipt: { asset: { title: "CicN", path: "liteasy://objects/note-cicn?scope=local", revision: "r2" }, changed: true, addedLines: 12, removedLines: 1 } },
        { ...base, eventId: "stream-complete", sequence: 8, type: "run.completed" as const }
      ].map((event, index) => ({ ...event, sequence: index + 1 })) as AgentEvent[];
      events.forEach((event) => listeners.forEach((listener) => listener(event)));
      return {
        data: {
          ...base,
          createdAt: "2026-07-31T00:00:00.000Z",
          events,
          idempotencyKey: options?.idempotencyKey ?? "missing-key",
          input: { message: "解释方法", mode: "qa" },
          status: "completed" as const
        },
        ok: true as const
      };
    }),
    subscribe: vi.fn((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    })
  };

  render(
    <AssistantPane
      agentClient={agentClient}
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{ importedCount: 1, selectedCount: 1, selectionLocked: true }}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "解释方法");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(await screen.findByText(/^已完成 ·/)).toBeInTheDocument();
  expect(screen.getAllByLabelText("AI 回复")).toHaveLength(1);
  const contextUsage = screen.getByRole("meter", { name: "上下文占用" });
  expect(contextUsage).toHaveAttribute("aria-valuenow", "4096");
  expect(contextUsage).toHaveAttribute("aria-valuemax", "16384");
  await user.hover(contextUsage);
  expect(await screen.findByRole("tooltip")).toHaveTextContent("上下文占用 约 25%");
  expect(screen.getByRole("tooltip")).toHaveTextContent("4,096 tokens");
  expect(screen.getByRole("tooltip")).toHaveTextContent("16,384 tokens");
  await user.unhover(contextUsage);
  expect(screen.getByLabelText("已保存的资产修改")).toHaveTextContent("已更新 CicN");
  await user.click(screen.getByRole("button", { name: "查看 Agent 执行过程" }));
  const streamStep = screen.getByRole("button", { name: "理解用户问题" });
  expect(streamStep).toHaveAttribute("aria-expanded", "false");
  await user.click(streamStep);
  expect(streamStep).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("先理解用户问题，再决定是否调用工具。")).toBeInTheDocument();
  expect(screen.getByText("结构生成完成")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "结构生成完成" }));
  expect(screen.getByText("结构生成工具已返回。")).toBeInTheDocument();
  const favorite = screen.getByRole("button", { name: "收藏回复" });
  await user.click(favorite);
  expect(screen.getByRole("button", { name: "取消收藏回复" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
});

test.each([
  ["needs_review", "已暂停 · 需要复核"],
  ["loop_exhausted", "已暂停 · 预算已用完"],
  ["interrupted", "研究已中断"]
] as const)("shows %s separately from a completed research task", async (reason, label) => {
  const user = userEvent.setup();
  const agentClient: FrontendAgentClient = {
    cancel: vi.fn(), close: vi.fn(), connect: vi.fn(), confirm: vi.fn(),
    getSession: () => ({ sessionId: "research-session", status: "active" }),
    send: vi.fn(async () => ({ ok: true as const, data: {
      apiVersion: "liteasy.agent/v1" as const, createdAt: "2026-10-11T00:00:00Z", idempotencyKey: "research-key", input: { message: "分析证据", mode: "qa" as const },
      sessionId: "research-session", runId: "research-run", status: "completed" as const,
      events: [{ apiVersion: "liteasy.agent/v1" as const, sessionId: "research-session", runId: "research-run", eventId: "research-answer", sequence: 1, emittedAt: "2026-10-11T00:00:01Z", type: "assistant.message" as const,
        message: "研究尚未完成，已保留待解决问题。", metadata: JSON.parse(JSON.stringify({ researchLoop: stopResearchTask(startResearchTask("research-run", "分析证据"), reason) })) }]
    } })), subscribe: vi.fn(() => vi.fn())
  };
  render(<AssistantPane agentClient={agentClient} onGenerateArtifact={() => "unused"} selectedSetStatus={{ importedCount: 1, selectedCount: 1, selectionLocked: true }} />);
  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "分析证据");
  await user.click(screen.getByRole("button", { name: "发送" }));
  expect(await screen.findByText(label, { exact: false })).toBeInTheDocument();
  expect(screen.queryByText(/^已完成 ·/)).not.toBeInTheDocument();
});

test("queues a follow-up and interrupts at the next SDK tool boundary", async () => {
  const user = userEvent.setup();
  const listeners = new Set<(event: AgentEvent) => void>();
  const sessionId = "session-queued-follow-up";
  const runId = "run-queued-follow-up";
  let firstIdempotencyKey = "";
  let resolveFirst: ((result: Awaited<ReturnType<FrontendAgentClient["send"]>>) => void) | undefined;
  let emitToolResult: (() => void) | undefined;
  const firstResult = new Promise<Awaited<ReturnType<FrontendAgentClient["send"]>>>(
    (resolve) => {
      resolveFirst = resolve;
    }
  );
  const baseEvent = {
    apiVersion: "liteasy.agent/v1" as const,
    emittedAt: "2026-09-02T00:00:00.000Z",
    runId,
    sessionId
  };
  const cancel = vi.fn(async () => {
    const cancelledEvent = {
      ...baseEvent,
      eventId: "queued-run-cancelled",
      reason: "后续消息在工具边界生效",
      sequence: 4,
      type: "run.cancelled" as const
    };
    const run = {
      apiVersion: "liteasy.agent/v1" as const,
      createdAt: "2026-09-02T00:00:00.000Z",
      events: [cancelledEvent],
      idempotencyKey: firstIdempotencyKey,
      input: { message: "第一条消息", mode: "qa" as const },
      runId,
      sessionId,
      status: "cancelled" as const
    };
    const result = { data: run, ok: true as const };
    resolveFirst?.(result);
    return result;
  });
  let sendCount = 0;
  const send = vi.fn((input, options) => {
    sendCount += 1;
    if (sendCount === 1) {
      firstIdempotencyKey = options?.idempotencyKey ?? "first-turn";
      const started = {
        ...baseEvent,
        eventId: "queued-run-started",
        idempotencyKey: firstIdempotencyKey,
        inputMode: "qa" as const,
        message: input.message,
        sequence: 1,
        type: "run.started" as const
      };
      const toolCall = {
        ...baseEvent,
        activityId: "queued-tool",
        detail: "正在调用工具",
        eventId: "queued-tool-call",
        kind: "tool_call" as const,
        label: "读取资料",
        sequence: 2,
        status: "running" as const,
        type: "manager.activity" as const
      };
      listeners.forEach((listener) => {
        listener(started);
        listener(toolCall);
      });
      emitToolResult = () => listeners.forEach((listener) => listener({
        ...baseEvent,
        activityId: "queued-tool",
        detail: "工具调用已经安全结束",
        eventId: "queued-tool-result",
        kind: "tool_result",
        label: "资料读取完成",
        sequence: 3,
        status: "completed",
        type: "manager.activity"
      }));
      return firstResult;
    }

    return Promise.resolve({
      data: {
        apiVersion: "liteasy.agent/v1" as const,
        createdAt: "2026-09-02T00:00:01.000Z",
        events: [{
          ...baseEvent,
          eventId: "queued-follow-up-answer",
          message: "第二条消息已经执行",
          runId: "run-queued-second",
          sequence: 1,
          type: "assistant.message" as const
        }],
        idempotencyKey: options?.idempotencyKey ?? "second-turn",
        input,
        runId: "run-queued-second",
        sessionId,
        status: "completed" as const
      },
      ok: true as const
    });
  });
  const agentClient = {
    cancel,
    close: vi.fn(),
    connect: vi.fn(),
    confirm: vi.fn(),
    getSession: () => ({ sessionId, status: "active" as const }),
    listPublicWorkflowAuditSummaries: vi.fn(),
    send,
    subscribe: vi.fn((listener: (event: AgentEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    })
  } as FrontendAgentClient;

  render(
    <AssistantPane
      agentClient={agentClient}
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{ importedCount: 0, selectedCount: 0, selectionLocked: false }}
    />
  );

  const composer = screen.getByPlaceholderText("输入你的问题或命令");
  await user.type(composer, "第一条消息");
  await user.click(screen.getByRole("button", { name: "发送" }));
  expect(composer).toHaveValue("");
  await user.type(composer, "第二条消息");
  expect(screen.queryByRole("combobox", { name: "生成风格" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "调整思考深度：均衡" }));
  const thinkingRules = await screen.findByRole("region", { name: "思考规矩" });
  expect(within(thinkingRules).getByRole("combobox", { name: "生成风格" })).toBeInTheDocument();
  fireEvent.change(screen.getByRole("slider", { name: "思考深度" }), { target: { value: "2" } });
  await user.click(screen.getByRole("combobox", { name: "生成风格" }));
  await user.click(screen.getByRole("option", { name: "深入" }));
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(composer).toHaveValue("");
  expect(screen.getByText("已暂存 · 当前工具调用结束后生效")).toBeInTheDocument();
  expect(send).toHaveBeenCalledTimes(1);

  await user.click(screen.getByRole("button", { name: "调整思考深度：熟虑" }));
  await user.click(screen.getByRole("combobox", { name: "生成风格" }));
  await user.click(screen.getByRole("option", { name: "点拨" }));
  await user.keyboard("{Escape}");
  await user.type(composer, "准备撤回的第三条消息");
  await user.click(screen.getByRole("button", { name: "发送" }));
  const thirdMessage = screen.getByText("准备撤回的第三条消息").closest("article");
  if (!thirdMessage) throw new Error("queued user message article not found");
  await user.click(within(thirdMessage).getByRole("button", { name: "撤回" }));
  expect(composer).toHaveValue("准备撤回的第三条消息");
  await user.click(screen.getByRole("button", { name: "调整思考深度：熟虑" }));
  await user.click(screen.getByRole("button", { name: "自定义系统提示词", exact: true }));
  expect(screen.getByRole("textbox", { name: "本次系统提示词" })).toHaveValue(presetGenerationPrompt("assistant", "hint"));
  await user.keyboard("{Escape}");
  expect(thirdMessage).not.toBeInTheDocument();
  await user.clear(composer);

  act(() => emitToolResult?.());

  await waitFor(() => expect(cancel).toHaveBeenCalledWith(
    runId,
    "用户终止了 AI 对话"
  ));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[1][0].systemPrompt).toBe(presetGenerationPrompt("assistant", "deep"));
  expect(send.mock.calls[1][0].thinkingDepth).toBe("deliberate");
  expect(await screen.findByText("第二条消息已经执行")).toBeInTheDocument();
  expect(screen.queryByText("已暂存 · 当前工具调用结束后生效")).not.toBeInTheDocument();
});


test("renders command result DSL after a theme command while keeping the empty launcher as default UI", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onApplyThemePreset={() => "已应用卡通风格。"}
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  expect(screen.getByLabelText("助手首页")).toBeInTheDocument();

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/让 UI 变成卡通风格");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(screen.queryByLabelText("助手首页")).not.toBeInTheDocument();
  expect(await screen.findByLabelText("动态界面：已应用卡通风格。")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "恢复默认" })).toBeInTheDocument();
  expect(screen.getByText(/执行审计：已回放 5 条 journal 事实。/)).toBeInTheDocument();
});

test("renders model-assisted command result DSL when the model returns valid UI JSON", async () => {
  const user = userEvent.setup();
  const settingsStore = createSettingsStore();
  settingsStore.apply({
    intent: "update_setting",
    target: "models.cloud_proxy_endpoint",
    value: "https://liteasy.example.com/model-proxy"
  });
  const modelTransport = vi.fn(async (request) => ({
    json: async () => ({
      answer: String(request.body).includes("只输出 UIDslDocument JSON")
        ? JSON.stringify({
            actions: [],
            audit: {
              createdAt: "2026-07-05T00:00:00.000Z",
              generatedBy: "model",
              model: "gpt-6.1-terra",
              traceId: "trace-model-runtime-ui"
            },
            dataSources: [],
            id: "ui-model-runtime-theme",
            intentPlanId: "plan-model-runtime-ui",
            root: {
              component: "StatusBanner",
              id: "model-status",
              props: {
                text: "模型生成运行时 UI",
                tone: "info"
              }
            },
            surface: "assistant",
            version: "liteasy-ui-dsl/v1"
          })
        : "not planner json",
      execution: {
        backend: "dev_cloud",
        mode: "live",
        provider: "openai"
      }
    }),
    ok: true,
    status: 200
  }));

  render(
    <AssistantPane
      modelTransport={modelTransport}
      onApplyThemePreset={() => "已应用卡通风格。"}
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
      settingsStore={settingsStore}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/让 UI 变成卡通风格");
  await user.click(screen.getByRole("button", { name: "发送" }));

  await waitFor(() => {
    expect(screen.getByText("模型生成运行时 UI")).toBeInTheDocument();
  });
  expect(modelTransport).toHaveBeenCalled();
});

test("renders model-assisted journal audit commentary after command execution", async () => {
  const user = userEvent.setup();
  const settingsStore = createSettingsStore();
  settingsStore.apply({
    intent: "update_setting",
    target: "models.cloud_proxy_endpoint",
    value: "https://liteasy.example.com/model-proxy"
  });
  const modelTransport = vi.fn(async (request) => {
    const body = String(request.body);
    return {
      json: async () => ({
        answer: body.includes("不改写 journal 事实")
          ? JSON.stringify({
              summary: "模型审计：journal 与动态 UI 事实一致。",
              verdict: "pass"
            })
          : JSON.stringify({
              actions: [],
              audit: {
                createdAt: "2026-07-05T00:00:00.000Z",
                generatedBy: "model",
                model: "gpt-6.1-terra",
                traceId: "trace-model-runtime-ui"
              },
              dataSources: [],
              id: "ui-model-runtime-theme",
              intentPlanId: "plan-model-runtime-ui",
              root: {
                component: "StatusBanner",
                id: "model-status",
                props: {
                  text: "模型生成运行时 UI",
                  tone: "info"
                }
              },
              surface: "assistant",
              version: "liteasy-ui-dsl/v1"
            }),
        execution: {
          backend: "dev_cloud",
          mode: "live",
          provider: "openai"
        }
      }),
      ok: true,
      status: 200
    };
  });

  render(
    <AssistantPane
      modelTransport={modelTransport}
      onApplyThemePreset={() => "已应用卡通风格。"}
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
      settingsStore={settingsStore}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/让 UI 变成卡通风格");
  await user.click(screen.getByRole("button", { name: "发送" }));

  await waitFor(() => {
    expect(screen.getByText(/模型审计：journal 与动态 UI 事实一致。/)).toBeInTheDocument();
  });
  expect(screen.getByText(/执行审计：已回放 5 条 journal 事实。/)).toBeInTheDocument();
  expect(
    modelTransport.mock.calls.some(([request]) =>
      String(request.body).includes("不改写 journal 事实")
    )
  ).toBe(true);
});

test("keeps a placeholder voice-input seam in the assistant composer", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await user.click(screen.getByRole("button", { name: "语音输入（预留）" }));

  expect(screen.getByText("语音输入接口已预留，当前版本请先使用文本输入。" )).toBeInTheDocument();
  expect(screen.getByPlaceholderText("输入你的问题或命令")).toHaveFocus();
});


test("answers qa mode without exposing runtime diagnostics by default", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 0,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await selectInitialAssistantMode(user, "问答");
  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "这篇论文讲了什么？");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(screen.getAllByText("这篇论文讲了什么？").length).toBeGreaterThan(0);
  expect(await screen.findByText(/云端回答：这篇论文讲了什么？/)).toBeInTheDocument();
  expect(screen.queryByLabelText("运行时上下文")).not.toBeInTheDocument();
  expect(screen.getByPlaceholderText("输入你的问题或命令")).toHaveAttribute(
    "title",
    "可以先直接对话来检查 AI 服务；需要论文分析时，从顶栏 AI 工作台选择论文，或用 @ 添加论文。"
  );
});

test("adds grounded user and assistant messages in qa mode when selected set is ready", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      importedChunksByPaperId={{
        "demo-1": [{
          page: 2,
          paperId: "demo-1",
          paperTitle: "ColBERT",
          snippet: "ColBERT uses contextualized late interaction for efficient retrieval.",
          summary: "ColBERT 使用上下文化后期交互完成高效检索。",
          tags: ["retrieval", "late interaction"]
        }]
      }}
      onGenerateArtifact={() => "unused"}
      selectedPapers={[{ id: "demo-1", title: "ColBERT" }]}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await selectInitialAssistantMode(user, "问答");
  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "总结这篇论文的核心方法");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(screen.getAllByText("总结这篇论文的核心方法").length).toBeGreaterThan(0);
  expect(await screen.findByText(/云端回答：总结这篇论文的核心方法/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /篇来源/ }));
  await user.click(screen.getByRole("button", { name: "查看全部证据" }));
  expect(screen.getAllByText(/第 2 页/).length).toBeGreaterThan(0);
  expect(screen.queryByText(/demo-1 p\.2/)).not.toBeInTheDocument();
  expect(screen.queryByText(/审计模型|审计评分/)).not.toBeInTheDocument();
  expect(screen.getByText("未逐条核验")).toBeInTheDocument();
});

test("archives the current assistant session when starting a new one", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/关闭联网推荐");
  await user.click(screen.getByRole("button", { name: "发送" }));

  await screen.findByText(/已更新 联网推荐：false/);

  await user.click(screen.getByRole("button", { name: "新建" }));

  expect(screen.queryByText("关闭联网推荐")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "历史" }));

  expect(screen.getByLabelText("历史会话面板")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "打开会话：/关闭联网推荐" })).toBeInTheDocument();
  await user.hover(screen.getByLabelText("历史会话面板").querySelector("time")!);
  expect(screen.getByLabelText("历史会话面板").querySelector("time")).toHaveAttribute("dateTime");
  expect(screen.queryByText(/条消息 · 命令/)).not.toBeInTheDocument();
});

test("restores an archived assistant session from history", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/关闭联网推荐");
  await user.click(screen.getByRole("button", { name: "发送" }));
  await user.click(screen.getByRole("button", { name: "新建" }));
  await user.click(screen.getByRole("button", { name: "历史" }));

  await user.click(screen.getByRole("button", { name: "打开会话：/关闭联网推荐" }));

  expect(screen.queryByLabelText("历史会话面板")).not.toBeInTheDocument();
  expect(screen.getByLabelText("当前会话")).toHaveAttribute("data-session-kind", "conversation");
  expect(screen.getAllByText("/关闭联网推荐").length).toBeGreaterThan(0);
  expect(await screen.findByText(/已更新 联网推荐：false/)).toBeInTheDocument();
});

test("starts a separate session from the session toolbar", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/关闭联网推荐");
  await user.click(screen.getByRole("button", { name: "发送" }));

  await user.click(screen.getByRole("button", { name: "新建" }));

  expect(screen.queryByRole("log", { name: "对话消息" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("助手首页")).toBeInTheDocument();
  expect(within(screen.getByLabelText("助手首页")).getByRole("button", { name: "打开会话：/关闭联网推荐" })).toHaveTextContent("/关闭联网推荐");

  await user.click(screen.getByRole("button", { name: "历史" }));

  expect(screen.getByRole("button", { name: "打开会话：/关闭联网推荐" })).toBeInTheDocument();
  await user.hover(screen.getByLabelText("历史会话面板").querySelector("time")!);
  expect(screen.getByLabelText("历史会话面板").querySelector("time")).toHaveAttribute("dateTime");
  expect(screen.queryByText(/条消息 · 命令/)).not.toBeInTheDocument();
});

test("keeps session actions separate from the unified composer command entry", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/关闭联网推荐");
  await user.click(screen.getByRole("button", { name: "发送" }));

  const sessionActions = screen.getByLabelText("会话操作");

  expect(within(sessionActions).getByRole("button", { name: "新建" })).toBeInTheDocument();
  expect(within(screen.getByRole("group", { name: "对话顶栏" })).getByRole("button", { name: "历史" })).toBeInTheDocument();
  expect(within(sessionActions).queryByRole("button", { name: "命令" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("对话模式切换")).not.toBeInTheDocument();
  expect(screen.getByPlaceholderText("输入你的问题或命令")).toHaveAttribute(
    "title",
    "普通输入会结合 PDF 选区或当前文献上下文回答。"
  );
});

test("executes natural language command aliases through safe actions", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/别再联网推荐了");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(screen.getAllByText("/别再联网推荐了").length).toBeGreaterThan(0);
  expect(await screen.findByText(/已更新 联网推荐：false/)).toBeInTheDocument();
});

test("records command execution feedback in message history", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/关闭联网推荐");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(screen.getAllByText("/关闭联网推荐").length).toBeGreaterThan(0);
  expect(screen.getByText(/已更新 联网推荐：false/)).toBeInTheDocument();
});

test("uses the user question to retrieve a different cited chunk", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      importedChunksByPaperId={{
        "demo-2": [{
          page: 4,
          paperId: "demo-2",
          paperTitle: "Survey of Vector Database Management Systems",
          snippet: "vector database management systems organize vector indexes and query processing",
          summary: "向量数据库管理系统组织向量索引与查询处理。",
          tags: ["vector database management systems"]
        }]
      }}
      onGenerateArtifact={() => "unused"}
      selectedPapers={[
        {
          id: "demo-2",
          title: "Survey of Vector Database Management Systems"
        }
      ]}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await selectInitialAssistantMode(user, "问答");
  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "这篇综述如何定义向量数据库系统？");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(await screen.findByText(/云端回答：这篇综述如何定义向量数据库系统？/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /篇来源/ }));
  await user.click(screen.getByRole("button", { name: "查看全部证据" }));
  expect(screen.getAllByText(/第 4 页/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/vector database management systems/).length).toBeGreaterThan(0);
});

test("routes qa generation through the cloud-governed model gateway by default", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      importedChunksByPaperId={{
        "demo-2": [
          {
            page: 4,
            paperId: "demo-2",
            paperTitle: "Survey of Vector Database Management Systems",
            snippet: "vector database management systems manage unstructured data embeddings with indexes and query processing",
            summary: "向量数据库管理系统围绕向量表示、索引和查询处理组织能力。",
            tags: ["向量数据库管理系统", "索引", "查询处理"]
          }
        ]
      }}
      onGenerateArtifact={() => "unused"}
      selectedPapers={[
        {
          id: "demo-2",
          title: "Survey of Vector Database Management Systems"
        }
      ]}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await selectInitialAssistantMode(user, "问答");
  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "这篇综述如何定义向量数据库系统？");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(await screen.findByText(/云端回答：这篇综述如何定义向量数据库系统？/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "生成信息" }));
  expect(screen.getByText("使用模型：云端模型")).toBeInTheDocument();
});

test("lets users edit a previous prompt and replaces the following answer", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      selectedPapers={[
        {
          id: "demo-1",
          title: "ColBERT: Efficient and Effective Passage Search via Contextualized Late Interaction over BERT"
        }
      ]}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await selectInitialAssistantMode(user, "问答");
  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "总结这篇论文的核心方法");
  await user.click(screen.getByRole("button", { name: "发送" }));
  expect(await screen.findByText(/云端回答：总结这篇论文的核心方法/)).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "编辑消息" }));

  expect(screen.getByPlaceholderText("输入你的问题或命令")).toHaveValue("总结这篇论文的核心方法");

  await user.clear(screen.getByPlaceholderText("输入你的问题或命令"));
  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "这篇论文的实验结论是什么？");
  await user.click(screen.getByRole("button", { name: "更新并发送" }));

  expect(screen.queryByText("总结这篇论文的核心方法")).not.toBeInTheDocument();
  expect(screen.queryByText(/云端回答：总结这篇论文的核心方法/)).not.toBeInTheDocument();
  expect(screen.getAllByText("这篇论文的实验结论是什么？").length).toBeGreaterThan(0);
  expect(await screen.findByText(/云端回答：这篇论文的实验结论是什么？/)).toBeInTheDocument();
});

test("regenerates the latest model answer from the previous user prompt", async () => {
  const user = userEvent.setup();
  const settingsStore = createSettingsStore();
  const answers = ["第一次模型回答", "第二次模型回答"];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      json: async () => ({
        audit: {
          model: "gpt-6.1-terra",
          rationale: "测试审计通过。",
          score: 0.9,
          verdict: "pass"
        }
      }),
      ok: true,
      status: 200
    }))
  );
  settingsStore.apply({
    intent: "update_setting",
    target: "models.cloud_proxy_endpoint",
    value: "https://liteasy.example.com/model-proxy"
  });

  render(
    <AssistantPane
      modelTransport={async () => ({
        json: async () => ({
          answer: answers.shift() ?? "备用模型回答",
          execution: {
            backend: "dev_cloud",
            mode: "live",
            provider: "openai"
          }
        }),
        ok: true,
        status: 200
      })}
      onGenerateArtifact={() => "unused"}
      selectedPapers={[
        {
          id: "demo-1",
          title: "ColBERT: Efficient and Effective Passage Search via Contextualized Late Interaction over BERT"
        }
      ]}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
      settingsStore={settingsStore}
    />
  );

  await selectInitialAssistantMode(user, "问答");
  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "总结这篇论文的核心方法");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(await screen.findByText(/第一次模型回答/)).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "重新生成回复" }));

  await waitFor(() => {
    expect(screen.queryByText(/第一次模型回答/)).not.toBeInTheDocument();
  });
  expect(await screen.findByText(/第二次模型回答/)).toBeInTheDocument();
});

test("clears the composer immediately after sending a model request", async () => {
  const user = userEvent.setup();
  const settingsStore = createSettingsStore();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      json: async () => ({
        audit: {
          model: "gpt-6.1-terra",
          rationale: "测试审计通过。",
          score: 0.9,
          verdict: "pass"
        }
      }),
      ok: true,
      status: 200
    }))
  );
  let resolveAnswer: ((value: {
    answer: string;
    execution: {
      backend: "dev_cloud";
      mode: "live";
      provider: "openai";
    };
  }) => void) | undefined;
  const modelTransport = vi.fn(
    async () =>
      ({
        json: async () =>
          new Promise((resolve) => {
            resolveAnswer = resolve;
          }),
        ok: true,
        status: 200
      }) as const
  );
  settingsStore.apply({
    intent: "update_setting",
    target: "models.cloud_proxy_endpoint",
    value: "https://liteasy.example.com/model-proxy"
  });

  render(
    <AssistantPane
      modelTransport={modelTransport}
      onGenerateArtifact={() => "unused"}
      selectedPapers={[
        {
          id: "demo-1",
          title: "ColBERT: Efficient and Effective Passage Search via Contextualized Late Interaction over BERT"
        }
      ]}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
      settingsStore={settingsStore}
    />
  );

  await selectInitialAssistantMode(user, "问答");
  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "总结这篇论文的核心方法");
  await user.click(screen.getByRole("button", { name: "发送" }));
  expect(screen.getByPlaceholderText("输入你的问题或命令")).toHaveValue("");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(modelTransport).toHaveBeenCalledTimes(1);
  expect(screen.getAllByText("总结这篇论文的核心方法").length).toBeGreaterThan(0);

  resolveAnswer?.({
    answer: "模型回答",
    execution: {
      backend: "dev_cloud",
      mode: "live",
      provider: "openai"
    }
  });

  expect(await screen.findByText(/模型回答/)).toBeInTheDocument();
});

test("shows a readable assistant error when the model backend is unavailable", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("network down");
    })
  );

  const user = userEvent.setup();
  const settingsStore = createSettingsStore();
  settingsStore.apply({
    intent: "update_setting",
    target: "models.cloud_proxy_endpoint",
    value: "https://liteasy.example.com/model-proxy"
  });

  render(
    <AssistantPane
      modelTransport={async () => {
        throw new Error("network down");
      }}
      onGenerateArtifact={() => "unused"}
      selectedPapers={[
        {
          id: "demo-2",
          title: "Survey of Vector Database Management Systems"
        }
      ]}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
      settingsStore={settingsStore}
    />
  );

  await selectInitialAssistantMode(user, "问答");
  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "这篇综述如何定义向量数据库系统？");
  await user.click(screen.getByRole("button", { name: "发送" }));

  await waitFor(() => {
    expect(screen.getByText("暂时无法回复，请稍后重试。")).toBeInTheDocument();
  });
  expect(screen.queryByText(/错误编号|追踪编号|诊断编号/)).not.toBeInTheDocument();
  expect(screen.queryByText(/network down/)).not.toBeInTheDocument();
});

test("shows current command examples including organization and recommendation actions", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 0,
        selectedCount: 0,
        selectionLocked: false
      }}
    />
  );

  await selectInitialAssistantMode(user, "命令");

  expect(screen.getByPlaceholderText("输入你的问题或命令")).toHaveAttribute(
    "title",
    "输入 / 开始软件命令；普通输入会结合 PDF 选区或当前文献上下文回答。"
  );
});

test("resolves short command follow-up phrases from the previous ambiguous command", async () => {
  const user = userEvent.setup();
  const onApplyPanelAction = vi.fn(() => "已打开组织面板。");

  render(
    <AssistantPane
      onApplyPanelAction={onApplyPanelAction}
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
    />
  );

  await selectInitialAssistantMode(user, "命令");
  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "打开组织");
  await user.click(screen.getByRole("button", { name: "发送" }));

  await waitFor(() => {
    expect(screen.getByText(/请选择要执行的动作/)).toBeInTheDocument();
  });

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/组织面板");
  await user.click(screen.getByRole("button", { name: "发送" }));

  await waitFor(() => {
    expect(onApplyPanelAction).toHaveBeenCalledWith({
      operation: "open",
      panel: "organization"
    });
  });
  expect(screen.getByText("已打开组织面板。")).toBeInTheDocument();
});

test("routes command mode through runtime confirmation before profile sampling changes", async () => {
  const user = userEvent.setup();
  const settingsStore = createSettingsStore();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      profileUnlocked={true}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
      settingsStore={settingsStore}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/开启用户画像");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(screen.getAllByText("/开启用户画像").length).toBeGreaterThan(0);
  expect(screen.getByText("用户画像会影响个性化采样与后续回答策略，请确认后再开启。")).toBeInTheDocument();
  expect(settingsStore.getState()["profile.enabled"]).toBe(false);
});

test("continues a confirmed command from the human confirmation UI", async () => {
  const user = userEvent.setup();
  const settingsStore = createSettingsStore();

  render(
    <AssistantPane
      onGenerateArtifact={() => "unused"}
      profileUnlocked={true}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 1,
        selectionLocked: true
      }}
      settingsStore={settingsStore}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/开启用户画像");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(settingsStore.getState()["profile.enabled"]).toBe(false);

  await user.click(screen.getByRole("button", { name: "确认执行" }));

  await waitFor(() => {
    expect(settingsStore.getState()["profile.enabled"]).toBe(true);
  });
  expect(screen.getByText("已更新 用户画像：true")).toBeInTheDocument();
});

test("renders the expandable runtime context panel inside the assistant", async () => {
  const user = userEvent.setup();

  render(
    <AssistantPane
      developerDiagnostics
      onGenerateArtifact={() => "unused"}
      profileUnlocked={true}
      runtimeOrganizationName="Liteasy AI Reading Lab"
      runtimeWorkspace={{
        rootPath: "/tmp/LiteasyLibrary",
        type: "local_library"
      }}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 2,
        selectionLocked: true
      }}
    />
  );

  expect(
    screen.getByText("上下文 · 选中 2 篇 · 已锁定 · 已导入 1/2 · 云账号已连接 · 画像关闭")
  ).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /运行时上下文/ }));

  expect(screen.getByText("Selection")).toBeInTheDocument();
  expect(screen.getByText("需导入")).toBeInTheDocument();
  expect(screen.getByText("本地文献库 · /tmp/LiteasyLibrary")).toBeInTheDocument();
  expect(screen.getByText("已连接 · Liteasy AI Reading Lab")).toBeInTheDocument();
});

test("uses runtime context readiness before starting a mind map from the assistant", async () => {
  const user = userEvent.setup();
  const onGenerateArtifact = vi.fn(() => "已开始思维导图分析。");

  render(
    <AssistantPane
      onGenerateArtifact={onGenerateArtifact}
      selectedSetStatus={{
        importedCount: 1,
        selectedCount: 2,
        selectionLocked: true
      }}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/生成思维导图");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(await screen.findByText("请先导入当前选中文献集，再生成思维导图。")).toBeInTheDocument();
  expect(onGenerateArtifact).not.toHaveBeenCalled();
});

test("shows semantic command plan previews in command mode", async () => {
  const user = userEvent.setup();
  const onApplyLayoutPreset = vi.fn(() => "已切换为双栏布局。");

  render(
    <AssistantPane
      onApplyLayoutPreset={onApplyLayoutPreset}
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 0,
        selectedCount: 0,
        selectionLocked: false
      }}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/把窗口切分成两个");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(await screen.findByText("计划：切换为双栏布局")).toBeInTheDocument();
  expect(await screen.findByText("已切换为双栏布局。")).toBeInTheDocument();
  expect(onApplyLayoutPreset).toHaveBeenCalledWith({
    preset: "two_column"
  });
});

test("uses the model semantic planner for command mode when it returns valid JSON", async () => {
  const user = userEvent.setup();
  const settingsStore = createSettingsStore();
  settingsStore.apply({
    intent: "update_setting",
    target: "models.cloud_proxy_endpoint",
    value: "https://liteasy.example.com/model-proxy"
  });
  const onApplyThemePreset = vi.fn(() => "已应用卡通风格。");

  render(
    <AssistantPane
      modelTransport={async () => ({
        json: async () => ({
          answer: JSON.stringify({
            actions: [
              {
                actionId: "theme.apply_preset",
                input: {
                  preset: "playful",
                  tone: "cartoon"
                }
              }
            ],
            confidence: "high",
            intentId: "theme.apply",
            planId: "model-plan-theme",
            requiredContext: [],
            requiresConfirmation: false,
            riskLevel: "low",
            summary: "应用卡通风格"
          }),
          execution: {
            backend: "dev_cloud",
            mode: "live",
            provider: "openai"
          }
        }),
        ok: true,
        status: 200
      })}
      onApplyThemePreset={onApplyThemePreset}
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 0,
        selectedCount: 0,
        selectionLocked: false
      }}
      settingsStore={settingsStore}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/让界面像儿童科普书");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(await screen.findByText("计划：应用卡通风格")).toBeInTheDocument();
  expect(await screen.findByText("已应用卡通风格。")).toBeInTheDocument();
  expect(onApplyThemePreset).toHaveBeenCalledWith({
    preset: "playful",
    tone: "cartoon"
  });
});

test("falls back to the local semantic planner when model command planning fails", async () => {
  const user = userEvent.setup();
  const settingsStore = createSettingsStore();
  settingsStore.apply({
    intent: "update_setting",
    target: "models.cloud_proxy_endpoint",
    value: "https://liteasy.example.com/model-proxy"
  });
  const onApplyLayoutPreset = vi.fn(() => "已切换为双栏布局。");

  render(
    <AssistantPane
      modelTransport={async () => ({
        json: async () => ({
          answer: "bad-json",
          execution: {
            backend: "dev_cloud",
            mode: "live",
            provider: "openai"
          }
        }),
        ok: true,
        status: 200
      })}
      onApplyLayoutPreset={onApplyLayoutPreset}
      onGenerateArtifact={() => "unused"}
      selectedSetStatus={{
        importedCount: 0,
        selectedCount: 0,
        selectionLocked: false
      }}
      settingsStore={settingsStore}
    />
  );

  await user.type(screen.getByPlaceholderText("输入你的问题或命令"), "/把窗口切分成两个");
  await user.click(screen.getByRole("button", { name: "发送" }));

  expect(await screen.findByText("计划：切换为双栏布局")).toBeInTheDocument();
  expect(await screen.findByText("已切换为双栏布局。")).toBeInTheDocument();
  expect(onApplyLayoutPreset).toHaveBeenCalledWith({
    preset: "two_column"
  });
});


function lazyPaperAgentFixture() {
  const prepare = vi.fn(async (_paperIds: string[]): Promise<void> => undefined);
  const paperRef = { objectId: "cicada-metadata", revision: "metadata-v1" };
  const fulltextRef = { objectId: "cicada-fulltext", revision: "fulltext-v1" };
  const noteRef = { objectId: "cicn-note", revision: "note-v1" };
  const captureMetadata = vi.fn(async (_paperIds: string[]) => [paperRef]);
  const captureFulltext = vi.fn(async (_paperIds: string[]) => [fulltextRef]);
  const resolvePath = vi.fn(async (path: string) => {
    const isPaper = path.startsWith("liteasy://papers/");
    const ref = isPaper ? paperRef : noteRef;
    return [{ ref, refs: [ref], title: isPaper ? "Cicada" : "CicN", kind: isPaper ? "source.document" : "content.note" }];
  });
  const api = createAgentApplicationService({ supportsObjectContext: true,
    resolveContext: () => ({}), executeCommand: () => ({ events: [], settingsChanged: false }),
    executeKnowledge: async () => ({ message: "已收到资料索引，将按需读取。" }) });
  const submit = vi.spyOn(api, "submitTurn");
  const port = { scopeId: "local", resolveLiteasyPath: resolvePath, capturePaperContext: captureMetadata,
    capturePaperFulltextContext: captureFulltext } as unknown as ObjectWorkbenchPort;
  return { prepare, paperRef, fulltextRef, noteRef, captureMetadata, captureFulltext, resolvePath,
    submit, port, client: createFrontendAgentClient(api) };
}

test.each(["mention", "path"] as const)("lazy paper %s forwards identity without parsing the PDF before a normal question", async (source) => {
  const fixture = lazyPaperAgentFixture();
  render(<ObjectWorkbenchContext.Provider value={fixture.port}>
    <AssistantPane lazyPaperContext agentClient={fixture.client} availablePapers={[{ id: "cicada", title: "Cicada" }]}
      onGenerateArtifact={() => "unused"} onPreparePapersForContext={fixture.prepare}
      selectedSetStatus={{ importedCount: 0, selectedCount: 0, selectionLocked: false }} />
  </ObjectWorkbenchContext.Provider>);
  const user = userEvent.setup();
  const input = screen.getByPlaceholderText("输入你的问题或命令");
  if (source === "mention") {
    await user.type(input, "@Cic");
    await user.click(screen.getByRole("button", { name: /Cicada.*PDF 文献/ }));
  } else {
    fireEvent.paste(input, { clipboardData: { getData: () => "liteasy://papers/cicada?scope=local" } });
  }
  expect(await screen.findByRole("button", { name: "预览上下文：Cicada" })).toBeInTheDocument();
  expect(fixture.prepare).not.toHaveBeenCalled();
  await user.type(input, "先介绍一下这篇论文");
  await user.click(screen.getByRole("button", { name: "发送" }));
  expect(await screen.findByText("已收到资料索引，将按需读取。")).toBeInTheDocument();
  expect(fixture.prepare).not.toHaveBeenCalled();
  expect(fixture.captureFulltext).not.toHaveBeenCalled();
  const request = fixture.submit.mock.calls[0][0];
  if (source === "mention") expect(request.attachments).toEqual([{ name: "Cicada", source: "paper", uri: "liteasy://paper/cicada" }]);
  else expect(request.contextRefs).toEqual([fixture.paperRef]);
});

test.each([["生成PPT", "ppt"], ["/制作提纲", "tree"]] as const)("lazy paper mode still prepares full text for mixed-context %s", async (command, type) => {
  const fixture = lazyPaperAgentFixture();
  const generate = vi.fn(() => "已启动产物生成。");
  let finishPrepare!: () => void;
  fixture.prepare.mockImplementationOnce(() => new Promise<void>((resolve) => { finishPrepare = resolve; }));
  render(<ObjectWorkbenchContext.Provider value={fixture.port}>
    <AssistantPane lazyPaperContext agentClient={fixture.client}
      selectedPapers={[{ id: "cicada", title: "Cicada" }]} onGenerateArtifact={generate}
      onPreparePapersForContext={fixture.prepare}
      selectedSetStatus={{ importedCount: 0, selectedCount: 1, selectionLocked: true }} />
  </ObjectWorkbenchContext.Provider>);
  const user = userEvent.setup();
  const input = screen.getByPlaceholderText("输入你的问题或命令");
  fireEvent.paste(input, { clipboardData: { getData: () => "liteasy://objects/cicn-note?scope=local&revision=note-v1" } });
  expect(await screen.findByRole("button", { name: "预览上下文：CicN" })).toBeInTheDocument();
  await user.type(input, command);
  await user.click(screen.getByRole("button", { name: "发送" }));
  if (type === "ppt") await user.click(await screen.findByRole("button", { name: "生成 PPT" }));
  await waitFor(() => expect(fixture.prepare).toHaveBeenCalledWith(["cicada"]));
  expect(fixture.captureFulltext).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
  await act(async () => { finishPrepare(); });
  await waitFor(() => expect(generate).toHaveBeenCalledWith(type, ["cicada"], expect.any(String), [fixture.noteRef, fixture.fulltextRef], generationPromptTasks[type].prompt, expect.objectContaining({ kind: "conversation_action", parentConversationId: expect.any(String), triggerMessageId: expect.any(String) })));
  expect(fixture.captureFulltext).toHaveBeenCalledWith(["cicada"]);
  expect(fixture.captureMetadata).not.toHaveBeenCalled();
  expect(fixture.submit).not.toHaveBeenCalled();
});

test("opens settings from the single conversation toolbar without creating a message", async () => {
  const onApplyPanelAction = vi.fn(() => "已打开设置");
  render(<AssistantPane onGenerateArtifact={() => "unused"} onApplyPanelAction={onApplyPanelAction}
    selectedSetStatus={{ importedCount: 0, selectedCount: 0, selectionLocked: false }} />);
  const header = screen.getByRole("group", { name: "对话顶栏" });
  expect(within(header).queryByText("普通对话")).not.toBeInTheDocument();
  await userEvent.setup().click(within(header).getByRole("button", { name: "更多会话操作" }));
  await userEvent.setup().click(screen.getByRole("menuitem", { name: "对话设置" }));
  expect(onApplyPanelAction).toHaveBeenCalledExactlyOnceWith({ operation: "open", panel: "settings" });
  expect(screen.getByLabelText("助手首页")).toBeInTheDocument();
});
