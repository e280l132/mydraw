import { describe, expect, it } from "vitest";
import { routeAround } from "../shared/avoidRoute";
import { coreSegments, measureQuality, runsOverlap, type QNode, type QZone } from "../shared/diagramQuality";
import { normalizeSpec, transposeGrid } from "../shared/diagram";
import { layoutGrid, type DiagramGrid } from "../shared/gridLayout";
import { routeDiagram, straightenJogs } from "../shared/router";

const node = (x: number, y: number, w = 80, h = 60, zone?: string): QNode => ({ x, y, width: w, height: h, zone });

describe("routeAround: soft segments", () => {
  it("runs beside an arrow instead of on top of it", () => {
    const along = [{ a: { x: 0, y: 100 }, b: { x: 600, y: 100 }, cross: 120, along: 6 }];
    const r = routeAround({ start: { x: 0, y: 100 }, startSide: "right", end: { x: 600, y: 100 }, endSide: "left", obstacles: [], soft: along });
    expect(r.ok).toBe(true);
    const shared = coreSegments(r.points).some((p) => runsOverlap(p, { a: along[0].a, b: along[0].b }));
    expect(shared).toBe(false);
  });
  it("goes around a short arrow rather than crossing it when the detour is small", () => {
    const wall = [{ a: { x: 300, y: 80 }, b: { x: 300, y: 120 }, cross: 400, along: 0 }];
    const r = routeAround({ start: { x: 0, y: 100 }, startSide: "right", end: { x: 600, y: 100 }, endSide: "left", obstacles: [], soft: wall });
    const crosses = r.points.some((p, i) => i > 0 && Math.min(p.x, r.points[i - 1].x) < 300 && Math.max(p.x, r.points[i - 1].x) > 300 && p.y > 80 && p.y < 120);
    expect(crosses).toBe(false);
  });
});

describe("routeDiagram", () => {
  const nodes = new Map<string, QNode>([
    ["a", node(0, 0)],
    ["b", node(400, 0)],
    ["c", node(0, 200)],
    ["d", node(400, 200)],
    ["m", node(200, 100, 80, 60)],
  ]);
  const edges = [
    { id: "ab", from: "a", to: "b", weight: 2 },
    { id: "cd", from: "c", to: "d" },
    { id: "ad", from: "a", to: "d" },
    { id: "cb", from: "c", to: "b" },
  ];
  const routes = routeDiagram({ nodes, zones: new Map(), edges });

  it("routes every arrow clear of the nodes, none on top of another", () => {
    expect(routes.map((r) => r.id).sort()).toEqual(["ab", "ad", "cb", "cd"]);
    const q = measureQuality({ nodes, zones: new Map(), routes });
    expect(q.metrics.throughNode).toBe(0);
    expect(q.metrics.edgeOverlap).toBe(0);
  });
  it("keeps clear of a zone that holds neither end when going around is cheap", () => {
    const zones = new Map<string, QZone>([["z", { x: 180, y: -20, width: 120, height: 100, titleWidth: 40, titleHeight: 24 }]]);
    const n = new Map<string, QNode>([
      ["p", node(0, 0)],
      ["q", node(480, 0)],
      ["in", node(200, 10, 80, 50, "z")],
    ]);
    const [r] = routeDiagram({ nodes: n, zones, edges: [{ id: "pq", from: "p", to: "q" }] });
    const q = measureQuality({ nodes: n, zones, routes: [r] });
    expect(q.metrics.zoneCrossings).toBe(0);
  });
  it("routes against fixed arrows without lying on them", () => {
    const fixed = [{ id: "f", from: "x", to: "y", points: [{ x: 90, y: 30 }, { x: 390, y: 30 }] }];
    const n = new Map<string, QNode>([
      ["a", node(0, 0)],
      ["b", node(400, 0)],
    ]);
    const [r] = routeDiagram({ nodes: n, zones: new Map(), edges: [{ id: "ab", from: "a", to: "b" }], fixed });
    const q = measureQuality({ nodes: n, zones: new Map(), routes: [r, fixed[0]] });
    expect(q.metrics.edgeOverlap).toBe(0);
  });
});

describe("straightenJogs", () => {
  it("slides a port along its side to drop a small step", () => {
    const a = { x: 0, y: 0, width: 80, height: 100 };
    const b = { x: 400, y: 20, width: 80, height: 100 };
    const pts = [
      { x: 84, y: 50 },
      { x: 200, y: 50 },
      { x: 200, y: 70 },
      { x: 396, y: 70 },
    ];
    expect(straightenJogs(pts, a, b, [])).toEqual([
      { x: 84, y: 70 },
      { x: 396, y: 70 },
    ]);
  });
  it("keeps the step when straightening would run through a node", () => {
    const a = { x: 0, y: 0, width: 80, height: 100 };
    const b = { x: 400, y: 20, width: 80, height: 100 };
    const pts = [
      { x: 84, y: 50 },
      { x: 200, y: 50 },
      { x: 200, y: 70 },
      { x: 396, y: 70 },
    ];
    expect(straightenJogs(pts, a, b, [{ x: 100, y: 60, width: 60, height: 60 }, { x: 250, y: 40, width: 60, height: 20 }])).toHaveLength(4);
  });
});

