import { expect, test } from "vitest";
import { angle, rotateRect, rotateStroke, suggestedRotation } from "../app/features/pdf/pdfRotation";

test("rotates annotation coordinates and ink without changing stored geometry", () => {
  const rect = { left: 10, top: 25, width: 32, height: 12 };
  expect(rotateRect(rect, 90)).toEqual({ left: 63, top: 10, width: 12, height: 32 });
  const ink = { color: "red", width: 1, points: [{ x: 15, y: 23 }] };
  for (const degrees of [0, 90, 180, 270]) {
    expect(rotateRect(rotateRect(rect, degrees), -degrees)).toEqual(rect);
    expect(rotateStroke(rotateStroke(ink, degrees), -degrees)).toEqual(ink);
  }
  expect(angle(-90)).toBe(270);
});
test("suggests orientation only for dominant text and respects native rotation", () => {
  const item = { str: "x".repeat(40), transform: [0, 1] };
  expect(suggestedRotation([item], 0)).toBe(90);
  expect(suggestedRotation([item], 90)).toBe(0);
  expect(suggestedRotation([item, { ...item, transform: [1, 0] }], 0)).toBe(0);
});
