import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { AdminApiClient } from "../api";
import { VisualizationDashboardView } from "../VisualizationDashboardView";

afterEach(cleanup);

test("drills from a failed day's column into that day's server-side failure query", async () => {
  const day = "2026-08-11";
  const visualizationDashboard = vi.fn(async () => ({
    asOf: `${day}T12:00:00Z`,
    days: [{ day, total: 3, succeeded: 1, failed: 2, cancelled: 0, omitted: 0, unfinished: 0 }],
    queue: { queued: 3, running: 1, cancelRequested: 0 },
    routes: [], artifacts: [], usage: { settled: "0", reserved: "0", released: "0", cacheReuse: 0 },
    costs: [], coverage: { total: 0, recorded: 0 }
  }));
  const visualizationDashboardDetails = vi.fn(async () => ({ items: [{
    id: "req-1", state: "failed", subjectId: "user-1", reason: "provider_failed",
    traceId: "trace_req_1", createdAt: `${day}T01:00:00Z`
  }], next: null }));
  const visualizationFeedback = vi.fn(async () => ({ summary: [], items: [], next: null }));
  const user = userEvent.setup();
  render(<VisualizationDashboardView api={{ visualizationDashboard, visualizationDashboardDetails, visualizationFeedback } as unknown as AdminApiClient}
    principal={{ subjectId: "admin", roles: ["platform_admin"], authenticationFresh: true, grants: [] }} />);
  expect(await screen.findByText(/成功 1 \/ 成功及失败 3/)).toBeVisible();
  const statistics = screen.getByRole("button", { name: "查看每日统计表" });
  expect(statistics).toHaveAttribute("aria-expanded", "false");
  await user.click(statistics);
  expect(screen.getByRole("table")).toBeVisible();
  await user.click(screen.getByRole("button", { name: `${day} 失败 2 条` }));
  expect(await screen.findByRole("heading", { name: "失败请求明细" })).toBeVisible();
  expect(visualizationDashboardDetails).toHaveBeenCalledWith(
    { from: day, to: day, kind: "requests", state: "failed" }, expect.any(AbortSignal)
  );
  const request = await screen.findByRole("button", { name: /供应商调用失败/ });
  expect(request).toHaveAttribute("aria-expanded", "false");
  await user.click(request);
  expect(await screen.findByText(/Trace trace_req_1/)).toBeVisible();
});

test("shows effective raster chain, separate usage and bounded failure diagnostics", async () => {
  const day = "2026-08-11";
  const user = userEvent.setup();
  const api = {
    visualizationDashboard: vi.fn(async () => ({
      asOf: `${day}T12:00:00Z`, days: [{ day, total: 1, succeeded: 0, failed: 1, cancelled: 0, omitted: 0, unfinished: 0 }],
      queue: { queued: 0, running: 0, cancelRequested: 0 }, routes: [], artifacts: [],
      effectiveRoutes: [{ modality: "raster_illustration", structuredRouteId: "llm-route", structuredModel: "llm-model",
        imageRouteId: "image-route", imageModel: "image-model" }],
      usage: { settled: "40012", reserved: "50", released: "0", confirmedTokens: "12", convertedTokens: "40000", pendingTokens: "50", cacheReuse: 0 },
      costs: [], coverage: { total: 0, recorded: 0 }
    })),
    visualizationDashboardDetails: vi.fn(async () => ({ items: [{ id: "req-1", state: "failed", subjectId: "user-1",
      reason: "provider_timeout", failureStage: "generate", failureCode: "visualization_provider_timeout", createdAt: `${day}T01:00:00Z` }], next: null })),
    visualizationFeedback: vi.fn(async () => ({ summary: [], items: [], next: null }))
  } as unknown as AdminApiClient;
  render(<VisualizationDashboardView api={api}
    principal={{ subjectId: "admin", roles: ["platform_admin"], authenticationFresh: true, grants: [] }} />);
  const matrix = await screen.findByRole("table", { name: "当前生效路由" });
  expect(within(matrix).getByText("科学示意图")).toBeVisible();
  expect(within(matrix).getByText("llm-route · llm-model")).toBeVisible();
  expect(within(matrix).getByText("image-route · image-model")).toBeVisible();
  expect(within(matrix).getByText("可用")).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "用量与成本" }));
  expect(await screen.findByText("40,000")).toBeVisible();
  expect(screen.getByText("已确认供应商 Token")).toBeVisible();
  expect(screen.getByText("待确认用量")).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "运行总览" }));
  await user.click(await screen.findByRole("button", { name: "查看失败明细" }));
  await user.click(await screen.findByRole("button", { name: /供应商响应超时/ }));
  expect(screen.getByText(/失败阶段 generate · 错误代码 visualization_provider_timeout/)).toBeVisible();
});
