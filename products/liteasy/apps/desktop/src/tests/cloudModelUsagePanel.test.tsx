import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { clearStoredAccountSession, storeAccountSession } from "../app/features/account/accountSessionStorage";
import { CloudModelUsagePanel } from "../app/features/models/CloudModelUsagePanel";

const endpoint = "https://api.liteasy.example";
const issuer = "https://identity.liteasy.example";
const current = { day: "2026-11-30", inputTokens: 100, outputTokens: 32, cachedTokens: 40, totalTokens: 132 };
const usage = {
  days: [current, ...Array.from({ length: 6 }, (_, index) => ({ ...current, day: `2026-11-${29 - index}`, inputTokens: 0, outputTokens: 0, cachedTokens: 0, totalTokens: 0 }))],
  resetsAt: "2099-01-01T16:00:00Z",
  today: { ...current, limitTokens: 5_000_000, remainingTokens: 4_999_868, reservedTokens: 0 }
};
const account = (userId: string) => ({ endpoint, issuer, userId, sessionId: `test-${userId}`, expiresAt: "2099-01-01T00:00:00Z", name: userId, email: `${userId}@example.test` });

afterEach(() => { clearStoredAccountSession(); vi.unstubAllGlobals(); });

test("shows the authenticated account's seven-day usage, refreshes, and does not retain a previous user's totals", async () => {
  const fetchUsage = vi.fn(async (_url: string, init: RequestInit) => {
    if (new Headers(init.headers).get("Authorization") === "Bearer test-other") return new Response(null, { status: 503 });
    return Response.json(usage);
  });
  vi.stubGlobal("fetch", fetchUsage);
  const session = storeAccountSession(account("owner"));
  const view = render(<CloudModelUsagePanel session={session} />);
  const table = await screen.findByRole("table", { name: /近 7 天/ });
  expect(within(table).getAllByRole("row")).toHaveLength(8);
  expect(within(table).getAllByRole("row")[1]).toHaveTextContent("1321003240");
  expect(screen.getByText("132 / 5,000,000")).toBeInTheDocument();
  expect(fetchUsage).toHaveBeenCalledWith(`${endpoint}/v1/model/usage`, expect.objectContaining({ redirect: "error", headers: { Authorization: "Bearer test-owner" } }));
  fireEvent.click(screen.getByRole("button", { name: "刷新用量" }));
  await waitFor(() => expect(fetchUsage).toHaveBeenCalledTimes(2));

  view.rerender(<CloudModelUsagePanel session={storeAccountSession(account("other"))} />);
  expect(screen.queryByText("132 / 5,000,000")).not.toBeInTheDocument();
  expect(await screen.findByRole("alert")).toHaveTextContent("无法读取云端用量");
  clearStoredAccountSession();
  view.rerender(<CloudModelUsagePanel />);
  expect(screen.getByText(/登录 Liteasy 云端账号/)).toBeInTheDocument();
});
