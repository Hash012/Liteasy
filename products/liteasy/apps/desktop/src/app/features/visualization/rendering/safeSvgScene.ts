import type { SceneEdgeV1, SceneNodeV1, SvgSceneV1 } from "./scene.types";

const minSceneWidth = 160;
const maxSceneWidth = 150000;
const minSceneHeight = 120;
const maxSceneHeight = 150000;
const idPattern = /^[A-Za-z][A-Za-z0-9_-]{0,119}$/;

type SafeSvgSceneInput = Omit<SvgSceneV1, "svg"> & {
  description?: string;
};

function assertFiniteNumber(value: number, code: string): void {
  if (!Number.isFinite(value)) throw new Error(code);
}

function assertStableId(value: string): void {
  if (!idPattern.test(value)) throw new Error("scene_id_invalid");
}

function escapeText(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function numericAttribute(value: number): string {
  assertFiniteNumber(value, "scene_geometry_invalid");
  return Number(value.toFixed(3)).toString();
}

function centerOf(node: SceneNodeV1): { x: number; y: number } {
  return {
    x: node.x + node.width / 2,
    y: node.y + node.height / 2
  };
}

function validateScene(input: SafeSvgSceneInput): void {
  assertFiniteNumber(input.width, "scene_size_invalid");
  assertFiniteNumber(input.height, "scene_size_invalid");
  if (input.width < minSceneWidth || input.width > maxSceneWidth || input.height < minSceneHeight || input.height > maxSceneHeight) {
    throw new Error("scene_size_invalid");
  }

  const nodeIds = new Set<string>();
  for (const node of input.nodes) {
    assertStableId(node.id);
    if (nodeIds.has(node.id)) throw new Error("scene_reference_invalid");
    nodeIds.add(node.id);
    if (node.label.length > 500 || node.role?.length && node.role.length > 80) throw new Error("scene_text_invalid");
    for (const value of [node.x, node.y, node.width, node.height]) assertFiniteNumber(value, "scene_geometry_invalid");
    if (node.width <= 0 || node.height <= 0 || node.x < 0 || node.y < 0 || node.x + node.width > input.width || node.y + node.height > input.height) {
      throw new Error("scene_geometry_invalid");
    }
  }

  const edgeIds = new Set<string>();
  for (const edge of input.edges) {
    assertStableId(edge.id);
    if (edgeIds.has(edge.id)) throw new Error("scene_reference_invalid");
    edgeIds.add(edge.id);
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) throw new Error("scene_reference_invalid");
    if (edge.label && edge.label.length > 500) throw new Error("scene_text_invalid");
  }
}

function renderEdge(edge: SceneEdgeV1, nodesById: ReadonlyMap<string, SceneNodeV1>): string {
  const source = nodesById.get(edge.from)!;
  const target = nodesById.get(edge.to)!;
  const from = centerOf(source);
  const to = centerOf(target);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const sourceFactor = Math.max(Math.abs(dx) / (source.width / 2), Math.abs(dy) / (source.height / 2)) || 1;
  const targetFactor = Math.max(Math.abs(dx) / (target.width / 2), Math.abs(dy) / (target.height / 2)) || 1;
  const start = { x: from.x + dx / sourceFactor, y: from.y + dy / sourceFactor };
  const end = { x: to.x - dx / targetFactor, y: to.y - dy / targetFactor };
  const path = edge.from === edge.to
    ? `M ${numericAttribute(source.x + source.width * 0.65)} ${numericAttribute(source.y)} C ${numericAttribute(source.x + source.width * 0.65)} ${numericAttribute(source.y - 28)}, ${numericAttribute(source.x + source.width * 0.35)} ${numericAttribute(source.y - 28)}, ${numericAttribute(source.x + source.width * 0.35)} ${numericAttribute(source.y)}`
    : `M ${numericAttribute(start.x)} ${numericAttribute(start.y)} L ${numericAttribute(end.x)} ${numericAttribute(end.y)}`;
  const labelX = edge.from === edge.to ? source.x + source.width / 2 : (from.x + to.x) / 2;
  const labelY = edge.from === edge.to ? Math.max(12, source.y - 18) : (from.y + to.y) / 2 - 8;
  const edgeText = edge.label ? wrapText(edge.label, 26, 2) : [];
  const label = edge.label
    ? `<title>${escapeText(edge.label)}</title><text x="${numericAttribute(labelX)}" y="${numericAttribute(labelY)}" text-anchor="middle" fill="#334155" stroke="#FFFFFF" stroke-width="4" paint-order="stroke" font-size="12">${edgeText.map((line, index) => `<tspan x="${numericAttribute(labelX)}" dy="${index === 0 ? (edgeText.length - 1) * -14 : 14}">${escapeText(line)}</tspan>`).join("")}</text>`
    : "";
  return `<g id="edge-${escapeText(edge.id)}" data-factual="${edge.factual === false ? "false" : "true"}"><path d="${path}" fill="none" stroke="#475569" stroke-width="1.5" marker-end="url(#scene-arrow)"/>${label}</g>`;
}

