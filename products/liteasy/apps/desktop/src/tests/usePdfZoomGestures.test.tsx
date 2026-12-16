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

test("queued pinch survives a reader re-render and binds to a replacement stage", () => {
  const stage = { current: document.createElement("div") };
  let frame!: FrameRequestCallback;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(cb => { frame = cb; return 10; });
  const onZoomChange = vi.fn();
  const { rerender } = renderHook(() => usePdfZoomGestures({ stage, zoom: 100, onZoomChange,
    viewportAnchor: { captureAt: vi.fn() }, markNavigation: vi.fn() }));
  const pinch = () => new WheelEvent("wheel", { ctrlKey: true, deltaY: -16, cancelable: true });
  const first = stage.current;
  act(() => first.dispatchEvent(pinch()));
  rerender();
  act(() => frame(0));
  expect(onZoomChange).toHaveBeenCalledWith(105);
  stage.current = document.createElement("div");
  rerender();
  expect(first.dispatchEvent(pinch())).toBe(true);
  expect(stage.current.dispatchEvent(pinch())).toBe(false);
});

test("WebKit pinch uses the initial zoom and pointer across frames without duplicating wheel zoom", () => {
  const stage = document.createElement("div");
  vi.spyOn(stage, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 500, 400));
  const captureAt = vi.fn(), onZoomChange = vi.fn();
  let frame!: FrameRequestCallback;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(cb => { frame = cb; return 11; });
  const { rerender, unmount } = renderHook(({ zoom }) => usePdfZoomGestures({
    stage: { current: stage }, zoom, onZoomChange, viewportAnchor: { captureAt }, markNavigation: vi.fn()
  }), { initialProps: { zoom: 120 } });
  const gesture = (name: string, scale: number) => stage.dispatchEvent(Object.assign(
    new MouseEvent(name, { cancelable: true, clientX: 85, clientY: 90 }), { scale }
  ));
  expect(gesture("gesturestart", 1)).toBe(false);
  gesture("gesturechange", 1.1);
  gesture("gesturechange", 1.25);
  stage.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -16 }));
  act(() => frame(0));
  expect(onZoomChange.mock.calls).toEqual([[150]]);
  expect(captureAt).toHaveBeenCalledWith(85, 90);
  rerender({ zoom: 150 });
  gesture("gesturechange", 0.75);
  gesture("gestureend", 0.75);
  expect(onZoomChange).toHaveBeenLastCalledWith(90);
  gesture("gesturestart", 1);
  gesture("gesturechange", 2);
  gesture("gestureend", 2);
  expect(onZoomChange).toHaveBeenLastCalledWith(180);
  gesture("gesturestart", 1);
  gesture("gesturechange", 0.1);
  window.dispatchEvent(new Event("blur"));
  act(() => frame(1));
  expect(onZoomChange).toHaveBeenCalledTimes(3);
  unmount();
  expect(gesture("gesturestart", 1)).toBe(true);
});
