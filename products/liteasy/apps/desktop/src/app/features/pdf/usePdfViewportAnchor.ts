import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";

function instantScroll(root: HTMLElement, left: number, top: number) {
  if (typeof root.scrollTo === "function") root.scrollTo({ left, top, behavior: "instant" });
  else { root.scrollLeft = left; root.scrollTop = top; }
}

type Anchor = { page: number; x: number; y: number; viewportX: number; viewportY: number };
type Geometry = readonly number[];
function viewport(root: HTMLElement) {
  const rect = root.getBoundingClientRect();
  return { left: rect.left + root.clientLeft, top: rect.top + root.clientTop,
    width: root.clientWidth || rect.width, height: root.clientHeight || rect.height };
}

function geometry(root: HTMLElement, page: number): Geometry | undefined {
  const bounds = root.querySelector<HTMLElement>(`.pdf-page-shell[data-page="${page}"]`)?.getBoundingClientRect();
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;
  const view = viewport(root);
  // Document coordinates stay constant during user scrolling, unlike the page's
  // viewport coordinates. Include page size because canvas resizing can arrive
  // after the container's first ResizeObserver notification.
  return [view.width, view.height, root.scrollWidth, root.scrollHeight, bounds.width, bounds.height,
    bounds.left - view.left + root.scrollLeft, bounds.top - view.top + root.scrollTop];
}

