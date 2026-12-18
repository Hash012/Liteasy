import { Button } from "@fluentui/react-components";
import { DismissRegular, ReOrderDotsVerticalRegular } from "@fluentui/react-icons";
import { useLayoutEffect, useRef, type ReactNode } from "react";

export function SelectionToolbar({ range, close, children }: { range: Range; close(): void; children: ReactNode }) {
  const toolbar = useRef<HTMLDivElement>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  const drag = useRef<{ x: number; y: number }>();
  const pinned = useRef<{ x: number; y: number }>();
  const place = useRef(() => {});
  useLayoutEffect(() => {
    const panel = toolbar.current!;
    pinned.current = undefined;
    function reposition() {
      const anchor = range.getBoundingClientRect();
      const viewport = window.visualViewport;
      const width = viewport?.width || innerWidth, height = viewport?.height || innerHeight;
      const w = panel.offsetWidth, h = panel.offsetHeight;
      const below = anchor.bottom + 10;
      const top = below + h + 12 <= height ? below : anchor.top - h - 10;
      const x = pinned.current?.x ?? (anchor.left + anchor.right - w) / 2;
      const y = pinned.current?.y ?? top;
      panel.style.left = Math.max(12, Math.min(x, width - w - 12)) + "px";
      panel.style.top = Math.max(12, Math.min(y, height - h - 12)) + "px";
    }
    function outside(event: Event) {
      if (!panel.contains(event.target as Node)) dismiss.current();
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        dismiss.current();
      }
    }
    place.current = reposition;
    reposition();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(reposition);
    observer?.observe(panel);
    window.addEventListener("resize", reposition);
    window.visualViewport?.addEventListener("resize", reposition);
    document.addEventListener("scroll", outside, true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", reposition);
      window.visualViewport?.removeEventListener("resize", reposition);
      document.removeEventListener("scroll", outside, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [range]);
  return <div ref={toolbar} className="thin-reading__selection-popover" role="group" aria-label="选区操作">
    <Button size="small" appearance="subtle" title="拖动工具栏" aria-label="拖动工具栏" type="button" className="thin-reading__selection-drag" icon={<ReOrderDotsVerticalRegular />}
      onPointerDown={event => {
        const rect = toolbar.current!.getBoundingClientRect();
        drag.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onLostPointerCapture={() => { drag.current = undefined; }}
      onPointerMove={event => {
        if (!drag.current) return;
        pinned.current = { x: event.clientX - drag.current.x, y: event.clientY - drag.current.y };
        place.current();
      }} />
    {children}
    <Button size="small" appearance="subtle" type="button" title="关闭选区操作" aria-label="关闭选区操作" icon={<DismissRegular />} onClick={close} />
  </div>;
}
