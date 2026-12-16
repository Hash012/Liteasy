import { useLayoutEffect, useRef, type RefObject } from "react";

type AnchorPort = { captureAt(x: number, y: number): void };
type Options = {
  stage: RefObject<HTMLElement>;
  zoom: number;
  onZoomChange?: (zoom: number) => void;
  viewportAnchor: AnchorPort;
  markNavigation: () => void;
};

const MIN_ZOOM = 70;
const MAX_ZOOM = 180;
const STEP = 5;

/** Add document zoom gestures while leaving ordinary wheel scrolling untouched. */
export function usePdfZoomGestures({ stage, zoom, onZoomChange, viewportAnchor, markNavigation }: Options) {
  const remainder = useRef(0);
  const wheelFrame = useRef<number | undefined>(undefined);
  const pendingWheel = useRef<{ delta: number; x: number; y: number } | undefined>(undefined);
  const callbacks = useRef({ zoom, onZoomChange, viewportAnchor, markNavigation });
  const attached = useRef<{ element: HTMLElement; dispose(): void }>();
  useLayoutEffect(() => {
    callbacks.current = { zoom, onZoomChange, viewportAnchor, markNavigation };
    const root = stage.current;
    if (root && onZoomChange && attached.current?.element === root) return;
    attached.current?.dispose();
    attached.current = undefined;
    remainder.current = 0;
    if (!root || !onZoomChange) return;
    let lastWheel = 0;
    const change = (next: number, x: number, y: number) => {
      const bounded = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next));
      if (bounded === callbacks.current.zoom) return;
      callbacks.current.markNavigation();
      callbacks.current.viewportAnchor.captureAt(x, y);
      callbacks.current.onZoomChange?.(bounded);
    };
    // WebKit reports scale relative to gesturestart, not the previous event.
    let pinch: { zoom: number; x: number; y: number } | undefined;
    let pinchFrame: number | undefined;
    let targetZoom: number | undefined;
    const cancelPinch = () => {
      if (pinchFrame !== undefined) cancelAnimationFrame(pinchFrame);
      pinchFrame = undefined;
      targetZoom = undefined;
      pinch = undefined;
    };
    const flushPinch = () => {
      pinchFrame = undefined;
      if (pinch && targetZoom !== undefined) change(targetZoom, pinch.x, pinch.y);
      targetZoom = undefined;
    };
    const gestureStart = (event: Event) => {
      event.preventDefault();
      cancelPinch();
      if (wheelFrame.current !== undefined) cancelAnimationFrame(wheelFrame.current);
      wheelFrame.current = undefined;
      pendingWheel.current = undefined;
      remainder.current = 0;
      const { clientX, clientY } = event as MouseEvent;
      const rect = root.getBoundingClientRect();
      const inside = clientX >= rect.left && clientX < rect.right && clientY >= rect.top && clientY < rect.bottom;
      pinch = {
        zoom: callbacks.current.zoom,
        x: inside ? clientX : rect.left + rect.width / 2,
        y: inside ? clientY : rect.top + rect.height / 2
      };
    };
    const gestureChange = (event: Event) => {
      if (!pinch) return;
      event.preventDefault();
      const { scale } = event as Event & { scale: number };
      if (!Number.isFinite(scale) || scale <= 0) return;
      targetZoom = Math.round(pinch.zoom * scale);
      if (pinchFrame === undefined) pinchFrame = requestAnimationFrame(flushPinch);
    };
    const gestureEnd = (event: Event) => {
      if (!pinch) return;
      event.preventDefault();
      if (pinchFrame !== undefined) cancelAnimationFrame(pinchFrame);
      flushPinch();
      pinch = undefined;
    };
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      event.preventDefault();
      if (pinch || event.deltaY === 0) return;
      if (event.timeStamp - lastWheel > 200 || event.deltaY * remainder.current < 0) remainder.current = 0;
      lastWheel = event.timeStamp;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? root.clientHeight : 1;
      const delta = Math.sign(event.deltaY) * (Math.abs(event.deltaY) >= 80 || event.deltaMode !== 0 ? 16 : Math.abs(event.deltaY * unit));
      pendingWheel.current = { delta: (pendingWheel.current?.delta ?? 0) + delta, x: event.clientX, y: event.clientY };
      if (wheelFrame.current !== undefined) return;
      wheelFrame.current = requestAnimationFrame(() => {
        wheelFrame.current = undefined;
        const pending = pendingWheel.current; pendingWheel.current = undefined;
        if (!pending || pending.delta === 0) return;
        // Pinch deltas are fractional; accumulate their visual distance before
        // stepping so a single trackpad gesture does not snap by 5% per event.
        const total = pending.delta + remainder.current;
        const steps = Math.floor(Math.abs(total) / 16);
        remainder.current = total % 16;
        if (steps === 0) return;
        change(callbacks.current.zoom + (total < 0 ? STEP : -STEP) * steps, pending.x, pending.y);
      });
    };
    const keydown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
      if (event.key !== "+" && event.key !== "=" && event.key !== "-" && event.key !== "0") return;
      if (event.shiftKey && event.key !== "+" && event.key !== "=") return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      event.preventDefault();
      if (event.key === "0") change(100, root.getBoundingClientRect().left + root.clientWidth / 2, root.getBoundingClientRect().top + root.clientHeight / 2);
      else change(callbacks.current.zoom + (event.key === "-" ? -STEP : STEP), root.getBoundingClientRect().left + root.clientWidth / 2, root.getBoundingClientRect().top + root.clientHeight / 2);
    };
    const options = { passive: false, capture: true };
    root.addEventListener("gesturestart", gestureStart, options);
    root.addEventListener("gesturechange", gestureChange, options);
    root.addEventListener("gestureend", gestureEnd, options);
    window.addEventListener("blur", cancelPinch);
    root.addEventListener("wheel", wheel, options);
    root.addEventListener("keydown", keydown);
    attached.current = { element: root, dispose() {
      cancelPinch();
      root.removeEventListener("gesturestart", gestureStart, true);
      root.removeEventListener("gesturechange", gestureChange, true);
      root.removeEventListener("gestureend", gestureEnd, true);
      window.removeEventListener("blur", cancelPinch);
      root.removeEventListener("wheel", wheel, true); root.removeEventListener("keydown", keydown);
      if (wheelFrame.current !== undefined) cancelAnimationFrame(wheelFrame.current);
      wheelFrame.current = undefined; pendingWheel.current = undefined;
    } };
  });
  useLayoutEffect(() => () => {
    attached.current?.dispose();
    attached.current = undefined;
  }, []);
}
