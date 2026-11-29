import { describe, expect, it } from "vitest";
import { alignMoves, distributeMoves } from "../shared/arrange";
import { anyPinned, clearOfPinned, heldBy, isPinned, keptNote, withPin } from "../shared/pin";
import { tidyLayout } from "../shared/tidy";

const b = (x: number, y: number, width = 100, height = 60) => ({ x, y, width, height });
const u = (key: string, x: number, y: number, pinned = false) => ({ key, box: b(x, y, 10, 10), pinned });
const byKey = (moves: { key: string; dx: number; dy: number }[]) => Object.fromEntries(moves.map((m) => [m.key, [m.dx, m.dy]]));

describe("pin flag", () => {
  it("sets and clears the flag, always returning an object", () => {
    const on = withPin({ ip: "10.0.0.1" }, true);
    expect(on).toEqual({ ip: "10.0.0.1", mydrawPinned: true });
    expect(isPinned({ customData: on })).toBe(true);
    const off = withPin(on, false);
    expect(off).toEqual({ ip: "10.0.0.1" });
    expect(withPin(undefined, false)).toEqual({});
    expect(isPinned({ customData: null })).toBe(false);
    expect(anyPinned([{}, { customData: { mydrawPinned: true } }])).toBe(true);
  });

  it("writes a toast note only when something was kept", () => {
    expect(keptNote(0)).toBe("");
    expect(keptNote(1)).toBe("1 pinned element kept in place");
    expect(keptNote(3)).toBe("3 pinned elements kept in place");
  });
});

describe("heldBy", () => {
  it("holds pinned items, everything in a pinned zone, and the zones around a pinned item", () => {
    const h = heldBy(
      [
        { id: "a", zone: "inner", pinned: true },
        { id: "b", zone: "inner" },
        { id: "c", zone: "dmz" },
        { id: "d" },
      ],
      [{ id: "outer" }, { id: "inner", parent: "outer" }, { id: "dmz", pinned: true }, { id: "free" }],
    );
    expect([...h.items].sort()).toEqual(["a", "c"]);
    expect([...h.zones].sort()).toEqual(["dmz", "inner", "outer"]);
    expect([...h.frozen]).toEqual(["dmz"]);
  });
});

describe("clearOfPinned", () => {
  it("leaves a layout that misses every pinned box alone", () => {
    expect(clearOfPinned([{ id: "a", box: b(0, 0) }], [b(500, 500)]).size).toBe(0);
  });

  it("opens a band: the hit block and everything after it on that axis move past the pinned box", () => {
    const blocks = [
      { id: "a", box: b(0, 0) },
      { id: "b", box: b(200, 0) },
      { id: "c", box: b(400, 0) },
      { id: "below", box: b(200, 300) },
    ];
    const m = clearOfPinned(blocks, [b(210, -10, 80, 200)], 20);
    expect(m.has("a")).toBe(false);
    // A tall pinned box: pushing right is shorter. b starts at 200, the box plus its 20px gap ends at 310,
    // so b, c and the block below b (same column on) shift right by 110.
    expect(m.get("b")).toEqual({ dx: 110, dy: 0 });
    expect(m.get("c")).toEqual({ dx: 110, dy: 0 });
    expect(m.get("below")).toEqual({ dx: 110, dy: 0 });
  });

  it("pushes down when that is shorter, and ends clear of every pinned box", () => {
    const blocks = [{ id: "a", box: b(0, 0, 600, 60) }];
    const pins = [b(100, 40, 50, 30), b(300, 140, 50, 30)];
    const m = clearOfPinned(blocks, pins, 10);
    const moved = m.get("a")!;
    expect(moved.dx).toBe(0);
    const box = b(0, moved.dy, 600, 60);
    for (const p of pins) expect(box.y >= p.y + p.height + 10 || box.y + box.height <= p.y - 10).toBe(true);
  });
});

