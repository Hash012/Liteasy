import { act, renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { usePdfZoomGestures } from "../app/features/pdf/usePdfZoomGestures";

test("Ctrl wheel zooms by five around the pointer and leaves ordinary wheel scrolling alone", () => {
  const stage = document.createElement("div"), zoom = 100;
  const onZoomChange = vi.fn(), captureAt = vi.fn(), markNavigation = vi.fn();
  const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { callback(0); return 1; });
  renderHook(() => usePdfZoomGestures({ stage: { current: stage }, zoom, onZoomChange, viewportAnchor: { captureAt }, markNavigation }));
  const plain = new WheelEvent("wheel", { deltaY: -1, cancelable: true });
  act(() => stage.dispatchEvent(plain));
  expect(plain.defaultPrevented).toBe(false);
  const pinch = new WheelEvent("wheel", { deltaY: -16, ctrlKey: true, clientX: 42, clientY: 75, cancelable: true });
  act(() => stage.dispatchEvent(pinch));
  expect(pinch.defaultPrevented).toBe(true);
  expect(markNavigation).toHaveBeenCalledOnce();
  expect(captureAt).toHaveBeenCalledWith(42, 75);
  expect(onZoomChange).toHaveBeenCalledWith(105);
});

test("normalizes line wheel deltas and batches fine trackpad pinch deltas in one frame", () => {
  const stage = document.createElement("div"), onZoomChange = vi.fn(), captureAt = vi.fn(), markNavigation = vi.fn();
  let callback: FrameRequestCallback | undefined;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((next) => { callback = next; return 1; });
  renderHook(() => usePdfZoomGestures({ stage: { current: stage }, zoom: 100, onZoomChange, viewportAnchor: { captureAt }, markNavigation }));
  act(() => {
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: -1, deltaMode: WheelEvent.DOM_DELTA_LINE, ctrlKey: true, cancelable: true }));
  });
  act(() => callback?.(0));
  expect(onZoomChange).toHaveBeenCalledWith(105);
  onZoomChange.mockClear();
  act(() => {
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: -30, ctrlKey: true, clientX: 4, clientY: 8, cancelable: true }));
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: -30, ctrlKey: true, clientX: 4, clientY: 8, cancelable: true }));
  });
  expect(onZoomChange).not.toHaveBeenCalled();
  act(() => callback?.(0));
  expect(onZoomChange).toHaveBeenCalledWith(115);
});

test("Ctrl plus, minus and zero zoom by five, reset to 100 and respect bounds", () => {
  const stage = document.createElement("div"), onZoomChange = vi.fn(), captureAt = vi.fn(), markNavigation = vi.fn();
  const { rerender } = renderHook(({ zoom }) => usePdfZoomGestures({ stage: { current: stage }, zoom, onZoomChange, viewportAnchor: { captureAt }, markNavigation }), { initialProps: { zoom: 180 } });
  stage.tabIndex = 0; document.body.append(stage);
  const key = (value: string) => { const event = new KeyboardEvent("keydown", { key: value, ctrlKey: true, cancelable: true, bubbles: true }); act(() => stage.dispatchEvent(event)); return event; };
  expect(key("+").defaultPrevented).toBe(true); expect(onZoomChange).not.toHaveBeenCalled();
  rerender({ zoom: 100 }); key("-"); expect(onZoomChange).toHaveBeenLastCalledWith(95);
  rerender({ zoom: 95 });
  key("0"); expect(onZoomChange).toHaveBeenLastCalledWith(100);
  rerender({ zoom: 70 }); key("-"); expect(onZoomChange).toHaveBeenCalledTimes(2);
  const outside = new KeyboardEvent("keydown", { key: "+", ctrlKey: true, cancelable: true });
  act(() => document.body.dispatchEvent(outside));
  expect(outside.defaultPrevented).toBe(false);
  stage.remove();
});
