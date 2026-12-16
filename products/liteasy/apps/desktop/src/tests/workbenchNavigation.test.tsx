import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { useDockLayout } from "../app/features/dock/useDockLayout";
import { useWorkbenchNavigationController } from "../app/controllers/useWorkbenchNavigationController";

beforeEach(() => localStorage.clear());
function useFixture() {
  const dock = useDockLayout();
  const [collapsed, setCollapsed] = useState({
    left: false,
    right: true,
    bottom: true,
  });
  const [board, setBoard] = useState(true);
  const navigation = useWorkbenchNavigationController({
    dock,
    collapsed,
    setCollapsed: (region, value) =>
      setCollapsed((current) => ({ ...current, [region]: value })),
    boardVisible: board,
    closeBoard: () => setBoard(false),
    activate: dock.activateItem,
    activeDynamicItems: {},
  });
  return { dock, collapsed, board, navigation };
}
test("Agent can reopen after close and reveal the collapsed right region alongside the board", () => {
  const { result } = renderHook(useFixture);
  act(() => result.current.dock.closeItem("assistant"));
  expect(result.current.navigation.isVisible("assistant")).toBe(false);
  act(() => result.current.navigation.open("library"));
  act(() => result.current.navigation.open("assistant"));
  expect(result.current.dock.layout.regions.right.activeItemId).toBe(
    "assistant",
  );
  expect(result.current.collapsed.right).toBe(false);
  expect(result.current.collapsed.bottom).toBe(true);
  expect(result.current.board).toBe(true);
  expect(result.current.navigation.isVisible("assistant")).toBe(true);
});
test("tool entries preserve moved regions and open help in its independent workspace tab", () => {
  const { result } = renderHook(useFixture);
  act(() => result.current.dock.moveItem("assistant", "bottom"));
  act(() => result.current.navigation.open("library"));
  act(() => result.current.navigation.open("assistant"));
  expect(result.current.dock.findItemRegion("assistant")).toBe("main");
  expect(result.current.collapsed.bottom).toBe(true);
  act(() => result.current.navigation.open("help"));
  expect(result.current.dock.layout.regions.main.activeItemId).toBe("help");
  act(() => result.current.dock.closeItem("help"));
  act(() => result.current.navigation.open("help"));
  expect(result.current.navigation.isVisible("help")).toBe(true);
});

test("manual placement survives collapse only for this session", () => {
  const { result, unmount } = renderHook(useFixture);
  act(() => result.current.dock.moveItem("notes", "right"));
  act(() => result.current.navigation.open("notes"));
  expect(result.current.navigation.isVisible("notes")).toBe(true);
  act(() => result.current.navigation.collapse("right"));
  expect(result.current.navigation.isVisible("notes")).toBe(false);
  act(() => result.current.navigation.open("notes"));
  expect(result.current.dock.findItemRegion("notes")).toBe("right");
  expect(result.current.navigation.isVisible("notes")).toBe(true);
  unmount();
  const fresh = renderHook(useFixture);
  expect(fresh.result.current.dock.findItemRegion("notes")).toBeNull();
  expect(fresh.result.current.dock.layout.horizontalOrder).toEqual(["left", "main", "right"]);
  expect(fresh.result.current.dock.layout.bottomOrder).toEqual([]);
});

test("settings opens in the center and respects manual sidebar placements without closing other tools", () => {
  const { result } = renderHook(useFixture);
  act(() => result.current.navigation.open("library"));
  act(() => result.current.navigation.open("assistant"));
  expect(result.current.navigation.isVisible("assistant")).toBe(true);
  act(() => result.current.navigation.open("settings"));
  expect(result.current.dock.findItemRegion("settings")).toBe("main");
  expect(result.current.navigation.isVisible("settings")).toBe(true);
  act(() => result.current.dock.moveItem("settings", "left"));
  act(() => result.current.navigation.open("settings"));
  expect(result.current.dock.layout.regions.left.activeItemId).toBe("settings");
  expect(result.current.dock.layout.regions.left.itemIds).toContain("library");
  expect(result.current.dock.layout.regions.left.itemIds).toContain("settings");
  expect(result.current.dock.findItemRegion("assistant")).toBe("right");
  expect(result.current.navigation.isVisible("assistant")).toBe(true);
});

test("switching dock tabs stays in memory, reopening the active tool does not write or reorder tabs", () => {
  const { result } = renderHook(useFixture);
  act(() => result.current.navigation.open("settings"));
  act(() => result.current.navigation.open("help"));
  const persist = vi.spyOn(Storage.prototype, "setItem");
  try {
    act(() => result.current.navigation.open("settings"));
    expect(result.current.dock.layout.regions.main).toEqual({ itemIds: ["settings", "help"], activeItemId: "settings" });
    expect(persist).not.toHaveBeenCalled();
    const layout = result.current.dock.layout;
    act(() => result.current.navigation.open("settings"));
    expect(result.current.dock.layout).toBe(layout);
    expect(persist).not.toHaveBeenCalled();
  } finally {
    persist.mockRestore();
  }
});

test("recommendation previews open in the main region while retaining the library and reader", () => {
  const { result } = renderHook(useFixture);
  act(() => result.current.navigation.open("library"));
  act(() => result.current.navigation.open("document-reader"));
  act(() => result.current.navigation.open("recommendation-reader"));
  expect(result.current.dock.layout.regions.main.activeItemId).toBe("recommendation-reader");
  expect(result.current.dock.layout.regions.main.itemIds).toContain("document-reader");
  expect(result.current.dock.layout.regions.left.itemIds).toContain("library");
});


test("recommendation connection entry opens settings and renews the target even when already open", () => {
  const { result } = renderHook(useFixture);
  act(() => result.current.navigation.open("settings", "recommendations"));
  const first = result.current.navigation.settingsRequest;
  expect(first?.section).toBe("recommendations");
  expect(result.current.dock.layout.regions.main.activeItemId).toBe("settings");
  act(() => result.current.navigation.open("settings", "recommendations"));
  expect(result.current.navigation.settingsRequest?.nonce).toBeGreaterThan(first!.nonce);
});
