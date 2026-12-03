import { describe, expect, it } from "vitest";
import {
  insertLane,
  laneAt,
  laneDeltas,
  MIN_LANE,
  moveLane,
  newPool,
  orientationOfLanes,
  poolBoxes,
  readLayout,
  reconcilePool,
  removeLane,
  resizeLane,
  type Box,
  type LaneState,
  type PoolLayout,
} from "../shared/swimlanes";

const pool3 = (): PoolLayout => newPool({ orientation: "horizontal", x: 0, y: 0, header: 40, ids: ["a", "b", "c"], laneSize: 100, cross: 600 });

describe("poolBoxes", () => {
  it("stacks horizontal lanes under the title strip", () => {
    const { pool, lanes } = poolBoxes(pool3());
    expect(pool).toEqual({ x: 0, y: 0, width: 600, height: 340 });
    expect(lanes.get("a")).toEqual({ x: 0, y: 40, width: 600, height: 100 });
    expect(lanes.get("c")).toEqual({ x: 0, y: 240, width: 600, height: 100 });
  });
  it("puts vertical lanes side by side", () => {
    const l = newPool({ orientation: "vertical", x: 10, y: 20, header: 30, ids: ["a", "b"], laneSize: 200, cross: 400 });
    const { pool, lanes } = poolBoxes(l);
    expect(pool).toEqual({ x: 10, y: 20, width: 400, height: 430 });
    expect(lanes.get("b")).toEqual({ x: 210, y: 50, width: 200, height: 400 });
  });
});

describe("edits", () => {
  it("resizing a lane shifts the later ones", () => {
    const { lanes } = poolBoxes(resizeLane(pool3(), "a", 160));
    expect(lanes.get("a")!.height).toBe(160);
    expect(lanes.get("b")!.y).toBe(200);
    expect(lanes.get("c")!.y).toBe(300);
  });
  it("never goes below the minimum", () => {
    expect(resizeLane(pool3(), "b", 10).lanes[1].size).toBe(MIN_LANE);
  });
  it("inserts, removes and moves lanes", () => {
    const l = insertLane(pool3(), 1, "n");
    expect(l.lanes.map((x) => x.id)).toEqual(["a", "n", "b", "c"]);
    expect(l.lanes[1].size).toBe(100);
    expect(removeLane(l, "a").lanes.map((x) => x.id)).toEqual(["n", "b", "c"]);
    expect(moveLane(l, "a", 3).lanes.map((x) => x.id)).toEqual(["n", "b", "c", "a"]);
    expect(() => removeLane(newPool({ orientation: "horizontal", x: 0, y: 0, header: 0, ids: ["x"] }), "x")).toThrow(/at least one lane/);
  });
  it("finds the lane under a point", () => {
    expect(laneAt(pool3(), 50, 150)).toBe("b");
    expect(laneAt(pool3(), 50, 10)).toBeNull();
  });
});

