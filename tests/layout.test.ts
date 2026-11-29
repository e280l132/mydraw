import { describe, expect, it } from "vitest";
import type { Box } from "../shared/geometry";
import { layoutGraph, type LayoutInput } from "../shared/layout";

const node = (id: string, zone?: string) => ({ id, width: 120, height: 60, ...(zone ? { zone } : {}) });
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const noOverlaps = (boxes: Box[]) => boxes.every((a, i) => boxes.slice(i + 1).every((b) => !overlap(a, b)));
const centre = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

describe("circle layout", () => {
  const ring: LayoutInput = {
    algorithm: "circle",
    nodes: ["a", "b", "c", "d", "e", "f"].map((id) => node(id)),
    edges: [
      { id: "1", from: "a", to: "b" },
      { id: "2", from: "b", to: "c" },
      { id: "3", from: "c", to: "d" },
      { id: "4", from: "d", to: "e" },
      { id: "5", from: "e", to: "f" },
      { id: "6", from: "f", to: "a" },
    ],
  };

  it("puts every node on one circle without overlaps, first node at the top", async () => {
    const r = await layoutGraph(ring);
    const boxes = [...r.nodes.values()];
    expect(boxes).toHaveLength(6);
    expect(noOverlaps(boxes)).toBe(true);
    const cs = boxes.map(centre);
    const cx = cs.reduce((s, c) => s + c.x, 0) / cs.length;
    const cy = cs.reduce((s, c) => s + c.y, 0) / cs.length;
    const radii = cs.map((c) => Math.hypot(c.x - cx, c.y - cy));
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(1);
    expect(centre(r.nodes.get("a")!).y).toBeCloseTo(Math.min(...cs.map((c) => c.y)), 5);
    expect(r.orthogonal).toBe(false);
    expect(r.edges.get("1")).toHaveLength(2);
  });

  it("keeps neighbours along the arrows next to each other", async () => {
    // Input order scrambled; the arrows say a-b-c-d.
    const r = await layoutGraph({
      algorithm: "circle",
      nodes: ["a", "c", "d", "b"].map((id) => node(id)),
      edges: [
        { id: "1", from: "a", to: "b" },
        { id: "2", from: "b", to: "c" },
        { id: "3", from: "c", to: "d" },
      ],
    });
    const angle = (id: string) => {
      const c = centre(r.nodes.get(id)!);
      return Math.atan2(c.y - (r.bounds.y + r.bounds.height / 2), c.x - (r.bounds.x + r.bounds.width / 2));
    };
    const order = ["a", "b", "c", "d"].sort((x, y) => ((angle(x) + 2 * Math.PI + Math.PI / 2) % (2 * Math.PI)) - ((angle(y) + 2 * Math.PI + Math.PI / 2) % (2 * Math.PI)));
    expect(order).toEqual(["a", "b", "c", "d"]);
  });

  it("lays zone contents on their own circle and the zone on its parent's", async () => {
    const r = await layoutGraph({
      algorithm: "circle",
      nodes: [node("x"), node("y"), node("z1", "zone"), node("z2", "zone"), node("z3", "zone")],
      zones: [{ id: "zone", titleHeight: 30, minWidth: 100 }],
      edges: [{ id: "1", from: "x", to: "z1" }],
    });
    const z = r.zones.get("zone")!;
    for (const id of ["z1", "z2", "z3"]) {
      const b = r.nodes.get(id)!;
      expect(b.x >= z.x && b.y >= z.y + 30 && b.x + b.width <= z.x + z.width && b.y + b.height <= z.y + z.height).toBe(true);
    }
    expect(noOverlaps([r.nodes.get("x")!, r.nodes.get("y")!, z])).toBe(true);
    expect(noOverlaps(["z1", "z2", "z3"].map((id) => r.nodes.get(id)!))).toBe(true);
  });

  it("handles one and two nodes", async () => {
    expect((await layoutGraph({ algorithm: "circle", nodes: [node("a")] })).nodes.get("a")).toEqual({ x: 0, y: 0, width: 120, height: 60 });
    const two = await layoutGraph({ algorithm: "circle", nodes: [node("a"), node("b")] });
    expect(noOverlaps([...two.nodes.values()])).toBe(true);
  });
});

describe("org chart layout", () => {
  it("puts the root on top and each level below the one before, without overlaps", async () => {
    const r = await layoutGraph({
      algorithm: "orgchart",
      nodes: ["ceo", "cto", "cfo", "dev1", "dev2", "ops", "acct"].map((id) => node(id)),
      edges: [
        { id: "1", from: "ceo", to: "cto" },
        { id: "2", from: "ceo", to: "cfo" },
        { id: "3", from: "cto", to: "dev1" },
        { id: "4", from: "cto", to: "dev2" },
        { id: "5", from: "cto", to: "ops" },
        { id: "6", from: "cfo", to: "acct" },
      ],
    });
    const y = (id: string) => r.nodes.get(id)!.y;
    expect(noOverlaps([...r.nodes.values()])).toBe(true);
    expect(y("ceo")).toBeLessThan(y("cto"));
    expect(y("cto")).toBe(y("cfo"));
    expect(y("cto")).toBeLessThan(y("dev1"));
    expect(y("dev1")).toBe(y("acct"));
  });
});

describe("flow layouts of unconnected boxes (chainIsolated)", () => {
  const four = ["a", "b", "c", "d"].map((id) => ({ id, width: 160, height: 120 }));

  it("without it, ELK puts them in one layer, across the flow", async () => {
    const r = await layoutGraph({ nodes: four, direction: "right" });
    expect(new Set([...r.nodes.values()].map((b) => b.x)).size).toBe(1);
  });

  it("flow right makes a row, in input order", async () => {
    const r = await layoutGraph({ nodes: four, direction: "right", chainIsolated: true });
    const xs = ["a", "b", "c", "d"].map((id) => r.nodes.get(id)!.x);
    expect(new Set(["a", "b", "c", "d"].map((id) => r.nodes.get(id)!.y)).size).toBe(1);
    expect(xs).toEqual([...xs].sort((p, q) => p - q));
    expect(r.edges.size).toBe(0);
  });

  it("flow down makes a column, in input order", async () => {
    const r = await layoutGraph({ nodes: four, direction: "down", chainIsolated: true });
    const ys = ["a", "b", "c", "d"].map((id) => r.nodes.get(id)!.y);
    expect(new Set(["a", "b", "c", "d"].map((id) => r.nodes.get(id)!.x)).size).toBe(1);
    expect(ys).toEqual([...ys].sort((p, q) => p - q));
  });

  it("leaves connected nodes to their arrows and chains only the loose ones", async () => {
    const r = await layoutGraph({
      nodes: [...four, { id: "e", width: 160, height: 120 }],
      edges: [{ id: "1", from: "a", to: "b" }],
      direction: "right",
      chainIsolated: true,
    });
    expect(r.nodes.get("a")!.x).toBeLessThan(r.nodes.get("b")!.x);
    expect(r.nodes.get("c")!.x).toBeLessThan(r.nodes.get("d")!.x);
    expect(r.nodes.get("d")!.x).toBeLessThan(r.nodes.get("e")!.x);
    expect([...r.edges.keys()]).toEqual(["1"]);
  });
});
