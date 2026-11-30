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
  const api = { cloudModelUsage: async () => usage, cloudModelUsageForUser, setCloudModelQuota } as unknown as AdminApiClient;
  render(<CloudModelQuotaView api={api} knownSubjects={["user-id"]} onReauthenticate={async () => undefined} />);
  const table = await screen.findByRole("table", { name: /近 7 天/ });
  expect(within(table).getAllByRole("row")).toHaveLength(8);
  fireEvent.change(screen.getByLabelText(/用户主体 ID/), { target: { value: "user-id" } });
  fireEvent.click(screen.getByRole("button", { name: "查询用户额度" }));
  expect(await screen.findByText(/已用 140 \/ 5,000,000 tokens/)).toBeInTheDocument();
  expect(cloudModelUsageForUser).toHaveBeenCalledWith("user-id");
  fireEvent.change(screen.getByLabelText(/当日新上限/), { target: { value: "70" } });
  fireEvent.change(screen.getByLabelText(/调整原因/), { target: { value: "测试管理员调整当日额度" } });
  fireEvent.click(screen.getByRole("button", { name: "保存当日额度" }));
  expect(await screen.findByText(/历史用量未更改/)).toBeInTheDocument();
  expect(setCloudModelQuota).toHaveBeenCalledWith({ subject: "user-id", day: day.day, expectedRevision: 2, limitTokens: 70, reason: "测试管理员调整当日额度" });
  expect(screen.getByText(/已用 140 \/ 70 tokens/)).toBeInTheDocument();
});
