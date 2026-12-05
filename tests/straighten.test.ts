import { describe, expect, it } from "vitest";
import { straightenLayout } from "../shared/straighten";
import type { LayoutInput, LayoutResult } from "../shared/layout";

const box = (x: number, y: number, width = 100, height = 60) => ({ x, y, width, height });
const layoutOf = (nodes: Record<string, ReturnType<typeof box>>, zones: Record<string, ReturnType<typeof box>> = {}): LayoutResult =>
  ({ nodes: new Map(Object.entries(nodes)), zones: new Map(Object.entries(zones)), edges: new Map(), bounds: box(0, 0, 1000, 600), orthogonal: true }) as unknown as LayoutResult;

describe("straightenLayout", () => {
  it("slides a node level with its neighbour", () => {
    const input: LayoutInput = { nodes: [{ id: "a", width: 100, height: 60 }, { id: "b", width: 100, height: 60 }], edges: [{ id: "e", from: "a", to: "b" }], direction: "right" };
    const r = straightenLayout(layoutOf({ a: box(0, 100), b: box(300, 160) }), input);
    expect(r.moved).toBe(1);
    const a = r.layout.nodes.get("a")!;
    const b = r.layout.nodes.get("b")!;
    expect(a.y + a.height / 2).toBe(b.y + b.height / 2);
  });

  it("keeps a node inside its zone and clear of other nodes", () => {
    const input: LayoutInput = {
      nodes: [{ id: "a", width: 100, height: 60, zone: "z" }, { id: "b", width: 100, height: 60 }, { id: "c", width: 100, height: 60 }],
      zones: [{ id: "z", titleHeight: 30, minWidth: 80 }],
      edges: [{ id: "e", from: "a", to: "b" }],
      direction: "right",
      zonePadding: 24,
    };
    // b sits far below the zone: a cannot follow it out of the zone.
    const r = straightenLayout(layoutOf({ a: box(20, 50), b: box(400, 400), c: box(400, 50) }, { z: box(0, 0, 160, 140) }), input);
    expect(r.moved).toBe(0);
    expect(r.layout.nodes.get("a")).toEqual(box(20, 50));
  });

  it("leaves fixed nodes alone", () => {
    const input: LayoutInput = { nodes: [{ id: "a", width: 100, height: 60 }, { id: "b", width: 100, height: 60 }], edges: [{ id: "e", from: "a", to: "b" }], direction: "right" };
    const r = straightenLayout(layoutOf({ a: box(0, 100), b: box(300, 160) }), input, { fixed: new Set(["a", "b"]) });
    expect(r.moved).toBe(0);
  });
});
