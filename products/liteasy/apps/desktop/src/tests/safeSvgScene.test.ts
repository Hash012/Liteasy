import { describe, expect, test } from "vitest";
import { createSafeSvgScene } from "../app/features/visualization/rendering/safeSvgScene";

describe("createSafeSvgScene", () => {
  test("escapes labels and rejects external resources", () => {
    const scene = createSafeSvgScene({
      width: 640,
      height: 360,
      nodes: [
        {
          id: "n-1",
          label: "<script>alert(1)</script>",
          x: 20,
          y: 20,
          width: 120,
          height: 40
        }
      ],
      edges: []
    });

    expect(scene.svg).not.toContain("<script>");
    expect(scene.svg).not.toContain("href=");
    expect(scene.svg).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  test("rejects scene geometry outside bounded dimensions", () => {
    expect(() => createSafeSvgScene({
      width: 64,
      height: 360,
      nodes: [],
      edges: []
    })).toThrow("scene_size_invalid");
  });
});

test("wraps whole words and keeps full relationship labels for export", () => {
  const label = "same dimension permits summing with";
  const scene = createSafeSvgScene({ width: 640, height: 360,
    nodes: ["Layer-type comparison", "位置编码与输入嵌入的维度相同"].map((text, index) => ({
      id: `n${index}`, label: text, x: 20 + 350 * index, y: 80, width: 144, height: 76
    })), edges: [{ id: "e1", from: "n0", to: "n1", factual: true, label }] });
  expect(scene.svg).toContain(">comparison</text>");
  expect(scene.svg).toContain(`<title>${label}</title>`);
  expect(scene.svg.match(/<tspan /g)).toHaveLength(2);
});
