import type { PdfAnnotationRect, PdfAnnotationV2 } from "./pdfAnnotationStorage";
import type { PdfInkStroke } from "./pdfInk";

export type PdfPageRotation = 0 | 90 | 180 | 270;
export type PdfRotationState = { defaultRotation: PdfPageRotation; pageRotations: Record<number, PdfPageRotation>; ignored: number[] };
export const emptyRotation: PdfRotationState = { defaultRotation: 0, pageRotations: {}, ignored: [] };
export function angle(n: number): PdfPageRotation {
  return Number.isInteger(n / 90) ? ((n % 360 + 360) % 360) as PdfPageRotation : 0;
}
export function readRotation(key: string): PdfRotationState {
  try {
    const state = JSON.parse(localStorage.getItem(key) ?? "null");
    if (state && state.pageRotations && Array.isArray(state.ignored)) return { ...state, defaultRotation: angle(state.defaultRotation) };
  } catch { /* Reading remains available without storage. */ }
  return emptyRotation;
}
export function rotateRect(rect: PdfAnnotationRect, degrees: number) {
  let result = rect;
  for (let i = 0; i < angle(degrees); i += 90) {
    const { left, top, width, height } = result;
    result = { ...result, left: Math.max(0, 100 - top - height), top: left, width: height, height: width };
  }
  return result;
}
export function rotateStroke(stroke: PdfInkStroke, degrees: number) {
  return { ...stroke, points: stroke.points.map(({ x, y }) => {
    for (let i = 0; i < angle(degrees); i += 90) [x, y] = [100 - y, x];
    return { x, y };
  }) };
}
export function rotateAnnotation(a: PdfAnnotationV2, degrees: number): PdfAnnotationV2 {
  if (!degrees) return a;
  return { ...a, rects: a.rects.map(r => rotateRect(r, degrees)),
    ...(a.ink ? { ink: rotateStroke(a.ink, degrees) } : {}),
    ...(a.inkStrokes ? { inkStrokes: a.inkStrokes.map(s => rotateStroke(s, degrees)) } : {}) };
}
export function suggestedRotation(items: readonly unknown[], native: number) {
  let total = 0, right = 0, left = 0;
  for (const item of items) {
    const { str, transform } = item as { str?: string; transform?: number[] };
    if (!str || !transform) continue;
    const count = str.replace(/\s/g, "").length;
    const direction = Math.atan2(transform[1], transform[0]) * 180 / Math.PI - native;
    total += count;
    if (Math.abs(Math.abs(direction % 180) - 90) < 8) {
      if (Math.sin(direction * Math.PI / 180) > 0) right += count;
      else left += count;
    }
  }
  return total >= 30 && Math.max(right, left) > total * 0.8 ? (right > left ? 90 : 270) : 0;
}
