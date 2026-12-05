import { describe, expect, it } from "vitest";
import { bundleFanouts } from "../shared/trunks";

const box = (x: number, y: number, width = 100, height = 60) => ({ x, y, width, height });

describe("bundleFanouts", () => {
  const nodes = new Map([
    ["s", box(0, 140)],
    ["a", box(400, 0)],
    ["b", box(400, 140)],
    ["c", box(400, 280)],
  ]);
  // Each arrow leaves s on the right at its own slot and jogs on its own.
  const routes = [
    { id: "1", from: "s", to: "a", points: [{ x: 100, y: 155 }, { x: 250, y: 155 }, { x: 250, y: 30 }, { x: 400, y: 30 }] },
    { id: "2", from: "s", to: "b", points: [{ x: 100, y: 170 }, { x: 400, y: 170 }] },
    { id: "3", from: "s", to: "c", points: [{ x: 100, y: 185 }, { x: 220, y: 185 }, { x: 220, y: 310 }, { x: 400, y: 310 }] },
  ];

  it("draws three arrows out of one side as a stem, a bus and branches", () => {
    const r = bundleFanouts({ nodes, routes });
    expect(r.trunks).toBe(1);
    const [a, b, c] = r.routes;
    expect(a.points[0]).toEqual({ x: 100, y: 170 });
    expect(c.points[0]).toEqual({ x: 100, y: 170 });
    expect(a.points[1].x).toBe(c.points[1].x);
    expect(b.points).toEqual([{ x: 100, y: 170 }, { x: 400, y: 170 }]);
    expect(a.points.at(-1)).toEqual({ x: 400, y: 30 });
  });

  it("leaves the arrows alone when a node sits where the bus would run", () => {
    const blocked = new Map([...nodes, ["x", box(180, 0, 260, 360)]]);
    expect(bundleFanouts({ nodes: blocked, routes }).trunks).toBe(0);
  });

  it("works the same way downward and skips labelled arrows", () => {
    const down = new Map([
      ["s", box(140, 0)],
      ["a", box(0, 400)],
      ["b", box(140, 400)],
      ["c", box(280, 400)],
    ]);
    const rs = [
      { id: "1", from: "s", to: "a", points: [{ x: 170, y: 60 }, { x: 170, y: 200 }, { x: 50, y: 200 }, { x: 50, y: 400 }] },
      { id: "2", from: "s", to: "b", points: [{ x: 190, y: 60 }, { x: 190, y: 400 }] },
      { id: "3", from: "s", to: "c", points: [{ x: 210, y: 60 }, { x: 210, y: 250 }, { x: 330, y: 250 }, { x: 330, y: 400 }] },
    ];
    const r = bundleFanouts({ nodes: down, routes: rs });
    expect(r.trunks).toBe(1);
    expect(r.routes[0].points[0]).toEqual({ x: 190, y: 60 });
    expect(r.routes[0].points[1].y).toBe(r.routes[2].points[1].y);
    const labelled = rs.map((x, i) => (i === 0 ? { ...x, label: { width: 30, height: 14 } } : x));
    expect(bundleFanouts({ nodes: down, routes: labelled }).trunks).toBe(0);
  });
});
