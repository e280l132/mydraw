import { describe, expect, it } from "vitest";
import { hubOf, hubSlots, hubZoneOf } from "../shared/hubZones";
import { layoutGraph, type LayoutInput } from "../shared/layout";

const box = (id: string, zone?: string) => ({ id, width: 80, height: 50, ...(zone ? { zone } : {}) });

function wan(): LayoutInput {
  const zones = ["nw", "ne", "sw", "se"];
  const nodes = [box("core"), box("isp1"), box("isp2")];
  const edges = [
    { id: "u1", from: "isp1", to: "core" },
    { id: "u2", from: "isp2", to: "core" },
  ];
  for (const z of zones) {
    nodes.push(box(`${z}-rtr`, z), box(`${z}-sw1`, z), box(`${z}-sw2`, z));
    edges.push({ id: `${z}-up`, from: "core", to: `${z}-rtr` }, { id: `${z}-a`, from: `${z}-rtr`, to: `${z}-sw1` }, { id: `${z}-b`, from: `${z}-rtr`, to: `${z}-sw2` });
  }
  return { nodes, edges, zones: zones.map((id) => ({ id, titleHeight: 30, minWidth: 100 })), algorithm: "radial", spacing: 50 };
}

const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const centre = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

describe("hub with zones around it", () => {
  it("finds the hub: the free node with the most arrows into zones", () => {
    expect(hubOf(wan())).toBe("core");
    expect(hubOf({ nodes: [box("a"), box("b", "z")], edges: [{ id: "e", from: "a", to: "b" }], zones: [{ id: "z", titleHeight: 20, minWidth: 50 }] })).toBeNull();
  });
  it("puts four zones in the four quadrants, never straight up", () => {
    const s = hubSlots(4);
    expect(s.map((d) => [Math.sign(d.dx), Math.sign(d.dy)])).toEqual([[-1, -1], [1, -1], [-1, 1], [1, 1]]);
    expect(hubSlots(3).every((d) => !(d.dx === 0 && d.dy < 0))).toBe(true);
  });
  it("lays a WAN out round its core: zones in quadrants, carriers above, nothing overlapping", async () => {
    const r = await layoutGraph(wan());
    const hub = centre(r.nodes.get("core")!);
    const q = (id: string) => {
      const c = centre(r.zones.get(id)!);
      return [Math.sign(c.x - hub.x), Math.sign(c.y - hub.y)];
    };
    expect(q("nw")).toEqual([-1, -1]);
    expect(q("ne")).toEqual([1, -1]);
    expect(q("sw")).toEqual([-1, 1]);
    expect(q("se")).toEqual([1, 1]);
    for (const isp of ["isp1", "isp2"]) expect(r.nodes.get(isp)!.y + 50).toBeLessThan(Math.min(...[...r.zones.values()].map((z) => z.y)) + 1);
    const zs = [...r.zones.values()];
    for (let i = 0; i < zs.length; i++) for (let j = 0; j < i; j++) expect(overlap(zs[i], zs[j])).toBe(false);
    for (const z of zs) expect(overlap(z, r.nodes.get("core")!)).toBe(false);
    // Leaves fan away from the hub, in rows (corner zones flow up / down): a top zone's switches are above its router.
    expect(r.nodes.get("ne-sw1")!.y).toBeLessThan(r.nodes.get("ne-rtr")!.y);
    expect(r.nodes.get("sw-sw1")!.y).toBeGreaterThan(r.nodes.get("sw-rtr")!.y);
    // Every node sits inside its zone.
    for (const z of ["nw", "ne", "sw", "se"]) for (const n of ["rtr", "sw1", "sw2"]) {
      const b = r.nodes.get(`${z}-${n}`)!;
      const zb = r.zones.get(z)!;
      expect(b.x >= zb.x && b.y >= zb.y && b.x + b.width <= zb.x + zb.width && b.y + b.height <= zb.y + zb.height).toBe(true);
    }
  });
  it("puts the zone holding the core in the middle when the core sits in a zone (campus: data centre)", async () => {
    const w = wan();
    const input: LayoutInput = {
      ...w,
      nodes: w.nodes.map((n) => (n.id === "core" ? { ...n, zone: "dc" } : n)).concat([box("fw", "dc")]),
      edges: [...(w.edges ?? []), { id: "fw", from: "fw", to: "core" }],
      zones: [{ id: "dc", titleHeight: 30, minWidth: 100 }, ...(w.zones ?? [])],
    };
    expect(hubOf(input)).toBeNull();
    expect(hubZoneOf(input)).toEqual({ node: "core", root: "dc" });
    const r = await layoutGraph(input);
    const mid = centre(r.zones.get("dc")!);
    const q = (id: string) => {
      const c = centre(r.zones.get(id)!);
      return [Math.sign(c.x - mid.x), Math.sign(c.y - mid.y)];
    };
    expect([q("nw"), q("ne"), q("sw"), q("se")]).toEqual([[-1, -1], [1, -1], [-1, 1], [1, 1]]);
    const all = [...r.zones.entries()];
    for (const [a, za] of all) for (const [b, zb] of all) if (a < b) expect(overlap(za, zb), `${a} / ${b}`).toBe(false);
  });
});
