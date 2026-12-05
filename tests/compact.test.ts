import { describe, expect, it } from "vitest";
import { compactLayout } from "../shared/compact";
import type { LayoutInput, LayoutResult } from "../shared/layout";

const box = (x: number, y: number, width = 100, height = 60) => ({ x, y, width, height });
const result = (nodes: Record<string, ReturnType<typeof box>>, zones: Record<string, ReturnType<typeof box>> = {}): LayoutResult =>
  ({ nodes: new Map(Object.entries(nodes)), zones: new Map(Object.entries(zones)), edges: new Map(), bounds: box(0, 0, 0, 0), orthogonal: true }) as unknown as LayoutResult;

describe("compactLayout", () => {
  it("closes a gap between columns, keeping a column together", () => {
    const input: LayoutInput = { nodes: [{ id: "a", width: 100, height: 60 }, { id: "b", width: 100, height: 60 }, { id: "c", width: 100, height: 60 }], edges: [] };
    const out = compactLayout(result({ a: box(0, 0), b: box(500, 0), c: box(500, 200) }), input, { gapAlong: 90, gapAcross: 60 });
    expect(out.nodes.get("b")!.x).toBe(190);
    expect(out.nodes.get("c")!.x).toBe(190);
    expect(out.nodes.get("c")!.y).toBe(120);
  });

  it("shrinks a zone around its contents and moves it with them", () => {
    const input: LayoutInput = {
      nodes: [{ id: "a", width: 100, height: 60 }, { id: "b", width: 100, height: 60, zone: "z" }],
      zones: [{ id: "z", titleHeight: 30, minWidth: 80 }],
      edges: [],
    };
    const out = compactLayout(result({ a: box(0, 0), b: box(424, 54) }, { z: box(400, 0, 600, 400) }), input, { gapAlong: 90, gapAcross: 60 });
    const z = out.zones.get("z")!;
    expect(z.width).toBe(148);
    expect(z.height).toBe(138);
    expect(z.x).toBe(190);
    expect(out.nodes.get("b")!.x).toBe(214);
  });

  it("never moves anything right or down, nor overlaps", () => {
    const input: LayoutInput = { nodes: ["a", "b", "c", "d"].map((id) => ({ id, width: 100, height: 60 })), edges: [] };
    const before = { a: box(0, 0), b: box(150, 0), c: box(0, 300), d: box(300, 300) };
    const out = compactLayout(result(before), input, { gapAlong: 40, gapAcross: 40 });
    for (const [id, b] of Object.entries(before)) {
      expect(out.nodes.get(id)!.x).toBeLessThanOrEqual(b.x);
      expect(out.nodes.get(id)!.y).toBeLessThanOrEqual(b.y);
    }
    const bs = [...out.nodes.values()];
    for (const p of bs) for (const q of bs) if (p !== q) expect(p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y).toBe(true);
  });
});
