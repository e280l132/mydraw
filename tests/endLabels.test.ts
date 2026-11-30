import { describe, expect, it } from "vitest";
import { awaySide, endLabelCenter, endLabelFixes, endLabelPoint, endLabelRef, endLabelSpots, endLabelsOf, type EndLabelEl } from "../shared/endLabels";

const H = [
  { x: 100, y: 100 },
  { x: 300, y: 100 },
];
const V = [
  { x: 100, y: 100 },
  { x: 100, y: 300 },
];

describe("endLabelPoint", () => {
  it("sits along the arrow from the end, beside it", () => {
    expect(endLabelPoint(H, "start")).toEqual({ x: 114, y: 90 }); // above a horizontal run
    expect(endLabelPoint(H, "end")).toEqual({ x: 286, y: 90 });
    expect(endLabelPoint(H, "start", 14, 10, -1)).toEqual({ x: 114, y: 110 });
    expect(endLabelPoint(V, "start")).toEqual({ x: 110, y: 114 }); // right of a vertical run
    expect(endLabelPoint([{ x: 0, y: 0 }], "start")).toBeNull();
  });

  it("follows the end run of an elbow arrow", () => {
    const elbow = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 200 },
    ];
    expect(endLabelPoint(elbow, "end")).toEqual({ x: 110, y: 186 });
  });

  it("centres a box with its near edges at the distances", () => {
    const c = endLabelCenter(H, "start", { width: 40, height: 20 }, 1)!;
    expect(c).toEqual({ x: 100 + 14 + 20, y: 100 - 10 - 10 });
    const v = endLabelCenter(V, "end", { width: 40, height: 20 }, -1)!;
    expect(v).toEqual({ x: 100 - 10 - 20, y: 300 - 14 - 10 });
  });
});

describe("awaySide", () => {
  it("puts the label on the side away from the shape", () => {
    // A diagonal arrow leaving a shape whose centre is below the line: label above.
    const diag = [
      { x: 0, y: 0 },
      { x: 100, y: -100 },
    ];
    expect(awaySide(diag, "start", { x: 0, y: 40 })).toBe(1);
    expect(awaySide(diag, "start", { x: 0, y: -40 })).toBe(-1);
    expect(awaySide(H, "start", { x: 50, y: 100 })).toBe(1); // straight out of the centre: default
  });
});

const arrow = (extra: Partial<EndLabelEl> = {}): EndLabelEl => ({
  id: "a",
  type: "arrow",
  x: 100,
  y: 100,
  width: 200,
  height: 0,
  points: [
    [0, 0],
    [200, 0],
  ],
  startBinding: { elementId: "s" },
  endBinding: { elementId: "t" },
  ...extra,
});
const label = (id: string, end: "start" | "end", x = 0, y = 0): EndLabelEl => ({ id, type: "text", x, y, width: 30, height: 16, customData: { mydrawEndLabelOf: { arrow: "a", end } } });
const shapes: EndLabelEl[] = [
  { id: "s", type: "rectangle", x: 0, y: 60, width: 100, height: 80 },
  { id: "t", type: "rectangle", x: 300, y: 60, width: 100, height: 80 },
];

describe("endLabelFixes", () => {
  it("moves labels next to their ends and keeps them there", () => {
    const els = [...shapes, arrow(), label("ls", "start"), label("le", "end")];
    const fixes = endLabelFixes(els);
    expect(fixes.get("ls")).toEqual({ x: 114, y: 74 });
    expect(fixes.get("le")).toEqual({ x: 256, y: 74 });
    const placed = els.map((e) => (fixes.has(e.id) ? { ...e, ...fixes.get(e.id) } : e)) as EndLabelEl[];
    expect(endLabelFixes(placed).size).toBe(0);
    // The arrow moves down 50: the labels follow.
    const moved = placed.map((e) => (e.id === "a" || e.id === "s" || e.id === "t" ? { ...e, y: e.y + 50 } : e));
    expect(endLabelFixes(moved).get("ls")).toEqual({ x: 114, y: 124 });
    // Only the arrow moved below the shapes' centres: the label goes on the side away from the shape.
    const below = placed.map((e) => (e.id === "a" ? { ...e, y: 150 } : e));
    expect(endLabelFixes(below).get("ls")).toEqual({ x: 114, y: 160 });
  });

  it("deletes labels of a deleted arrow, leaves skipped ones and other arrows alone", () => {
    const els = [...shapes, arrow({ isDeleted: true }), label("ls", "start")];
    expect(endLabelFixes(els).get("ls")).toEqual({ isDeleted: true });
    const live = [...shapes, arrow(), label("ls", "start")];
    expect(endLabelFixes(live, new Set(["other"])).size).toBe(0);
    expect(endLabelFixes(live, undefined, new Set(["ls"])).size).toBe(0);
  });

  it("keeps the end label clear of the start label on a short arrow", () => {
    const short = arrow({ points: [[0, 0], [40, 0]], width: 40 });
    const spots = endLabelSpots(short, { start: { width: 30, height: 16 }, end: { width: 30, height: 16 } }, new Map());
    expect(spots.start!.y).toBeLessThan(100);
    expect(spots.end!.y).toBeGreaterThan(100);
  });

  it("reads refs and texts", () => {
    expect(endLabelRef({ customData: { mydrawEndLabelOf: { arrow: "a", end: "end" } } })).toEqual({ arrow: "a", end: "end" });
    expect(endLabelRef({ customData: { mydrawEndLabelOf: { arrow: "a", end: "middle" } } })).toBeNull();
    expect(endLabelsOf("a", [{ ...label("ls", "start"), originalText: "eth0" }])).toEqual({ start: { id: "ls", text: "eth0" } });
  });
});

describe("quality counts end labels", () => {
  it("an end label under another arrow is a label collision; one beside its own arrow is fine", async () => {
    const { qualityInputOf } = await import("../shared/lintQuality");
    const { measureQuality } = await import("../shared/diagramQuality");
    const base = [...shapes, arrow(), label("ls", "start", 114, 74)];
    const ok = measureQuality(qualityInputOf(base as never));
    expect(ok.metrics.labelCollision).toBe(0);
    // A second arrow running through the start label.
    const cross = { id: "b", type: "arrow", x: 129, y: 40, width: 0, height: 100, points: [[0, 0], [0, 100]] };
    const bad = measureQuality(qualityInputOf([...base, cross] as never));
    expect(bad.issues.some((i) => i.kind === "label-collision" && i.edge === "a" && /end label/.test(i.message))).toBe(true);
  });
});
