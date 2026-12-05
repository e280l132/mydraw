import { describe, expect, it } from "vitest";
import { zoneFlowSplits } from "../shared/diagramQuality";

const nodes = (o: Record<string, string | undefined>) => new Map(Object.entries(o).map(([id, zone]) => [id, { zone }]));
const zones = (o: Record<string, string | undefined>) => new Map(Object.entries(o).map(([id, parent]) => [id, { parent }]));

describe("zoneFlowSplits", () => {
  it("finds a zone the flow leaves and comes back into", () => {
    const s = zoneFlowSplits(nodes({ raw: "lake", cur: "lake", glue: "proc", emr: "proc" }), zones({ lake: undefined, proc: undefined }), [
      { from: "raw", to: "glue" },
      { from: "raw", to: "emr" },
      { from: "glue", to: "cur" },
      { from: "emr", to: "cur" },
    ]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ zone: "lake", from: "raw", to: "cur", strong: true });
    expect(s[0].via).toEqual(["glue"]);
  });
  it("skips pairs joined directly and flows that stay out", () => {
    expect(zoneFlowSplits(nodes({ a: "z", b: "z", x: undefined }), zones({ z: undefined }), [{ from: "a", to: "x" }, { from: "x", to: "b" }, { from: "a", to: "b" }])).toEqual([]);
    expect(zoneFlowSplits(nodes({ a: "z", b: "z", x: undefined }), zones({ z: undefined }), [{ from: "a", to: "x" }, { from: "b", to: "x" }])).toEqual([]);
  });
  it("counts nested zones as inside, and one split in a big zone as weak", () => {
    const s = zoneFlowSplits(
      nodes({ a: "inner", b: "z", c: "z", d: "z", e: "z", bus: undefined }),
      zones({ z: undefined, inner: "z" }),
      [{ from: "a", to: "bus" }, { from: "bus", to: "e" }, { from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "d" }],
    );
    expect(s.map((x) => [x.zone, x.from, x.to, x.strong])).toEqual([["z", "a", "e", false]]);
  });
});

import { lintScene } from "../shared/lint";
describe("lint zone-split-flow", () => {
  it("reports the zone with the path by name", () => {
    const rect = (id: string, x: number, y: number, zone?: string) => ({ id, type: "rectangle", x, y, width: 100, height: 60, boundElements: [{ id: `${id}-t`, type: "text" }], customData: zone ? { mydrawZoneId: zone } : {} });
    const text = (id: string, t: string) => ({ id: `${id}-t`, type: "text", x: 0, y: 0, width: 10, height: 10, text: t, containerId: id });
    const arrow = (id: string, a: string, b: string) => ({ id, type: "arrow", x: 0, y: 0, points: [[0, 0], [10, 0]], startBinding: { elementId: a }, endBinding: { elementId: b } });
    const els = [
      { id: "lake", type: "rectangle", x: 300, y: 0, width: 200, height: 300, customData: { mydrawZone: true } },
      rect("raw", 320, 40, "lake"), text("raw", "S3 raw"),
      rect("cur", 320, 200, "lake"), text("cur", "S3 curated"),
      rect("glue", 0, 120), text("glue", "Glue"),
      arrow("a1", "raw", "glue"), arrow("a2", "glue", "cur"),
    ];
    const r = lintScene(els as never, { rules: ["zone-split-flow"] } as never);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ rule: "zone-split-flow", id: "lake", severity: "warning" });
    expect(r.issues[0].message).toContain('"S3 raw" -> "Glue" -> "S3 curated"');
  });
});

describe("zoneFlowSplits skips", () => {
  it("availability zones and detours inside the parent zone", () => {
    const n = new Map(Object.entries({ a: { zone: "colA" }, b: { zone: "colA" }, x: { zone: "colB" } }));
    expect(zoneFlowSplits(n, new Map([["colA", { kind: "az" }], ["colB", { kind: "az" }]]), [{ from: "a", to: "x" }, { from: "x", to: "b" }])).toEqual([]);
    const m = new Map(Object.entries({ g: { zone: "apps" }, h: { zone: "apps" }, pve: { zone: "servers" } }));
    expect(zoneFlowSplits(m, new Map([["servers", {}], ["apps", { parent: "servers" }]]), [{ from: "g", to: "pve" }, { from: "pve", to: "h" }])).toEqual([]);
  });
});