function renderNode(node: SceneNodeV1): string {
  const role = node.role ? ` data-role="${escapeText(node.role)}"` : "";
  const labelX = node.x + node.width / 2;
  const labelLines = wrapText(node.label, 19, node.description ? 2 : 3);
  const descriptionLines = node.description ? wrapText(node.description, 23, 2) : [];
  const lines = [...labelLines, ...descriptionLines];
  const firstY = node.y + node.height / 2 - (lines.length - 1) * 8 + 4;
  const text = lines.map((line, index) => `<text x="${numericAttribute(labelX)}" y="${numericAttribute(firstY + index * 16)}" text-anchor="middle" fill="${index < labelLines.length ? "#0F172A" : "#475569"}" font-size="${index < labelLines.length ? 13 : 11}">${escapeText(line)}</text>`).join("");
  return `<g id="object-${escapeText(node.id)}" data-object-id="${escapeText(node.id)}"${role} tabindex="0"><title>${escapeText(node.description ? `${node.label}: ${node.description}` : node.label)}</title><rect x="${numericAttribute(node.x)}" y="${numericAttribute(node.y)}" width="${numericAttribute(node.width)}" height="${numericAttribute(node.height)}" rx="6" fill="#F8FAFC" stroke="#64748B" stroke-width="1"/>${text}</g>`;
}

function wrapText(value: string, limit: number, maxLines: number): string[] {
  const characters = Array.from(value.trim());
  const lines: string[] = [];
  let start = 0;
  while (start < characters.length && lines.length < maxLines) {
    let end = start;
    let lastSpace = start;
    let width = 0;
    while (end < characters.length) {
      width += /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}，。？！]/u.test(characters[end]) ? 2 : 1;
      if (width > limit) break;
      if (/\s/u.test(characters[end])) lastSpace = end;
      end++;
    }
    if (end < characters.length && lastSpace > start && /[a-z0-9]/i.test(characters[end - 1]) && /[a-z0-9]/i.test(characters[end])) {
      end = lastSpace;
    }
    const line = characters.slice(start, end).join("").trim();
    if (line) lines.push(line);
    start = end;
    while (start < characters.length && /\s/u.test(characters[start])) start++;
  }
  if (start < characters.length) lines[lines.length - 1] += "…";
  return lines.length ? lines : [""];
}

export function createSafeSvgScene(input: SafeSvgSceneInput): SvgSceneV1 {
  validateScene(input);
  const nodes = [...input.nodes].sort((a, b) => a.id.localeCompare(b.id));
  const edges = [...input.edges].sort((a, b) => a.id.localeCompare(b.id));
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const summary = (input.description ?? nodes.map((node) => node.label).join(", ")).slice(0, 400);
  const svg = [
    `<svg viewBox="0 0 ${numericAttribute(input.width)} ${numericAttribute(input.height)}" width="${numericAttribute(input.width)}" height="${numericAttribute(input.height)}" role="img" aria-labelledby="scene-title scene-desc" xmlns="http://www.w3.org/2000/svg">`,
    `<title id="scene-title">Liteasy visualization scene</title>`,
    `<desc id="scene-desc">${escapeText(summary || "Visualization scene")}</desc>`,
    `<defs><marker id="scene-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><polygon points="0,0 10,5 0,10" fill="#475569"/></marker></defs>`,
    `<rect x="0" y="0" width="${numericAttribute(input.width)}" height="${numericAttribute(input.height)}" fill="#FFFFFF"/>`,
    ...edges.map((edge) => renderEdge(edge, nodesById)),
    ...nodes.map(renderNode),
    `</svg>`
  ].join("");

  return { width: input.width, height: input.height, nodes, edges, svg };
}