describe("grid: stacked cells and swapped grids", () => {
  it("stacks a cell when one source feeds both of its nodes", () => {
    const g: DiagramGrid = { id: "g", rows: [{ id: "r", label: "Row" }], columns: [{ id: "web", label: "Web" }, { id: "data", label: "Data" }] };
    const lay = layoutGrid(
      g,
      [
        { id: "w", width: 100, height: 90, row: "r", col: "web" },
        { id: "db", width: 100, height: 90, row: "r", col: "data" },
        { id: "cache", width: 100, height: 90, row: "r", col: "data" },
      ],
      { titleHeight: () => 30, titleWidth: () => 80, edges: [{ from: "w", to: "db", weight: 2 }, { from: "w", to: "cache" }] },
    );
    expect(lay.nodes.get("db")!.x).toBeCloseTo(lay.nodes.get("cache")!.x, 0);
  });
  it("swaps rows and columns, keeping each band's kind and the cell titles", () => {
    const spec = normalizeSpec({
      nodes: [
        { id: "w", label: "Web", cell: "app/a" },
        { id: "lb", label: "LB", cell: "public/*" },
      ],
      grid: { rows: [{ id: "public", label: "Public subnet" }, { id: "app", label: "App subnet" }], columns: [{ id: "a", label: "AZ a" }, { id: "b", label: "AZ b" }], cells: { "app/a": "App 10.0.1.0/24" } },
    });
    const t = transposeGrid(spec)!;
    expect(t.grid!.rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(t.grid!.rows[0].kind).toBe("az");
    expect(t.grid!.columns.map((c) => c.id)).toEqual(["public", "app"]);
    expect(t.nodes.find((n) => n.id === "w")!.cell).toBe("a/app");
    expect(t.nodes.find((n) => n.id === "lb")!.cell).toBe("*/public");
    expect(t.grid!.cells).toEqual({ "a/app": "App 10.0.1.0/24" });
  });
  it("does not swap a fixed grid", () => {
    const base = {
      nodes: [{ id: "w", label: "Web", cell: "app/a" }, { id: "u", label: "Users" }],
      grid: { rows: [{ id: "app", label: "App" }], columns: [{ id: "a", label: "AZ a" }] },
    };
    expect(transposeGrid(normalizeSpec({ ...base, grid: { ...base.grid, fixed: true } }))).toBeNull();
    expect(transposeGrid(normalizeSpec(base))).not.toBeNull();
  });
  it("keeps a grid that follows the flow (AZ columns top-down)", () => {
    const base = {
      nodes: [{ id: "w", label: "Web", cell: "app/a" }, { id: "u", label: "Users" }],
      grid: { rows: [{ id: "app", label: "App" }], columns: [{ id: "a", label: "AZ a" }] },
    };
    expect(transposeGrid(normalizeSpec({ ...base, direction: "down" }))).toBeNull();
  });
});

describe("grid zones as arrow ends", () => {
  it("accepts an arrow to a column band or a cell, and names the zones when one is wrong", () => {
    const base = {
      nodes: [{ id: "w", label: "Web", cell: "a/app" }, { id: "db", label: "DB" }],
      grid: { rows: [{ id: "a", label: "AZ a", kind: "az" }], columns: [{ id: "app", label: "App" }] },
    };
    expect(() => normalizeSpec({ ...base, edges: [{ from: "grid.app", to: "db" }, { from: "grid.a.app", to: "db" }] })).not.toThrow();
    expect(() => normalizeSpec({ ...base, edges: [{ from: "grid.a", to: "db" }] })).toThrow(/rows have no zone/);
  });
});

describe("grid: a column of spanning nodes only", () => {
  it("draws no empty cells, unless labelled or an arrow ends there", () => {
    const base = {
      nodes: [{ id: "alb", label: "ALB", cell: "*/public" }, { id: "w", label: "Web", cell: "a/app" }],
      grid: { rows: [{ id: "a", label: "AZ a" }, { id: "b", label: "AZ b" }], columns: [{ id: "public", label: "Public" }, { id: "app", label: "App" }] },
    };
    const ids = (s: ReturnType<typeof normalizeSpec>) => (s.zones ?? []).map((z) => z.id);
    const plain = ids(normalizeSpec(base));
    expect(plain).not.toContain("grid.a.public");
    expect(plain).toContain("grid.public");
    expect(plain).toContain("grid.b.app");
    expect(ids(normalizeSpec({ ...base, grid: { ...base.grid, cells: { "a/public": "10.0.0.0/24" } } }))).toContain("grid.a.public");
    expect(ids(normalizeSpec({ ...base, edges: [{ from: "w", to: "grid.b.public" }] }))).toContain("grid.b.public");
  });
});
