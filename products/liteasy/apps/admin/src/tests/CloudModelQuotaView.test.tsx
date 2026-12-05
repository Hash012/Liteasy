import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { AdminApiClient } from "../api";
import { CloudModelQuotaView } from "../CloudModelQuotaView";

test("reports seven Beijing days and updates the selected user's quota without rewriting usage", async () => {
  const day = { day: "2026-11-30", inputTokens: 100, cachedTokens: 20, outputTokens: 40, totalTokens: 140 };
  const today = { ...day, limitTokens: 5_000_000, reservedTokens: 0, remainingTokens: 4_999_860, revision: 2 };
  const usage = { today, resetsAt: "2099-01-01T16:00:00Z", days: [day, ...Array.from({ length: 6 }, (_, index) => ({ ...day, day: `2026-11-${29 - index}` }))] };
  const setCloudModelQuota = vi.fn(async () => ({ today: { ...today, limitTokens: 70, revision: 3, remainingTokens: 0 } }));
  const cloudModelUsageForUser = vi.fn(async () => usage);
  const accounts = vi.fn(async () => ({ accounts: [{ email: "reader@example.test", subjectId: "user-id", status: "active", grants: [] }], next: null }));
  const usageTrend = vi.fn(async (days: number, subject?: string) => ({
    rows: usage.days.slice().reverse().map((row) => ({ ...row, available: true, partial: false })),
    today: day.day, startedAt: "2026-11-23T16:00:00Z", updatedAt: "2026-11-30T05:00:00Z", meteringEnabled: true,
    subject, days
  }));
  const api = { accounts, usageTrend, usageRanking: vi.fn(async () => ({ rows: [], available: true })),
    usageDays: async () => ({ rows: [] }), usageUsers: async () => ({ rows: [] }), cloudModelUsage: async () => usage, cloudModelUsageForUser, setCloudModelQuota } as unknown as AdminApiClient;
  render(<CloudModelQuotaView api={api} onReauthenticate={async () => undefined} />);
  await screen.findByRole("button", { name: /2026-11-30 · 140 Token/ });
  fireEvent.click(screen.getByRole("button", { name: "查看趋势数据" }));
  const table = await screen.findByRole("table", { name: "趋势数据" });
  expect(within(table).getAllByRole("row")).toHaveLength(8);
  fireEvent.click(screen.getByRole("button", { name: "最近 14 天" }));
  await screen.findByRole("button", { name: /2026-11-29 · 140 Token/ });
  expect(usageTrend).toHaveBeenLastCalledWith(14, undefined, expect.any(AbortSignal));
  fireEvent.click(screen.getByRole("button", { name: /2026-11-29 · 140 Token/ }));
  expect(screen.getByLabelText("排行日期（北京时间）")).toHaveValue("2026-11-29");
  fireEvent.change(screen.getByLabelText(/搜索用户/), { target: { value: "reader@example.test" } });
  fireEvent.click(await screen.findByRole("button", { name: /reader@example.test/ }));
  fireEvent.click(screen.getByRole("button", { name: "查询用户额度" }));
  expect(await screen.findByText(/已用 140 \/ 5,000,000 tokens/)).toBeInTheDocument();
  expect(cloudModelUsageForUser).toHaveBeenCalledWith("user-id");
  fireEvent.change(screen.getByLabelText(/当日新上限/), { target: { value: "70" } });
  fireEvent.change(screen.getByLabelText(/调整原因/), { target: { value: "测试管理员调整当日额度" } });
  fireEvent.click(screen.getByRole("button", { name: "保存当日额度" }));
  expect(await screen.findByText(/历史用量未更改/)).toBeInTheDocument();
  expect(setCloudModelQuota).toHaveBeenCalledWith({ subject: "user-id", day: day.day, expectedRevision: 2, limitTokens: 70, reason: "测试管理员调整当日额度" });
  expect(screen.getByText(/已用 140 \/ 70 tokens/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "更换账号" }));
  expect(screen.queryByRole("button", { name: "保存当日额度" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "查询用户额度" })).toBeDisabled();
});

test("changes the persisted platform-wide daily token ceiling independently of user overrides", async () => {
  const day = { day: "2026-11-30", inputTokens: 100, cachedTokens: 20, outputTokens: 40, totalTokens: 140 };
  let today = { ...day, limitTokens: 200_000_000, reservedTokens: 60, remainingTokens: 199_999_800, revision: 0 };
  const setCloudModelPlatformQuota = vi.fn(async () => {
    today = { ...today, limitTokens: 0, revision: 1, remainingTokens: 0 };
    return { limitTokens: today.limitTokens, revision: today.revision };
  });
  const api = { cloudModelUsage: async () => ({ today, resetsAt: "2099-01-01T16:00:00Z", days: [day] }),
    setCloudModelPlatformQuota } as unknown as AdminApiClient;
  render(<CloudModelQuotaView api={api} onReauthenticate={async () => undefined} />);
  fireEvent.click(await screen.findByRole("button", { name: "修改平台每日上限" }));
  const modal = within(screen.getByRole("dialog"));
  fireEvent.change(modal.getByLabelText(/平台新上限/), { target: { value: "0" } });
  expect(modal.getByText(/已接收的请求会继续结算/)).toBeVisible();
  expect(modal.getByRole("button", { name: "保存平台上限" })).toBeDisabled();
  fireEvent.change(modal.getByLabelText(/平台额度调整原因/), { target: { value: "  暂停新的云端模型请求  " } });
  fireEvent.click(modal.getByRole("button", { name: "保存平台上限" }));
  expect(await screen.findByText("全平台每日上限已更新。")).toBeVisible();
  expect(screen.getByText("每日上限 0 · 剩余 0 Token。")).toBeVisible();
  expect(setCloudModelPlatformQuota).toHaveBeenCalledWith({
    limitTokens: 0, expectedRevision: 0, reason: "暂停新的云端模型请求", idempotencyKey: expect.any(String)
  });
});
