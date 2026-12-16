import { useRef, useState } from "react";
import {
  activateDockItem,
  closeDockItem,
  findDockItemRegion,
  moveDockItem,
  openDockItem,
  createDefaultDockLayout,
  resizeDockBoundary,
  normalizeDockLayout,
  type DockBoundaryResize,
} from "./dockLayout";
import type { DockItemId, DockLayout, DockRegionId } from "./dock.types";

export function useDockLayout() {
  const [layout, setLayoutState] = useState<DockLayout>(() => {
    const initial = createDefaultDockLayout();
    initial.bottomOrder = [];
    initial.regions.left = { itemIds: [], activeItemId: null };
    initial.regions.right = { itemIds: [], activeItemId: null };
    return initial;
  });
  const layoutRef = useRef(layout);
  const [dynamicItemRegions, setDynamicItemRegions] = useState<Record<string, DockRegionId>>({});
  const dynamicItemRegionsRef = useRef(dynamicItemRegions);

  function updateLayout(updater: (current: DockLayout) => DockLayout) {
    const current = layoutRef.current;
    const next = updater(current);
    if (next !== current) {
      layoutRef.current = next;
      setLayoutState(next);
    }
  }

  return {
    replaceLayout(next: DockLayout) {
      const normalized = normalizeDockLayout(next);
      updateLayout(() => ({
        ...createDefaultDockLayout(),
        bottomOrder: [],
        regions: { left: normalized.regions.left, main: normalized.regions.main, right: normalized.regions.right,
          bottom: { itemIds: [], activeItemId: null } }
      }));
    },
    activateItem(regionId: DockRegionId, itemId: DockItemId) {
      updateLayout((current) => activateDockItem(current, regionId, itemId));
    },
    closeItem(itemId: DockItemId) {
      updateLayout((current) => closeDockItem(current, itemId));
    },
    findItemRegion(itemId: DockItemId) {
      return findDockItemRegion(layoutRef.current, itemId);
    },
    findDynamicItemRegion(itemId: string) {
      const region = dynamicItemRegionsRef.current[itemId];
      return region && layoutRef.current.regions[region] ? region : null;
    },
    dynamicItemRegions,
    layout,
    moveItem(itemId: DockItemId, targetRegionId: DockRegionId) {
      updateLayout((current) => moveDockItem(current, itemId, targetRegionId === "bottom" ? "main" : targetRegionId));
    },
    moveDynamicItem(itemId: string, targetRegionId: DockRegionId) {
      const next = {
        ...dynamicItemRegionsRef.current,
        [itemId]: targetRegionId === "bottom" ? "main" as const : targetRegionId,
      };
      dynamicItemRegionsRef.current = next;
      setDynamicItemRegions(next);
    },
    forgetDynamicItems(ids: string[]) {
      const next = { ...dynamicItemRegionsRef.current };
      for (const id of ids) delete next[id];
      dynamicItemRegionsRef.current = next;
      setDynamicItemRegions(next);
    },
    resetWidths() {
      updateLayout(current => Object.keys(current.regionWidths).length ? { ...current, regionWidths: {} } : current);
    },
    resizeBoundary(input: DockBoundaryResize) {
      updateLayout((current) => resizeDockBoundary(current, input));
    },
    openItem(itemId: DockItemId) {
      updateLayout((current) => openDockItem(current, itemId));
    },
  };
}
