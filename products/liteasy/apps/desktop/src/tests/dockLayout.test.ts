import { describe, expect, test } from "vitest";
import {
  createDefaultDockLayout,
  findDockItemRegion,
  closeDockItem,
  moveDockItem,
  normalizeDockLayout,
  openDockItem,
  splitDockRegion,
  removeDockRegion,
} from "../app/features/dock/dockLayout";

describe("dock layout", () => {
  test("starts with the library and right assistant while reading and bottom regions are empty", () => {
    const layout = createDefaultDockLayout();

    expect(layout.regions.left).toEqual({
      activeItemId: "library",
      itemIds: ["library"],
    });
    expect(layout.regions.main.itemIds).toEqual([]);
    expect(layout.regions.right.itemIds).toEqual(["assistant"]);
    expect(layout.regions.bottom.itemIds).toEqual([]);
  });

  test("moves a tab across allowed regions and leaves a real empty region", () => {
    const layout = moveDockItem(
      createDefaultDockLayout(),
      "assistant",
      "right",
    );

    expect(layout.regions.bottom).toEqual({
      activeItemId: null,
      itemIds: [],
    });
    expect(layout.regions.right).toEqual({
      activeItemId: "assistant",
      itemIds: ["assistant"],
    });
    expect(findDockItemRegion(layout, "assistant")).toBe("right");
  });

  test("rejects a drop outside an item's allowed regions", () => {
    const layout = createDefaultDockLayout();

    expect(moveDockItem(layout, "artifacts", "left")).toBe(layout);
  });

  test("opens a missing activity item in its preferred region", () => {
    const layout = openDockItem(createDefaultDockLayout(), "organization");

    expect(layout.regions.left.itemIds).toEqual(["library"]);
    expect(layout.regions.main.itemIds).toEqual(["organization"]);
    expect(layout.regions.main.activeItemId).toBe("organization");
  });

  test("keeps the artifact library in the left rail and artifacts in the center", () => {
    const libraryLayout = openDockItem(
      createDefaultDockLayout(),
      "artifact-library",
    );

    expect(libraryLayout.regions.left).toEqual({
      activeItemId: "artifact-library",
      itemIds: ["library", "artifact-library"],
    });
    expect(findDockItemRegion(libraryLayout, "artifact-library")).toBe("left");

    const artifactLayout = openDockItem(libraryLayout, "artifacts");
    expect(artifactLayout.regions.main).toEqual({
      activeItemId: "artifacts",
      itemIds: ["artifacts"],
    });
    expect(findDockItemRegion(artifactLayout, "artifacts")).toBe("main");
  });

  test("retains existing left tabs when a new item opens there", () => {
    const layout = moveDockItem(createDefaultDockLayout(), "assistant", "left");

    expect(layout.regions.left).toEqual({
      activeItemId: "assistant",
      itemIds: ["library", "assistant"],
    });
    expect(findDockItemRegion(layout, "library")).toBe("left");
  });

  test("closes a dock item and activates the nearest remaining tab", () => {
    const layout = moveDockItem(
      createDefaultDockLayout(),
      "assistant",
      "bottom",
    );
    const closed = closeDockItem(layout, "assistant");

    expect(closed.regions.bottom).toEqual({
      activeItemId: null,
      itemIds: [],
    });
    expect(findDockItemRegion(closed, "assistant")).toBeNull();
  });

  test("normalizes duplicate, unknown and invalid stored items without restoring a legacy Reader", () => {
    const layout = normalizeDockLayout({
      regions: {
        bottom: {
          activeItemId: "assistant",
          itemIds: ["unknown", "assistant", "library"],
        },
        left: {
          activeItemId: "reader",
          itemIds: ["reader", "library"],
        },
        main: {
          activeItemId: null,
          itemIds: [],
        },
        right: {
          activeItemId: "assistant",
          itemIds: ["assistant"],
        },
      },
      version: 1,
    });

    expect(layout.regions.left.itemIds).toEqual(["library"]);
    expect(layout.regions.bottom.itemIds).toEqual([]);
    expect(layout.regions.right.itemIds).toEqual(["assistant"]);
    expect(layout.regions.main.itemIds).toEqual([]);
  });

  test("migrates legacy standalone artifact dock items out of stored layouts", () => {
    const layout = normalizeDockLayout({
      regions: {
        bottom: {
          activeItemId: "artifacts",
          itemIds: ["artifacts"],
        },
        left: {
          activeItemId: "library",
          itemIds: ["library"],
        },
        main: {
          activeItemId: "reader",
          itemIds: ["reader"],
        },
        right: {
          activeItemId: "assistant",
          itemIds: ["assistant"],
        },
      },
      version: 1,
    });

    expect(layout.regions.bottom).toEqual({
      activeItemId: null,
      itemIds: [],
    });
    expect(layout.regions.main.itemIds).toEqual([]);
  });

  test("migrates legacy multi-tab left regions to the active tab", () => {
    const layout = normalizeDockLayout({
      regions: {
        bottom: {
          activeItemId: null,
          itemIds: [],
        },
        left: {
          activeItemId: "organization",
          itemIds: ["library", "organization", "settings"],
        },
        main: {
          activeItemId: "reader",
          itemIds: ["reader"],
        },
        right: {
          activeItemId: "assistant",
          itemIds: ["assistant"],
        },
      },
      version: 1,
    });

    expect(layout.regions.left).toEqual({
      activeItemId: "organization",
      itemIds: ["organization"],
    });
  });

  test("falls back safely when a future layout schema is not understood", () => {
    const layout = normalizeDockLayout({
      regions: {
        bottom: { activeItemId: null, itemIds: [] },
        left: { activeItemId: null, itemIds: [] },
        main: { activeItemId: null, itemIds: [] },
        right: { activeItemId: null, itemIds: [] },
      },
      version: 99,
    });

    expect(layout).toEqual(createDefaultDockLayout());
  });
});

