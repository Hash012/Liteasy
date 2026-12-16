import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CapabilityUsage } from "../CloudUsageStatistics";
import type { AdminApiClient } from "../api";

function api() {
  return { usageByCapability: vi.fn(async (from: string, to: string) => ({ from, to, availableFrom: "2026-12-01T00:00:00.000Z", rows: [
    { capability: "ppt" as const, requests: 3, confirmedRequests: 2, pendingRequests: 1, totalTokens: 901 }
  ] })) } as unknown as AdminApiClient;
}

describe("CloudUsageStatistics capability usage", () => {
  it("defaults to Beijing last seven days and shows confirmed average tokens", async () => {
    const client = api();
    render(<CapabilityUsage api={client} refresh={0} today="2026-12-15" />);
    await screen.findByText("451");
    expect(client.usageByCapability).toHaveBeenCalledWith("2026-12-09", "2026-12-15", expect.any(AbortSignal));
  });

  it("selects yesterday as a one day date range", async () => {
    const client = api();
    render(<CapabilityUsage api={client} refresh={0} today="2026-12-15" />);
    const select = screen.getByLabelText("预设日期范围");
    fireEvent.change(select, { target: { value: "2" } });
    await waitFor(() => expect(client.usageByCapability).toHaveBeenLastCalledWith("2026-12-14", "2026-12-14", expect.any(AbortSignal)));
  });
});
