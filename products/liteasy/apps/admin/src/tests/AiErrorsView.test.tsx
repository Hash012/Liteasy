import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { AiErrorsView } from "../AiErrorsView";
import type { AdminApiClient } from "../api";

afterEach(cleanup);

test("drills from automatic classification through a specific trace and its operation", async () => {
  const at = new Date(Date.now() - 10_000).toISOString();
  const traceId = "trace_f292730f-3478-4cab-884f-ad368cd1a297";
  const group = { feature: "visualization", mode: "visualization", phase: "execution", code: "partial_generation_failed" };
  const aiErrorSummary = vi.fn(async () => ({
    attempts: 2, accounts: 1, trend: [], groups: [{
      ...group, attempts: 2, accounts: 1, reason: "可视化任务部分失败", firstAt: at, lastAt: at, topRoute: "raster", topVersion: null
    }]
  }));
  const aiErrorDetails = vi.fn(async () => ({ items: [{
    ...group, id: "error", subjectId: "reader-1", operationId: "operation-1", attemptId: "attempt-1", origin: "server",
    occurredAt: at, traceId, httpStatus: null, recoveredAt: null, route: "raster", version: null,
    outcome: "failed" as const, durationMs: 12_000, capability: "visualization"
  }], next: null }));
  const user = userEvent.setup();
  render(<AiErrorsView api={{ aiErrorSummary, aiErrorDetails } as unknown as AdminApiClient} initial={{ feature: "visualization" }} />);
  const trend = await screen.findByRole("button", { name: /错误趋势/ });
  expect(trend).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("list", { name: "按时段统计的错误尝试数" })).toBeVisible();
  await user.click(trend);
  expect(trend).toHaveAttribute("aria-expanded", "false");
  await user.click(await screen.findByRole("button", { name: "可视化任务部分失败" }));
  expect(aiErrorSummary).toHaveBeenCalledWith(expect.objectContaining({ feature: "visualization" }), expect.any(AbortSignal));
  expect(aiErrorDetails).toHaveBeenLastCalledWith(expect.objectContaining(group), expect.any(AbortSignal));
  const details = await screen.findByRole("table", { name: "AI 错误明细" });
  expect(within(details).getByText(traceId)).toBeVisible();
  expect(within(details).getByText("reader-1")).toBeVisible();
  await user.click(within(details).getByRole("button", { name: "查看操作" }));
  expect(aiErrorDetails).toHaveBeenLastCalledWith(expect.objectContaining({
    subjectId: "reader-1", operationId: "operation-1", origin: "server", mode: "visualization", code: undefined
  }), expect.any(AbortSignal));
  const timeline = await screen.findByRole("table", { name: "AI 操作时间线" });
  expect(timeline).toBeVisible();
  expect(within(timeline).getByText(/失败耗时 12\.0 秒/)).toBeVisible();
  await user.type(screen.getByRole("textbox", { name: "Trace ID" }), "invalid");
  expect(screen.getByRole("button", { name: "查询" })).toBeDisabled();
  await user.clear(screen.getByRole("textbox", { name: "Trace ID" }));
  await user.type(screen.getByRole("textbox", { name: "Trace ID" }), traceId);
  await user.click(screen.getByRole("button", { name: "查询" }));
  expect(aiErrorDetails).toHaveBeenLastCalledWith(expect.objectContaining({ traceId }), expect.any(AbortSignal));
});

test("selects the unbounded time range and submits an empty preset", async () => {
  const aiErrorSummary = vi.fn(async () => ({ attempts: 0, accounts: 0, trend: [], groups: [] }));
  const aiErrorDetails = vi.fn(async () => ({ items: [], next: null }));
  const user = userEvent.setup();
  render(<AiErrorsView api={{ aiErrorSummary, aiErrorDetails } as unknown as AdminApiClient} initial={{}} />);

  const timeRange = await screen.findByRole("combobox", { name: "时间范围" });
  await user.click(timeRange);
  await user.click(await screen.findByRole("option", { name: "全部" }));
  expect(timeRange).toHaveTextContent("全部");
  await user.click(screen.getByRole("button", { name: "查询" }));

  expect(aiErrorSummary).toHaveBeenLastCalledWith(expect.objectContaining({ from: "", to: "" }), expect.any(AbortSignal));
});

test("shows task statistics and timeline lifecycle details when supplied", async () => {
  const at = new Date(Date.now() - 10_000).toISOString();
  const aiErrorSummary = vi.fn(async () => ({ attempts: 1, accounts: 1, trend: [], groups: [{
    feature: "assistant", mode: "cloud", phase: "execution", code: "diagnostic", attempts: 1, accounts: 1,
    reason: "示例错误", firstAt: at, lastAt: at, topRoute: null, topVersion: null
  }], taskStats: [
    { capability: "tree", succeeded: 8, failed: 2, cancelled: 1, running: 3, p50Ms: 1_500, p95Ms: 4_500 }
  ] }));
  const aiErrorDetails = vi.fn(async () => ({ items: [{
    feature: "assistant", mode: "cloud", phase: "execution", code: "", id: "evt", subjectId: "reader-1",
    operationId: "op-1", attemptId: "attempt-1", origin: "server" as const, occurredAt: at, reason: "",
    traceId: null, httpStatus: null, version: null, route: null, recoveredAt: null,
    outcome: "succeeded" as const, durationMs: 1_250, capability: "tree"
  }], next: null }));
  const user = userEvent.setup();
  render(<AiErrorsView api={{ aiErrorSummary, aiErrorDetails } as unknown as AdminApiClient} initial={{}} />);

  const stats = await screen.findByRole("table", { name: "AI 任务运行统计" });
  expect(within(stats).getByText("80.0%")).toBeVisible();
  expect(within(stats).getByText("1.5 秒／4.5 秒")).toBeVisible();
});
