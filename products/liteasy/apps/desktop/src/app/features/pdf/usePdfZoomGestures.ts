import { useEffect, useRef, type RefObject } from "react";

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
  useEffect(() => {
    const root = stage.current;
    if (!root || !onZoomChange) return;
    const change = (next: number, x: number, y: number) => {
      const bounded = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next));
      if (bounded === zoom) return;
      markNavigation();
      viewportAnchor.captureAt(x, y);
      onZoomChange(bounded);
    };
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      event.preventDefault();
      if (event.deltaY === 0) return;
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
        change(zoom + (total < 0 ? STEP : -STEP) * steps, pending.x, pending.y);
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
      else change(zoom + (event.key === "-" ? -STEP : STEP), root.getBoundingClientRect().left + root.clientWidth / 2, root.getBoundingClientRect().top + root.clientHeight / 2);
    };
    root.addEventListener("wheel", wheel, { passive: false });
    root.addEventListener("keydown", keydown);
    return () => {
      root.removeEventListener("wheel", wheel); root.removeEventListener("keydown", keydown);
      if (wheelFrame.current !== undefined) cancelAnimationFrame(wheelFrame.current);
      wheelFrame.current = undefined; pendingWheel.current = undefined;
    };
  }, [stage, zoom, onZoomChange, viewportAnchor, markNavigation]);
}
