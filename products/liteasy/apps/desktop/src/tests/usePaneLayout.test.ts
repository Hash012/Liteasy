import { act, renderHook } from "@testing-library/react";
import { vi } from "vitest";
import { usePaneLayout } from "../app/layout/usePaneLayout";

test("starts with the confirmed default layout and keeps user changes in memory", () => {
  const { result } = renderHook(() => usePaneLayout());

  expect(result.current.layout).toEqual({
    bottom: 32,
    center: 50,
    left: 25,
    right: 25
  });
  expect(result.current.collapsed).toEqual({
    bottom: true,
    left: true,
    right: true
  });

  act(() => {
    result.current.setLayout({ bottom: 28, center: 58, left: 22, right: 20 });
  });

  expect(result.current.layout).toEqual({
    bottom: 28,
    center: 58,
    left: 22,
    right: 20
  });

  act(() => {
    result.current.setCollapsed("bottom", true);
  });

  expect(result.current.collapsed.bottom).toBe(true);

  act(() => result.current.resetLayout());
  expect(result.current.layout).toEqual({ bottom: 32, center: 50, left: 25, right: 25 });
  expect(result.current.collapsed).toEqual({ bottom: true, left: true, right: true });
});

test("revealing an already expanded pane does not persist an unchanged layout", () => {
  const { result } = renderHook(usePaneLayout);
  const side = "left";
  const collapsed = result.current.collapsed[side];
  const persist = vi.spyOn(Storage.prototype, "setItem");
  try {
    act(() => result.current.setCollapsed(side, collapsed));
    expect(persist).not.toHaveBeenCalled();
    act(() => result.current.setCollapsed(side, !collapsed));
    expect(result.current.collapsed[side]).toBe(!collapsed);
    expect(persist).not.toHaveBeenCalled();
  } finally {
    persist.mockRestore();
  }
});
