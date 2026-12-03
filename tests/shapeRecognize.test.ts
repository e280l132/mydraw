import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bbox, pathLength, planSketch, recognizePath, recognizeStrokes, resample, simplify, type Pt, type Stroke } from "../shared/shapeRecognize";

const dir = path.join(__dirname, "fixtures/strokes");
const fixtures = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as { name: string; expect: string[]; strokes: Stroke[] });

describe("geometry", () => {
  it("resamples evenly along the path", () => {
    const r = resample(
      [
        [0, 0],
        [100, 0],
      ],
      11,
    );
    expect(r).toHaveLength(11);
    expect(r[5][0]).toBeCloseTo(50);
    expect(pathLength(r)).toBeCloseTo(100);
  });
  it("simplifies to corners", () => {
    const l: Pt[] = [
      [0, 0],
      [50, 1],
      [100, 0],
      [100, 50],
      [101, 100],
    ];
    expect(simplify(l, 5)).toEqual([
      [0, 0],
      [100, 0],
      [101, 100],
    ]);
  });
  it("boxes points", () => {
    expect(
      bbox([
        [1, 5],
        [3, 2],
      ]),
    ).toEqual({ x: 1, y: 2, width: 2, height: 3 });
  });
});

describe("recorded strokes", () => {
  for (const f of fixtures) {
    it(`${f.name} -> ${f.expect.join(", ") || "freehand"}`, () => {
      const r = recognizeStrokes(f.strokes);
      expect(r.shapes.map((s) => s.kind).sort()).toEqual([...f.expect].sort());
      // Every stroke is used once: in a shape or left as it is.
      const used = [...r.shapes.flatMap((s) => s.strokeIds), ...r.left];
      expect(used.sort()).toEqual(f.strokes.map((s) => s.id).sort());
    });
  }
  it("keeps place and size", () => {
    const f = fixtures.find((x) => x.name === "rectangle")!;
    const [s] = recognizeStrokes(f.strokes).shapes;
    expect(s.x).toBeGreaterThan(90);
    expect(s.x).toBeLessThan(110);
    expect(s.width).toBeGreaterThan(185);
    expect(s.width).toBeLessThan(215);
    expect(s.height).toBeGreaterThan(90);
    expect(s.height).toBeLessThan(112);
    expect(s.confidence).toBeGreaterThan(0.6);
  });
  it("arrows point the way they were drawn", () => {
    const one = recognizeStrokes(fixtures.find((x) => x.name === "arrow-one-stroke")!.strokes).shapes[0];
    expect(one.head).toBe("end");
    expect(one.points![1][0]).toBeGreaterThan(one.points![0][0]);
    const three = recognizeStrokes(fixtures.find((x) => x.name === "arrow-three-strokes")!.strokes).shapes[0];
    expect(three.head).toBe("end");
    expect(three.strokeIds).toHaveLength(3);
    expect(three.points![1][0]).toBeGreaterThan(390);
  });
  it("marks handwriting as text", () => {
    const f = fixtures.find((x) => x.name === "handwriting")!;
    expect(recognizeStrokes(f.strokes).text).toHaveLength(f.strokes.length);
  });
  it("a high bar leaves weak fits as freehand", () => {
    const f = fixtures.find((x) => x.name === "scribble")!;
    expect(recognizeStrokes(f.strokes, { minConfidence: 0.99 }).shapes).toHaveLength(0);
  });
});

describe("planSketch", () => {
  it("binds an arrow to the shapes it touches", () => {
    const f = fixtures.find((x) => x.name === "box-arrow-circle")!;
    const p = planSketch(f.strokes);
    const arrow = p.shapes.findIndex((s) => s.kind === "arrow");
    const rect = p.shapes.findIndex((s) => s.kind === "rectangle");
    const ell = p.shapes.findIndex((s) => s.kind === "ellipse");
    expect(p.bindings).toEqual([{ shape: arrow, start: { index: rect }, end: { index: ell } }]);
  });
  it("binds to shapes already in the drawing", () => {
    const f = fixtures.find((x) => x.name === "line")!;
    const p = planSketch(f.strokes, [
      { id: "a", x: 20, y: 270, width: 70, height: 60 },
      { id: "b", x: 410, y: 290, width: 70, height: 60 },
    ]);
    expect(p.bindings).toEqual([{ shape: 0, start: { id: "a" }, end: { id: "b" } }]);
  });
  it("a stroke with both ends on one shape is not bound", () => {
    const f = fixtures.find((x) => x.name === "line")!;
    const p = planSketch(f.strokes, [{ id: "big", x: 50, y: 250, width: 400, height: 120 }]);
    expect(p.bindings).toEqual([]);
  });
  it("recognises nothing in a dot", () => {
    expect(
      recognizePath([
        [0, 0],
        [2, 1],
      ]),
    ).toBeNull();
  });
});
