import { describe, expect, it } from "vitest";
import {
  absolutePoints,
  arcPath,
  arcSide,
  crossingsOf,
  cutPolygon,
  describeJump,
  jumpable,
  jumpOf,
  jumpPath,
  jumpSpans,
  jumpSpansIn,
  normalizeJump,
  resolveJumpInput,
  withJump,
  JUMP_KEY,
  JUMP_SIZE_DEFAULT,
  type JumpLine,
} from "../shared/lineJumps";
import { segmentCrossing } from "../shared/diagramQuality";
import { autoJumpChanges, describeJumpOf, jumpDataFor, jumpsFromString, jumpsToString, jumpStateOf, NO_JUMP } from "../shared/lineJumps";

const P = (x: number, y: number) => ({ x, y });
const line = (id: string, ...pts: [number, number][]): JumpLine => ({ id, points: pts.map(([x, y]) => P(x, y)), width: 2 });

describe("segmentCrossing", () => {
  it("finds a proper crossing of any direction", () => {
    expect(segmentCrossing({ a: P(0, 0), b: P(100, 100) }, { a: P(0, 100), b: P(100, 0) })).toEqual(P(50, 50));
    expect(segmentCrossing({ a: P(0, 50), b: P(100, 50) }, { a: P(50, 0), b: P(50, 100) })).toEqual(P(50, 50));
  });
  it("ignores parallel, touching and apart segments", () => {
    expect(segmentCrossing({ a: P(0, 0), b: P(100, 0) }, { a: P(0, 10), b: P(100, 10) })).toBeNull();
    expect(segmentCrossing({ a: P(0, 0), b: P(100, 0) }, { a: P(100, 0), b: P(100, 50) })).toBeNull();
    expect(segmentCrossing({ a: P(0, 0), b: P(40, 0) }, { a: P(50, -10), b: P(50, 10) })).toBeNull();
  });
});

describe("stored jump", () => {
  it("normalizes and resolves input", () => {
    expect(normalizeJump({ style: "arc", size: 30 })).toEqual({ style: "arc", size: 16 });
    expect(normalizeJump({ style: "gap" })).toEqual({ style: "gap", size: JUMP_SIZE_DEFAULT });
    expect(normalizeJump({ style: "hop" })).toBeNull();
    expect(normalizeJump(undefined)).toBeNull();
    expect(resolveJumpInput("arc")).toEqual({ style: "arc", size: 8 });
    expect(resolveJumpInput("none")).toBeNull();
    expect(resolveJumpInput(null)).toBeNull();
    expect(resolveJumpInput({ size: 12 }, { style: "gap", size: 8 })).toEqual({ style: "gap", size: 12 });
    expect(resolveJumpInput({ style: "gap", size: 2 })).toEqual({ style: "gap", size: 6 });
    expect(() => resolveJumpInput("zigzag")).toThrow();
    expect(() => resolveJumpInput({ style: "x" })).toThrow();
  });
  it("stores in customData and leaves old elements alone", () => {
    const data = withJump({ other: 1 }, { style: "arc", size: 10 });
    expect(data).toEqual({ other: 1, [JUMP_KEY]: { style: "arc", size: 10 } });
    expect(jumpOf({ customData: data })).toEqual({ style: "arc", size: 10 });
    expect(withJump(data, null)).toEqual({ other: 1 });
    expect(jumpOf({})).toBeNull();
    expect(describeJump({ style: "gap", size: 8 })).toBe("gap");
    expect(describeJump({ style: "arc", size: 12 })).toEqual({ style: "arc", size: 12 });
  });
  it("jumpable = straight or elbow arrows and lines", () => {
    expect(jumpable({ type: "arrow", roundness: null })).toBe(true);
    expect(jumpable({ type: "arrow", roundness: { type: 2 }, elbowed: true })).toBe(true);
    expect(jumpable({ type: "arrow", roundness: { type: 2 } })).toBe(false);
    expect(jumpable({ type: "line", roundness: null })).toBe(true);
    expect(jumpable({ type: "rectangle" })).toBe(false);
    expect(jumpable({ type: "arrow", isDeleted: true })).toBe(false);
  });
});