describe("tidy with pins", () => {
  it("lines a row up on the pinned item, which never moves", () => {
    const r = tidyLayout([{ id: "a", box: b(0, 0) }, { id: "p", box: b(200, 8), pinned: true }, { id: "c", box: b(400, -5) }], []);
    expect(r.moves.has("p")).toBe(false);
    expect(r.moves.get("a")).toEqual({ dx: 0, dy: 8 });
    expect(r.moves.get("c")).toEqual({ dx: 0, dy: 13 });
    expect(r.kept).toEqual(["p"]);
  });

  it("leaves a row alone when two pinned items in it disagree", () => {
    const r = tidyLayout([{ id: "p1", box: b(0, 0), pinned: true }, { id: "p2", box: b(200, 8), pinned: true }, { id: "c", box: b(400, -5) }], []);
    expect(r.moves.size).toBe(0);
  });

  it("does not even gaps across a pinned middle item", () => {
    const r = tidyLayout([{ id: "a", box: b(0, 0) }, { id: "p", box: b(130, 0), pinned: true }, { id: "c", box: b(300, 0) }], []);
    expect(r.stats.evened).toBe(0);
    expect(r.moves.has("p")).toBe(false);
  });

  it("moves the unpinned one out of an overlap, even when it comes first", () => {
    const r = tidyLayout([{ id: "a", box: b(0, 0) }, { id: "p", box: b(40, 20), pinned: true }], []);
    expect(r.moves.has("p")).toBe(false);
    const m = r.moves.get("a")!;
    const moved = b(m.dx, m.dy);
    const pin = b(40, 20);
    const apart = moved.x + moved.width <= pin.x || moved.x >= pin.x + pin.width || moved.y + moved.height <= pin.y || moved.y >= pin.y + pin.height;
    expect(apart).toBe(true);
  });

  it("keeps a pinned zone, its contents and its size; a zone holding a pinned item doesn't move", () => {
    const zones = [
      { id: "z", box: b(0, 0, 300, 200), titleRoom: 40, pinned: true },
      { id: "y", box: b(400, 0, 300, 200), titleRoom: 40 },
    ];
    const items = [
      { id: "in-z", box: b(20, 50), zone: "z" },
      { id: "in-z2", box: b(150, 70), zone: "z" },
      { id: "pin-y", box: b(420, 50), zone: "y", pinned: true },
      { id: "other", box: b(380, 60) },
    ];
    const r = tidyLayout(items, zones);
    expect(r.moves.has("in-z")).toBe(false);
    expect(r.moves.has("in-z2")).toBe(false);
    expect(r.moves.has("pin-y")).toBe(false);
    expect(r.zones.has("z")).toBe(false);
    const y = r.zones.get("y");
    if (y) {
      expect(y.x).toBeLessThanOrEqual(400);
      expect(y.y).toBeLessThanOrEqual(0);
    }
  });
});

describe("align and distribute with pins", () => {
  it("aligns to the pinned unit when no reference is given", () => {
    expect(byKey(alignMoves([u("a", 0, 0), u("p", 50, 30, true), u("c", 100, 60)], "top"))).toEqual({ a: [0, 30], p: [0, 0], c: [0, -30] });
  });

  it("refuses when a pinned unit would have to move", () => {
    expect(() => alignMoves([u("a", 0, 0), u("p", 50, 30, true)], "left", b(200, 0))).toThrow(/"p" is pinned/);
    expect(() => alignMoves([u("p1", 0, 0, true), u("p2", 50, 30, true)], "top")).toThrow(/"p2" is pinned/);
    expect(byKey(alignMoves([u("p1", 0, 0, true), u("p2", 50, 0, true), u("c", 20, 40)], "top"))).toEqual({ p1: [0, 0], p2: [0, 0], c: [0, -40] });
  });

  it("distributes around pinned ends and refuses to move a pinned middle", () => {
    expect(byKey(distributeMoves([u("p", 0, 0, true), u("b", 20, 0), u("c", 100, 0)], "horizontal"))).toEqual({ p: [0, 0], b: [30, 0], c: [0, 0] });
    expect(() => distributeMoves([u("a", 0, 0), u("p", 20, 0, true), u("c", 100, 0)], "horizontal")).toThrow(/pinned/);
  });
});
