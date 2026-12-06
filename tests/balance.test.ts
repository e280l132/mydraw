import { describe, expect, it } from "vitest";
import { balanceLayout } from "../shared/balance";
import type { LayoutInput, LayoutResult } from "../shared/layout";

const box = (x: number, y: number, width = 100, height = 60) => ({ x, y, width, height });
const result = (nodes: Record<string, ReturnType<typeof box>>, zones: Record<string, ReturnType<typeof box>> = {}): LayoutResult => {
  const all = [...Object.values(nodes), ...Object.values(zones)];
  const x = Math.min(...all.map((b) => b.x));
  const y = Math.min(...all.map((b) => b.y));
  return {
    nodes: new Map(Object.entries(nodes)),
    zones: new Map(Object.entries(zones)),
    edges: new Map(),
    bounds: { x, y, width: Math.max(...all.map((b) => b.x + b.width)) - x, height: Math.max(...all.map((b) => b.y + b.height)) - y },
    orthogonal: true,
  } as unknown as LayoutResult;
};
const cx = (l: LayoutResult, id: string) => l.nodes.get(id)!.x + l.nodes.get(id)!.width / 2;

describe("balanceLayout", () => {
  it("centres a spine over the fan below it (top-down)", () => {
    const layout = result({ isp: box(0, 0), fw: box(0, 120), a: box(0, 240), b: box(200, 240), c: box(400, 240) });
    const input: LayoutInput = {
      direction: "down",
      nodes: ["isp", "fw", "a", "b", "c"].map((id) => ({ id, width: 100, height: 60 })),
      edges: [
        { id: "e1", from: "isp", to: "fw" },
        { id: "e2", from: "fw", to: "a" },
        { id: "e3", from: "fw", to: "b" },
        { id: "e4", from: "fw", to: "c" },
      ],
    };
    const out = balanceLayout(layout, input);
    expect(cx(out.layout, "fw")).toBe(250);
    expect(cx(out.layout, "isp")).toBe(250);
    expect(out.moved).toBe(2);
  });

  it("centres over a zone it points at", () => {
    const layout = result({ sw: box(0, 0) }, { lan: box(0, 120, 600, 200) });
    const input: LayoutInput = { direction: "down", nodes: [{ id: "sw", width: 100, height: 60 }], zones: [{ id: "lan", titleHeight: 30, minWidth: 0 }], edges: [{ id: "e", from: "sw", to: "lan" }] };
    expect(cx(balanceLayout(layout, input).layout, "sw")).toBe(300);
  });

  it("stops short of a node in the way", () => {
    // lb (left-to-right) feeds two servers far below; a box sits between it and their middle.
    const layout = result({ lb: box(0, 0), block: box(0, 140), s1: box(300, 0), s2: box(300, 400) });
    const input: LayoutInput = {
      nodes: ["lb", "block", "s1", "s2"].map((id) => ({ id, width: 100, height: 60 })),
      edges: [
        { id: "e1", from: "lb", to: "s1" },
        { id: "e2", from: "lb", to: "s2" },
      ],
    };
    const out = balanceLayout(layout, input).layout;
    const lb = out.nodes.get("lb")!;
    expect(lb.y).toBeGreaterThan(0);
    expect(lb.y + lb.height + 24).toBeLessThanOrEqual(140);
  });

  it("keeps fixed nodes and nodes inside their zone", () => {
    const layout = result({ a: box(20, 50), t1: box(300, 50), t2: box(300, 600) }, { z: box(0, 0, 150, 200) });
    const input: LayoutInput = {
      nodes: [
        { id: "a", width: 100, height: 60, zone: "z" },
        { id: "t1", width: 100, height: 60 },
        { id: "t2", width: 100, height: 60 },
      ],
      zones: [{ id: "z", titleHeight: 30, minWidth: 0 }],
      edges: [
        { id: "e1", from: "a", to: "t1" },
        { id: "e2", from: "a", to: "t2" },
      ],
    };
    const a = balanceLayout(layout, input).layout.nodes.get("a")!;
    expect(a.y + a.height).toBeLessThanOrEqual(200 - 12 + 0.5);
    expect(balanceLayout(layout, input, { fixed: new Set(["a"]) }).moved).toBe(0);
  });
});

describe("balanceLayout chains", () => {
  it("lines a chain up behind a node that moved to the middle of what feeds it", () => {
    // a1, a2 feed q (left to right); q -> w -> m all start level with a1.
    const layout = result({ a1: box(0, 0), a2: box(0, 300), q: box(200, 0), w: box(400, 0), m: box(600, 0) });
    const input: LayoutInput = {
      nodes: ["a1", "a2", "q", "w", "m"].map((id) => ({ id, width: 100, height: 60 })),
      edges: [
        { id: "e1", from: "a1", to: "q" },
        { id: "e2", from: "a2", to: "q" },
        { id: "e3", from: "q", to: "w" },
        { id: "e4", from: "w", to: "m" },
      ],
    };
    const out = balanceLayout(layout, input).layout;
    expect(out.nodes.get("q")!.y).toBe(150);
    expect(out.nodes.get("w")!.y).toBe(150);
    expect(out.nodes.get("m")!.y).toBe(150);
  });
});