describe("crossingsOf", () => {
  const upper = line("u", [0, 100], [300, 100]);
  it("finds crossings with lines below", () => {
    const c = crossingsOf(upper, [line("a", [100, 0], [100, 200]), line("b", [200, 0], [200, 200])]);
    expect(c.map((x) => [x.x, x.y, x.seg])).toEqual([
      [100, 100, 0],
      [200, 100, 0],
    ]);
    expect(c[0].at).toBe(100);
    expect(c[0].under).toBe(2);
  });
  it("skips crossings near ends and bends of either line", () => {
    expect(crossingsOf(upper, [line("a", [5, 0], [5, 200])])).toEqual([]);
    expect(crossingsOf(upper, [line("a", [100, 95], [100, 200])])).toEqual([]);
    const bent = line("v", [0, 100], [150, 100], [150, 300]);
    expect(crossingsOf(bent, [line("a", [145, 0], [145, 200])])).toEqual([]);
    expect(crossingsOf(bent, [line("a", [100, 0], [100, 200])])).toHaveLength(1);
    // A bigger end margin (arrowhead) skips more.
    expect(crossingsOf(upper, [line("a", [285, 0], [285, 200])], { endMargin: [10, 30] })).toEqual([]);
  });
  it("skips crossings near a node both lines are bound to", () => {
    const a: JumpLine = { ...line("a", [0, 0], [200, 60]), ends: ["n1", "n2"] };
    const b: JumpLine = { ...line("b", [0, 30], [200, 0]), ends: ["n1", "n3"] };
    // They cross ~ (77, 23): within 40 px of the shared start? distance from (0,0) is ~80: kept.
    expect(crossingsOf(a, [b])).toHaveLength(1);
    expect(crossingsOf(a, [b], { nearNode: 100 })).toEqual([]);
  });
});

describe("jumpSpans / jumpPath", () => {
  const pts = [P(0, 100), P(300, 100)];
  it("makes one span per crossing, merging close ones", () => {
    const one = jumpSpans(pts, [{ x: 100, y: 100, seg: 0, at: 100, under: 2 }], 8);
    expect(one).toHaveLength(1);
    expect(one[0].from).toBe(95);
    expect(one[0].to).toBe(105);
    expect(one[0].r).toBe(5);
    const merged = jumpSpans(
      pts,
      [
        { x: 100, y: 100, seg: 0, at: 100, under: 2 },
        { x: 108, y: 100, seg: 0, at: 108, under: 2 },
      ],
      8,
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].to).toBe(113);
  });
  it("arcs bulge up on horizontal runs, left on vertical ones", () => {
    expect(arcSide(P(1, 0))).toEqual({ sweep: 1, n: P(0, -1) });
    expect(arcSide(P(-1, 0)).n).toEqual(P(-0, -1));
    expect(arcSide(P(0, 1)).n.x).toBeLessThan(0);
    expect(arcSide(P(0, -1)).n.x).toBeLessThan(0);
  });
  it("writes the path with arcs or gaps", () => {
    const c = [{ x: 100, y: 100, seg: 0, at: 100, under: 2 }];
    expect(jumpPath(pts, c, "arc", 8)).toBe("M 0 100 L 95 100 A 5 5 0 0 1 105 100 L 300 100");
    expect(jumpPath(pts, c, "gap", 8)).toBe("M 0 100 L 95 100 M 105 100 L 300 100");
    expect(jumpPath(pts, [], "arc")).toBe("M 0 100 L 300 100");
    const span = jumpSpans(pts, c, 8)[0];
    expect(arcPath(span)).toBe("M 95 100 A 5 5 0 0 1 105 100");
    const poly = cutPolygon(span, 6, 0);
    expect(poly.map((p) => [Math.round(p.x), Math.round(p.y)])).toEqual([
      [95, 103],
      [105, 103],
      [105, 97],
      [95, 97],
    ]);
  });
});

