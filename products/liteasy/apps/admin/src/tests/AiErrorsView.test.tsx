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
    occurredAt: at, traceId, httpStatus: null, recoveredAt: null, route: "raster", version: null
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
  expect(await screen.findByRole("table", { name: "AI 操作时间线" })).toBeVisible();
  await user.type(screen.getByRole("textbox", { name: "Trace ID" }), "invalid");
  expect(screen.getByRole("button", { name: "查询" })).toBeDisabled();
  await user.clear(screen.getByRole("textbox", { name: "Trace ID" }));
  await user.type(screen.getByRole("textbox", { name: "Trace ID" }), traceId);
  await user.click(screen.getByRole("button", { name: "查询" }));
  expect(aiErrorDetails).toHaveBeenLastCalledWith(expect.objectContaining({ traceId }), expect.any(AbortSignal));
});
