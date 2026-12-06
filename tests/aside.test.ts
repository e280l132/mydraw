import { describe, expect, it } from "vitest";
import { placeSide, splitSide } from "../shared/aside";
import type { LayoutInput, LayoutResult } from "../shared/layout";

const n = (id: string, zone?: string) => ({ id, width: 100, height: 60, ...(zone ? { zone } : {}) });
const box = (x: number, y: number, width = 100, height = 60) => ({ x, y, width, height });
const layoutOf = (nodes: Record<string, ReturnType<typeof box>>, zones: Record<string, ReturnType<typeof box>> = {}): LayoutResult => {
  const all = [...Object.values(nodes), ...Object.values(zones)];
  const x = Math.min(...all.map((b) => b.x));
  const y = Math.min(...all.map((b) => b.y));
  return { nodes: new Map(Object.entries(nodes)), zones: new Map(Object.entries(zones)), edges: new Map(), orthogonal: true, bounds: { x, y, width: Math.max(...all.map((b) => b.x + b.width)) - x, height: Math.max(...all.map((b) => b.y + b.height)) - y } };
};
const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("splitSide", () => {
  const input: LayoutInput = {
    nodes: [n("users"), n("ing", "cluster"), n("web", "shop"), n("api", "shop"), n("prom", "mon"), n("graf", "mon"), n("cw")],
    zones: [
      { id: "cluster", titleHeight: 30, minWidth: 0 },
      { id: "shop", parent: "cluster", titleHeight: 30, minWidth: 0 },
      { id: "mon", parent: "cluster", titleHeight: 30, minWidth: 0 },
    ],
    edges: [
      { id: "e1", from: "users", to: "ing" },
      { id: "e2", from: "ing", to: "web" },
      { id: "e3", from: "ing", to: "api" },
      { id: "s1", from: "prom", to: "shop" },
      { id: "s2", from: "prom", to: "ing" },
      { id: "s3", from: "graf", to: "prom" },
      { id: "s4", from: "cw", to: "cluster" },
    ],
  };
  const side = (id: string) => id.startsWith("s");

  it("finds zones and nodes tied to the rest only by side arrows", () => {
    const s = splitSide(input, side)!;
    expect(s.zones).toEqual(["mon"]);
    expect(s.nodes).toEqual(["cw"]);
    expect(s.main.nodes.map((x) => x.id)).toEqual(["users", "ing", "web", "api"]);
    expect(s.main.edges!.map((e) => e.id)).toEqual(["e1", "e2", "e3"]);
    expect(s.blocks.get("mon")!.nodes.map((x) => x.id)).toEqual(["prom", "graf"]);
    expect(s.blocks.get("mon")!.zones![0].parent).toBeUndefined();
  });

  it("keeps pinned items and returns null when nothing is a side item", () => {
    expect(splitSide(input, side, new Set(["cw", "prom", "graf"]))).toBeNull();
    expect(splitSide(input, () => false)).toBeNull();
  });
});

describe("placeSide", () => {
  it("puts a side node in a band below its zone (left to right), level with what it watches, and grows the zone", () => {
    const input: LayoutInput = {
      nodes: [n("a", "z"), n("b", "z"), n("c"), n("mon", "z")],
      zones: [{ id: "z", titleHeight: 30, minWidth: 0 }],
      edges: [
        { id: "e1", from: "a", to: "b" },
        { id: "e2", from: "b", to: "c" },
        { id: "s1", from: "mon", to: "b" },
      ],
    };
    const split = splitSide(input, (id) => id === "s1")!;
    // z holds a, b in a row; c sits below z (pushed out when z grows).
    const lay = layoutOf({ a: box(24, 54), b: box(224, 54), c: box(0, 300) }, { z: box(0, 0, 348, 138) });
    const out = placeSide(lay, input, split, new Map(), { gap: 40 });
    const mon = out.nodes.get("mon")!;
    const z = out.zones.get("z")!;
    expect(mon.y).toBeGreaterThanOrEqual(54 + 60 + 40);
    expect(mon.x + 50).toBeCloseTo(274, 0); // level with b
    expect(z.y + z.height).toBeGreaterThanOrEqual(mon.y + mon.height + 24);
    expect(overlap(out.nodes.get("c")!, z)).toBe(false);
    expect(out.nodes.get("c")!.y).toBeGreaterThan(300);
  });

  it("moves a side zone's own layout into the band", () => {
    const input: LayoutInput = {
      nodes: [n("a"), n("b"), n("p", "mon"), n("g", "mon")],
      zones: [{ id: "mon", titleHeight: 30, minWidth: 0 }],
      edges: [
        { id: "e1", from: "a", to: "b" },
        { id: "s1", from: "p", to: "a" },
        { id: "s2", from: "g", to: "p" },
      ],
    };
    const split = splitSide(input, (id) => id.startsWith("s"))!;
    const block = layoutOf({ p: box(24, 54), g: box(224, 54) }, { mon: box(0, 0, 348, 138) });
    const out = placeSide(layoutOf({ a: box(0, 0), b: box(200, 0) }), input, split, new Map([["mon", block]]), { gap: 40 });
    const mon = out.zones.get("mon")!;
    expect(mon.y).toBe(100);
    expect(out.nodes.get("p")!.y).toBe(154);
    expect(out.nodes.get("p")!.x - mon.x).toBe(24);
  });
});