describe("elements", () => {
  const arrow = (id: string, x: number, y: number, pts: [number, number][], extra: Record<string, unknown> = {}): { id: string; type: string; x: number; y: number; points: [number, number][]; customData?: unknown; roundness?: unknown; strokeWidth?: number; angle?: number } => ({
    id,
    type: "arrow",
    x,
    y,
    points: pts,
    strokeWidth: 2,
    roundness: null,
    ...extra,
  });
  it("absolute points include rotation", () => {
    const r = absolutePoints(arrow("a", 0, 0, [[0, 0], [100, 0]], { angle: Math.PI / 2 }));
    expect(r[0].x).toBeCloseTo(50);
    expect(r[0].y).toBeCloseTo(-50);
    expect(r[1].y).toBeCloseTo(50);
  });
  it("only the upper arrow jumps", () => {
    const low = arrow("low", 100, 0, [[0, 0], [0, 200]], { customData: withJump({}, { style: "arc", size: 8 }) });
    const up = arrow("up", 0, 100, [[0, 0], [300, 0]], { customData: withJump({}, { style: "arc", size: 8 }) });
    const scene = [low, up];
    expect(jumpSpansIn(up, scene)).toHaveLength(1);
    expect(jumpSpansIn(low, scene)).toHaveLength(0);
    // No jump stored = nothing.
    expect(jumpSpansIn({ ...up, customData: {} }, scene)).toHaveLength(0);
    // Curved lines below are not jumped over.
    expect(jumpSpansIn(up, [{ ...low, roundness: { type: 2 } }, up])).toHaveLength(0);
  });
});

describe("line jumps everywhere (drawing setting)", () => {
  const el = (id: string, type: string, customData?: unknown) => ({ id, type, customData });
  it("reads and writes the setting", () => {
    expect(jumpsToString({ style: "gap", size: 10 })).toBe("gap:10");
    expect(jumpsFromString("arc:8")).toEqual({ style: "arc", size: 8 });
    expect(jumpsFromString("arc")).toEqual({ style: "arc", size: 8 });
    expect(jumpsFromString("hop:8")).toBeNull();
    expect(jumpsFromString(undefined)).toBeNull();
  });
  it("tells unset, never, automatic and own jumps apart", () => {
    expect(jumpStateOf({})).toBe("unset");
    expect(jumpStateOf({ customData: { [JUMP_KEY]: NO_JUMP } })).toBe("none");
    expect(jumpStateOf({ customData: { [JUMP_KEY]: { style: "arc", size: 8, auto: true } } })).toBe("auto");
    expect(jumpStateOf({ customData: { [JUMP_KEY]: { style: "gap", size: 8 } } })).toBe("own");
    expect(jumpOf({ customData: { [JUMP_KEY]: NO_JUMP } })).toBeNull();
    expect(describeJumpOf({ customData: { [JUMP_KEY]: NO_JUMP } })).toBe("none");
    expect(describeJumpOf({ customData: { [JUMP_KEY]: { style: "arc", size: 8, auto: true } } })).toEqual({ style: "arc", auto: true });
  });
  it("stamps arrows and lines without a jump, follows changes, removes only stamps", () => {
    const scene = [
      el("a", "arrow"),
      el("l", "line", { keep: 1 }),
      el("r", "rectangle"),
      el("own", "arrow", { [JUMP_KEY]: { style: "gap", size: 12 } }),
      el("never", "arrow", { [JUMP_KEY]: NO_JUMP }),
    ];
    const on = autoJumpChanges(scene, { style: "arc", size: 8 });
    expect(on.map((c) => c.el.id)).toEqual(["a", "l"]);
    expect(on[1].customData).toEqual({ keep: 1, [JUMP_KEY]: { style: "arc", size: 8, auto: true } });
    const stamped = scene.map((e) => ({ ...e, customData: on.find((c) => c.el.id === e.id)?.customData ?? e.customData }));
    expect(autoJumpChanges(stamped, { style: "arc", size: 8 })).toEqual([]);
    expect(autoJumpChanges(stamped, { style: "gap", size: 8 }).map((c) => c.el.id)).toEqual(["a", "l"]);
    const off = autoJumpChanges(stamped, null);
    expect(off.map((c) => c.el.id)).toEqual(["a", "l"]);
    expect(off[1].customData).toEqual({ keep: 1 });
    expect(autoJumpChanges(stamped, { style: "arc", size: 8 }, new Set(["x"]))).toEqual([]);
  });
  it("agent input: auto follows the drawing, none never jumps", () => {
    expect(jumpDataFor({ [JUMP_KEY]: { style: "arc", size: 8 } }, "auto")).toEqual({});
    expect(jumpDataFor({}, "none")).toEqual({ [JUMP_KEY]: NO_JUMP });
    expect(jumpDataFor({}, null)).toEqual({ [JUMP_KEY]: NO_JUMP });
    expect(jumpDataFor({}, "gap")).toEqual({ [JUMP_KEY]: { style: "gap", size: 8 } });
  });
});
