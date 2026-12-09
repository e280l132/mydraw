import { describe, expect, it } from "vitest";
import { layoutGraph, type LayoutInput } from "../shared/layout";
import { mindmapLayout, mindmapRoot, radialLayout, timelineLayout } from "../shared/mindmapLayout";
import { algorithmForShape, classifyGraph } from "../shared/graphShape";
import { specToSequence } from "../shared/sequence";
import type { Box } from "../shared/geometry";

const box = (id: string, w = 100, h = 40) => ({ id, width: w, height: h });
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const noOverlaps = (m: Map<string, Box>) => {
  const all = [...m.values()];
  return all.every((a, i) => all.slice(i + 1).every((b) => !overlap(a, b)));
};

describe("mind map layout", () => {
  const input: LayoutInput = {
    nodes: [box("c", 140, 50), ...["a", "a1", "a2", "b", "b1", "d", "d1", "d2", "d3", "e"].map((id) => box(id))],
    edges: [
      { id: "1", from: "c", to: "a" },
      { id: "2", from: "a", to: "a1" },
      { id: "3", from: "a", to: "a2" },
      { id: "4", from: "c", to: "b" },
      { id: "5", from: "b", to: "b1" },
      { id: "6", from: "c", to: "d" },
      { id: "7", from: "d", to: "d1" },
      { id: "8", from: "d", to: "d2" },
      { id: "9", from: "d", to: "d3" },
      { id: "10", from: "c", to: "e" },
    ],
  };
  it("puts the centre in the middle with branches on both sides, children further out", () => {
    const r = mindmapLayout(input);
    const c = r.nodes.get("c")!;
    const cx = c.x + c.width / 2;
    const sides = ["a", "b", "d", "e"].map((id) => Math.sign(r.nodes.get(id)!.x + 50 - cx));
    expect(sides).toContain(1);
    expect(sides).toContain(-1);
    // Reading order: the first topic is on the right.
    expect(sides[0]).toBe(1);
    // A child is further from the centre than its parent, on the same side.
    const d = r.nodes.get("d")!;
    const d1 = r.nodes.get("d1")!;
    expect(Math.abs(d1.x + 50 - cx)).toBeGreaterThan(Math.abs(d.x + 50 - cx));
    expect(noOverlaps(r.nodes)).toBe(true);
    expect(r.orthogonal).toBe(false);
  });
  it("is reachable through layoutGraph and takes the first unpointed node as the centre", async () => {
    const r = await layoutGraph({ ...input, algorithm: "mindmap" });
    expect(r.nodes.size).toBe(11);
    expect(mindmapRoot({ nodes: [box("x"), box("y")], edges: [{ id: "e", from: "y", to: "x" }] })).toBe("y");
  });
});

describe("timeline layout", () => {
  it("places events in order along the axis, alternating sides, without overlaps", async () => {
    const nodes = ["a", "b", "c", "d", "e"].map((id) => ({ ...box(id, 160, 50), zone: id < "c" ? "p1" : "p2" }));
    const r = timelineLayout({ nodes, zones: [{ id: "p1", titleHeight: 24, minWidth: 80 }, { id: "p2", titleHeight: 24, minWidth: 80 }] });
    const xs = r.axis.ticks.map((t) => t.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    expect(r.axis.ticks.map((t) => t.above)).toEqual([true, false, true, false, true]);
    expect(noOverlaps(r.nodes)).toBe(true);
    // Phases side by side, same height.
    const [p1, p2] = [r.zones.get("p1")!, r.zones.get("p2")!];
    expect(p1.x + p1.width).toBeLessThanOrEqual(p2.x);
    expect(p1.height).toBe(p2.height);
    const g = await layoutGraph({ nodes, zones: [{ id: "p1", titleHeight: 24, minWidth: 80 }, { id: "p2", titleHeight: 24, minWidth: 80 }], algorithm: "timeline" });
    expect(g.axis).toBeTruthy();
  });
});

describe("graph shape", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `n${i}` }));
  it("recognises hubs, rings and branching trees, and leaves chains and architectures alone", () => {
    expect(classifyGraph({ nodes: ids(7), edges: ids(7).slice(1).map((n) => ({ from: "n0", to: n.id })) })).toBe("hub");
    expect(classifyGraph({ nodes: ids(5), edges: ids(5).map((n, i) => ({ from: n.id, to: `n${(i + 1) % 5}` })) })).toBe("cycle");
    const tree = [["n0", "n1"], ["n0", "n2"], ["n1", "n3"], ["n1", "n4"], ["n2", "n5"], ["n2", "n6"]].map(([from, to]) => ({ from, to }));
    expect(classifyGraph({ nodes: ids(7), edges: tree })).toBe("tree");
    const chain = ids(6).slice(1).map((n, i) => ({ from: `n${i}`, to: n.id }));
    expect(classifyGraph({ nodes: ids(6), edges: chain })).toBe("general");
    // Two web servers into one database: not a tree.
    expect(classifyGraph({ nodes: ids(5), edges: [["n0", "n1"], ["n1", "n2"], ["n1", "n3"], ["n2", "n4"], ["n3", "n4"]].map(([from, to]) => ({ from, to })) })).toBe("general");
    expect(algorithmForShape("hub")).toBe("radial");
    expect(algorithmForShape("general")).toBeNull();
  });
});

describe("sequence from a spec", () => {
  it("reads participants in order and messages by step, with replies", () => {
    const seq = specToSequence({
      nodes: [{ id: "u", label: "User" }, { id: "s" }],
      edges: [
        { id: "m2", from: "s", to: "u", label: "ok", step: 2, reply: true },
        { id: "m1", from: "u", to: "s", label: "GET", step: 1 },
        { id: "bad", from: "u", to: "nowhere" },
      ],
    });
    expect(seq.participants.map((p) => p.label)).toEqual(["User", "s"]);
    expect(seq.messages.map((m) => m.label)).toEqual(["GET", "ok"]);
    expect(seq.messages[1].reply).toBe(true);
    expect(seq.warnings).toHaveLength(1);
    expect(seq.activations.length).toBeGreaterThan(0);
  });
});

describe("radial layout", () => {
  it("rings spokes round the hub whichever way their arrows point, without overlaps", () => {
    const spokes = ["a", "b", "c", "d", "e", "f"];
    const r = radialLayout({
      nodes: [box("hub", 120, 50), ...spokes.map((id) => box(id, 160, 60))],
      edges: spokes.map((id, i) => (i % 2 ? { id, from: id, to: "hub" } : { id, from: "hub", to: id })),
    });
    expect(noOverlaps(r.nodes)).toBe(true);
    const h = r.nodes.get("hub")!;
    const c = { x: h.x + 60, y: h.y + 25 };
    const dist = spokes.map((id) => Math.hypot(r.nodes.get(id)!.x + 80 - c.x, r.nodes.get(id)!.y + 30 - c.y));
    expect(Math.max(...dist) - Math.min(...dist)).toBeLessThan(2);
  });
});