test("persists independently split containers and evacuates their tabs on close", () => {
  let layout = splitDockRegion(
    createDefaultDockLayout(),
    "main",
    "right",
    "bar-one",
  );
  layout = splitDockRegion(layout, "bar-one", "left", "bar-two");
  layout = moveDockItem(layout, "board", "bar-one");
  layout = moveDockItem(layout, "notes", "bar-two");
  layout = { ...layout, regionWidths: { "bar-one": 39 } };
  const restored = normalizeDockLayout(JSON.parse(JSON.stringify(layout)));
  expect(restored.horizontalOrder).toEqual([
    "left",
    "main",
    "bar-two",
    "bar-one",
    "right",
  ]);
  expect(restored.regionWidths["bar-one"]).toBe(39);
  expect(findDockItemRegion(restored, "board")).toBe("bar-one");
  expect(restored.regions.right.itemIds).toEqual(["assistant"]);
  const closed = removeDockRegion(restored, "bar-one");
  expect(closed.regions["bar-one"]).toBeUndefined();
  expect(findDockItemRegion(closed, "board")).toBe("main");
  expect(closed.horizontalOrder).toEqual(["left", "main", "bar-two", "right"]);
});

test("migrates v1 layouts without losing tab identity and accepts multiple tabs after migration", () => {
  const layout = normalizeDockLayout({
    version: 1,
    regions: {
      left: { activeItemId: "library", itemIds: ["library"] },
      right: { activeItemId: "assistant", itemIds: ["assistant"] },
    },
  });
  expect(layout.version).toBe(2);
  expect(layout.horizontalOrder).toEqual(["left", "main", "right"]);
  expect(
    normalizeDockLayout(moveDockItem(layout, "notes", "left")).regions.left
      .itemIds,
  ).toEqual(["library", "notes"]);
});

test("splits bottom containers alongside each other and restores their row", () => {
  let layout = splitDockRegion(
    createDefaultDockLayout(),
    "bottom",
    "right",
    "bar-session",
  );
  layout = splitDockRegion(layout, "bar-session", "left", "bar-notes");
  layout = moveDockItem(layout, "assistant", "bar-session");
  const restored = normalizeDockLayout(layout);
  expect(restored.bottomOrder).toEqual(["bottom", "bar-notes", "bar-session"]);
  expect(restored.horizontalOrder).toEqual(["left", "main", "right"]);
  expect(removeDockRegion(restored, "bar-session").bottomOrder).toEqual([
    "bottom",
    "bar-notes",
  ]);
});

test("migrates the retired reading catalog to the single library without duplicate tabs", () => {
  const layout = normalizeDockLayout({ version: 2, regions: {
    left: { itemIds: ["library"], activeItemId: "library" },
    main: { itemIds: ["reading-library"], activeItemId: "reading-library" }
  } });
  expect(Object.values(layout.regions).flatMap((region) => region.itemIds).filter((id) => id === "library")).toHaveLength(1);
  expect(JSON.stringify(layout)).not.toContain("reading-library");
  const relocated = normalizeDockLayout({ version: 2, regions: {
    main: { itemIds: ["reading-library"], activeItemId: "reading-library" }
  } });
  expect(relocated.regions.main.activeItemId).toBe("library");
});