/** Preserve one PDF point near the reading line through layout/zoom changes. */
export function usePdfViewportAnchor(stage: RefObject<HTMLElement>, frame: RefObject<HTMLElement>, options: {
  enabled: boolean; document: unknown; focusedPage: number; zoom: number; width: number; layout: string; rotation?: number;
}) {
  const latest = useRef(options); latest.current = options;
  const lifetime = useMemo(() => ({ anchor: undefined as Anchor | undefined, geometry: undefined as Geometry | undefined,
    captureFrame: 0, restoreFrame: 0,
    navigating: false, target: undefined as Anchor | undefined,
    navigationTimer: undefined as ReturnType<typeof setTimeout> | undefined }), [options.document]);
  const capture = useCallback(() => {
    const root = stage.current;
    if (!root || !latest.current.enabled || lifetime.navigating) return;
    const page = latest.current.focusedPage;
    const bounds = root.querySelector<HTMLElement>(`.pdf-page-shell[data-page="${page}"]`)?.getBoundingClientRect();
    const view = viewport(root);
    if (!bounds || bounds.width <= 0 || bounds.height <= 0 || bounds.bottom <= view.top || bounds.top >= view.top + view.height) return;
    const x = Math.max(bounds.left, Math.min(bounds.right, view.left + view.width / 2));
    const y = Math.max(bounds.top, Math.min(bounds.bottom, view.top + Math.min(64, view.height / 3)));
    lifetime.anchor = { page, x: (x - bounds.left) / bounds.width, y: (y - bounds.top) / bounds.height,
      viewportX: (x - view.left) / view.width, viewportY: y - view.top };
    lifetime.geometry = geometry(root, page);
  }, [stage, lifetime]);
  const captureAt = useCallback((clientX: number, clientY: number) => {
    const root = stage.current;
    if (!root || !latest.current.enabled) return;
    const view = viewport(root);
    const x = Math.max(view.left, Math.min(view.left + view.width, clientX));
    const y = Math.max(view.top, Math.min(view.top + view.height, clientY));
    const pages = [...root.querySelectorAll<HTMLElement>(".pdf-page-shell[data-page]")];
    const page = pages.find((candidate) => { const rect = candidate.getBoundingClientRect(); return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom; });
    const bounds = page?.getBoundingClientRect(), pageNumber = Number(page?.dataset.page);
    if (!bounds || !Number.isSafeInteger(pageNumber) || bounds.width <= 0 || bounds.height <= 0) { capture(); return; }
    lifetime.anchor = { page: pageNumber, x: (x - bounds.left) / bounds.width, y: (y - bounds.top) / bounds.height,
      viewportX: (x - view.left) / view.width, viewportY: y - view.top };
    lifetime.geometry = geometry(root, pageNumber);
  }, [stage, lifetime, capture]);
  const restore = useCallback(() => {
    const root = stage.current, anchor = lifetime.anchor;
    if (!root || !latest.current.enabled || lifetime.navigating) return;
    if (!anchor) { capture(); return; }
    const bounds = root.querySelector<HTMLElement>(`.pdf-page-shell[data-page="${anchor.page}"]`)?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;
    const view = viewport(root);
    const dx = bounds.left + bounds.width * anchor.x - view.left - view.width * anchor.viewportX;
    const dy = bounds.top + bounds.height * anchor.y - view.top - anchor.viewportY;
    lifetime.geometry = geometry(root, anchor.page);
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) instantScroll(root, root.scrollLeft + dx, root.scrollTop + dy);
  }, [stage, lifetime, capture]);
  const captureRotation = useCallback((page: number, delta: number) => {
    const root = stage.current;
    if (!root) return;
    const anchor = lifetime.anchor?.page === page ? lifetime.anchor : undefined;
    const bounds = root.querySelector<HTMLElement>(`.pdf-page-shell[data-page="${page}"]`)?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;
    const view = viewport(root);
    const x = anchor ? bounds.left + bounds.width * anchor.x : view.left + view.width / 2;
    const y = anchor ? bounds.top + bounds.height * anchor.y : view.top + view.height / 2;
    let px = (x - bounds.left) / bounds.width;
    let py = (y - bounds.top) / bounds.height;
    for (let turn = 0; turn < (delta + 360) % 360; turn += 90) [px, py] = [1 - py, px];
    lifetime.navigating = false;
    lifetime.anchor = { page, x: px, y: py, viewportX: (x - view.left) / view.width, viewportY: view.height / 2 };
    lifetime.geometry = geometry(root, page);
  }, [stage, lifetime]);
  const captureOrRestore = useCallback(() => {
    const root = stage.current, anchor = lifetime.anchor, previous = lifetime.geometry;
    const current = root && anchor ? geometry(root, anchor.page) : undefined;
    // Scroll/rAF and React's focused-page commit may precede ResizeObserver.
    // Do not turn an intermediate layout into a new user reading position.
    if (lifetime.restoreFrame || (previous && current && current.some((value, index) => Math.abs(value - previous[index]) > 0.5))) restore();
    else capture();
  }, [stage, lifetime, capture, restore]);
  const settleNavigation = useCallback(() => {
    lifetime.navigating = false;
    if (lifetime.target) { lifetime.anchor = lifetime.target; lifetime.target = undefined; restore(); }
    else capture();
  }, [lifetime, restore, capture]);
  useLayoutEffect(() => { restore(); }, [restore, options.enabled, options.zoom, options.width, options.layout, options.rotation]);
  // The viewport observer and scroll capture share a frame. React may commit the
  // newly visible page after that capture, so replace the old page's anchor now.
  useLayoutEffect(() => { captureOrRestore(); }, [captureOrRestore, options.focusedPage]);
  useEffect(() => {
    const root = stage.current;
    if (!root || !options.enabled) return;
    const scroll = () => {
      if (lifetime.navigating) {
        clearTimeout(lifetime.navigationTimer);
        lifetime.navigationTimer = setTimeout(settleNavigation, 150);
        return;
      }
      if (lifetime.restoreFrame || lifetime.captureFrame) return;
      lifetime.captureFrame = requestAnimationFrame(() => { lifetime.captureFrame = 0; captureOrRestore(); });
    };
    const resize = () => {
      cancelAnimationFrame(lifetime.captureFrame); lifetime.captureFrame = 0;
      if (!lifetime.restoreFrame) lifetime.restoreFrame = requestAnimationFrame(() => { lifetime.restoreFrame = 0; restore(); });
    };
    const intent = () => {
      clearTimeout(lifetime.navigationTimer); lifetime.navigating = false; lifetime.target = undefined;
      instantScroll(root, root.scrollLeft, root.scrollTop);
      cancelAnimationFrame(lifetime.restoreFrame); lifetime.restoreFrame = 0; capture();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(root); if (frame.current) observer.observe(frame.current);
    root.addEventListener("scroll", scroll, { passive: true });
    root.addEventListener("wheel", intent, { passive: true });
    root.addEventListener("pointerdown", intent, { passive: true });
    capture();
    return () => {
      observer.disconnect(); cancelAnimationFrame(lifetime.captureFrame); cancelAnimationFrame(lifetime.restoreFrame);
      clearTimeout(lifetime.navigationTimer);
      root.removeEventListener("scroll", scroll); root.removeEventListener("wheel", intent); root.removeEventListener("pointerdown", intent);
    };
  }, [stage, frame, options.enabled, lifetime, capture, captureOrRestore, restore, settleNavigation]);
  return { capture() {
    clearTimeout(lifetime.navigationTimer); lifetime.navigating = false; lifetime.target = undefined;
    const root = stage.current; if (root) instantScroll(root, root.scrollLeft, root.scrollTop); capture();
  }, captureAt(clientX: number, clientY: number) {
    clearTimeout(lifetime.navigationTimer); lifetime.navigating = false; lifetime.target = undefined;
    const root = stage.current;
    if (root) instantScroll(root, root.scrollLeft, root.scrollTop);
    cancelAnimationFrame(lifetime.restoreFrame); lifetime.restoreFrame = 0;
    cancelAnimationFrame(lifetime.captureFrame); lifetime.captureFrame = 0;
    captureAt(clientX, clientY);
  }, captureRotation(page: number, delta: number) {
    captureRotation(page, delta);
  }, reset(page?: number, topRatio = 0) {
    lifetime.anchor = undefined;
    lifetime.geometry = undefined;
    lifetime.target = page === undefined ? undefined : { page, x: 0, y: topRatio, viewportX: 0, viewportY: 0 };
    lifetime.navigating = true;
    clearTimeout(lifetime.navigationTimer);
    lifetime.navigationTimer = setTimeout(settleNavigation, 150);
    cancelAnimationFrame(lifetime.captureFrame); lifetime.captureFrame = 0;
    cancelAnimationFrame(lifetime.restoreFrame); lifetime.restoreFrame = 0;
  } };
}