describe("reconcilePool", () => {
  const state = (l: PoolLayout) => {
    const { pool, lanes } = poolBoxes(l);
    return { pool, lanes: [...lanes].map(([id, box]): LaneState => ({ id, box, prev: box })) };
  };

  it("leaves a tiled pool alone", () => {
    const s = state(pool3());
    const r = reconcilePool({ orientation: "horizontal", header: 40, pool: s.pool, poolPrev: s.pool, lanes: s.lanes });
    expect(r.changed).toBe(false);
  });

  it("shifts later lanes (and their contents) when a lane is made taller", () => {
    const s = state(pool3());
    s.lanes[0] = { ...s.lanes[0], box: { ...s.lanes[0].box, height: 150 } };
    const r = reconcilePool({ orientation: "horizontal", header: 40, pool: s.pool, poolPrev: s.pool, lanes: s.lanes });
    expect(r.changed).toBe(true);
    expect(r.boxes.get("b")!.y).toBe(190);
    expect(r.pool.height).toBe(390);
    const d = laneDeltas(r.base, r.boxes);
    expect(d.get("a")).toEqual({ dx: 0, dy: 0 });
    expect(d.get("b")).toEqual({ dx: 0, dy: 50 });
  });

  it("gives every lane the new width when one is widened", () => {
    const s = state(pool3());
    s.lanes[1] = { ...s.lanes[1], box: { ...s.lanes[1].box, width: 800 } };
    const r = reconcilePool({ orientation: "horizontal", header: 40, pool: s.pool, poolPrev: s.pool, lanes: s.lanes });
    expect([...r.boxes.values()].map((b) => b.width)).toEqual([800, 800, 800]);
    expect(r.pool.width).toBe(800);
  });

  it("swaps a lane dragged past another, contents with it", () => {
    const s = state(pool3());
    s.lanes[0] = { ...s.lanes[0], box: { ...s.lanes[0].box, y: 200 } }; // dragged below b's centre
    const r = reconcilePool({ orientation: "horizontal", header: 40, pool: s.pool, poolPrev: s.pool, lanes: s.lanes });
    expect(r.layout.lanes.map((x) => x.id)).toEqual(["b", "a", "c"]);
    expect(r.boxes.get("a")!.y).toBe(140);
    // a's contents came along with the drag (base = where it is now) and move to its new slot.
    expect(laneDeltas(r.base, r.boxes).get("a")).toEqual({ dx: 0, dy: -60 });
  });

  it("grows a lane to hold its contents", () => {
    const s = state(pool3());
    s.lanes[1] = { ...s.lanes[1], content: { x: 20, y: 160, width: 100, height: 70 } as Box };
    const r = reconcilePool({ orientation: "horizontal", header: 40, pool: s.pool, poolPrev: s.pool, lanes: s.lanes });
    // b starts at 140; contents end at 230 -> 90 + pad 24 = 114.
    expect(r.layout.lanes[1].size).toBe(114);
    expect(r.boxes.get("c")!.y).toBe(254);
  });

  it("gives the last lane the difference when the pool is resized", () => {
    const s = state(pool3());
    const pool = { ...s.pool, height: 400 };
    const r = reconcilePool({ orientation: "horizontal", header: 40, pool, poolPrev: s.pool, lanes: s.lanes });
    expect(r.layout.lanes.map((x) => x.size)).toEqual([100, 100, 160]);
  });

  it("closes the gap of a deleted lane", () => {
    const s = state(pool3());
    const r = reconcilePool({ orientation: "horizontal", header: 40, pool: s.pool, poolPrev: s.pool, lanes: [s.lanes[0], s.lanes[2]] });
    expect(r.boxes.get("c")!.y).toBe(140);
    expect(r.pool.height).toBe(240);
  });

  it("keeps a folded lane's size and moves the later lanes up", () => {
    const s = state(pool3());
    s.lanes[0] = { ...s.lanes[0], box: { ...s.lanes[0].box, height: 36 }, folded: true };
    const r = reconcilePool({ orientation: "horizontal", header: 40, pool: s.pool, poolPrev: s.pool, lanes: s.lanes });
    expect(r.layout.lanes[0].size).toBe(36);
    expect(r.boxes.get("b")!.y).toBe(76);
  });

  it("reads the layout of a tiled pool", () => {
    const s = state(pool3());
    const l = readLayout("horizontal", 40, s.pool, s.lanes);
    expect(l.lanes.map((x) => [x.id, x.size])).toEqual([["a", 100], ["b", 100], ["c", 100]]);
    expect(l.cross).toBe(600);
  });
});

describe("orientationOfLanes", () => {
  it("reads draw.io's stack direction, else the lane positions", () => {
    expect(orientationOfLanes([], "0")).toBe("horizontal");
    expect(orientationOfLanes([{ x: 0, y: 0, width: 100, height: 50 }, { x: 0, y: 50, width: 100, height: 50 }])).toBe("horizontal");
    expect(orientationOfLanes([{ x: 0, y: 0, width: 100, height: 300 }, { x: 100, y: 0, width: 100, height: 300 }])).toBe("vertical");
    expect(orientationOfLanes([{ x: 0, y: 0, width: 1, height: 1 }])).toBeNull();
  });
});

describe("build_diagram lanes", () => {
  it("become a pool zone with lane zones, node lane = zone, idempotent", async () => {
    const { normalizeSpec } = await import("../shared/diagram");
    const spec = normalizeSpec({ lanes: { title: "Order", orientation: "vertical", lanes: ["Customer", { id: "ops", label: "Operations" }] }, nodes: [{ id: "a", lane: "customer" }, { id: "b", lane: "ops" }] });
    expect(spec.zones).toEqual([
      expect.objectContaining({ id: "pool", label: "Order", kind: "pool", pool: "vertical" }),
      expect.objectContaining({ id: "customer", label: "Customer", kind: "lane", parent: "pool" }),
      expect.objectContaining({ id: "ops", label: "Operations", kind: "lane", parent: "pool" }),
    ]);
    expect(spec.nodes.map((n) => n.zone)).toEqual(["customer", "ops"]);
    expect(normalizeSpec(spec).zones).toHaveLength(3);
    expect(() => normalizeSpec({ lanes: { lanes: [] }, nodes: [] })).toThrow(/lanes.lanes/);
  });
});
