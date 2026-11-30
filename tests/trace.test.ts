import { describe, expect, it } from "vitest";
import type { SceneEl } from "../shared/sceneGraph";
import { litIds, pathResult, pathsBetween, trace, traceGraphOf, traceListText } from "../shared/trace";

const shape = (id: string, label: string, extra: Partial<SceneEl> = {}): SceneEl[] => [
  { id, type: "rectangle", x: 0, y: 0, boundElements: [{ id: `${id}-t`, type: "text" }], ...extra },
  { id: `${id}-t`, type: "text", text: label, containerId: id },
];
const arrow = (id: string, from: string, to: string, extra: Partial<SceneEl> = {}): SceneEl => ({
  id,
  type: "arrow",
  startBinding: { elementId: from },
  endBinding: { elementId: to },
  startArrowhead: null,
  endArrowhead: "arrow",
  ...extra,
});
const ids = (r: { nodes: { id: string }[] }) => r.nodes.map((n) => n.id).sort();

/** A -> B -> C, D -> B. */
function chain(): SceneEl[] {
  return [...shape("A", "A"), ...shape("B", "B"), ...shape("C", "C"), ...shape("D", "D"), arrow("ab", "A", "B"), arrow("bc", "B", "C"), arrow("db", "D", "B")];
}

describe("trace", () => {
  it("follows arrows down, up and both", () => {
    const g = traceGraphOf(chain());
    expect(ids(trace(g, "B", { direction: "down" }))).toEqual(["B", "C"]);
    expect(ids(trace(g, "B", { direction: "up" }))).toEqual(["A", "B", "D"]);
    expect(ids(trace(g, "B", { direction: "both" }))).toEqual(["A", "B", "C", "D"]);
    // Both is up and down separately: from A, D is not reached (it is upstream of B, not of A).
    expect(ids(trace(g, "A", { direction: "both" }))).toEqual(["A", "B", "C"]);
    expect(trace(g, "B", { direction: "down" }).arrows).toEqual(["bc"]);
  });

  it("limits the depth and reports it", () => {
    const g = traceGraphOf(chain());
    const r = trace(g, "A", { depth: 1 });
    expect(ids(r)).toEqual(["A", "B"]);
    expect(trace(g, "A").nodes.map((n) => [n.id, n.depth])).toEqual([["A", 0], ["B", 1], ["C", 2]]);
  });

  it("reads the direction from the heads", () => {
    const els = [...shape("A", "A"), ...shape("B", "B"), ...shape("C", "C"), arrow("ab", "A", "B", { startArrowhead: "arrow", endArrowhead: null }), arrow("bc", "B", "C", { endArrowhead: null })];
    const g = traceGraphOf(els);
    // ab points B -> A; bc has no heads: both ways.
    expect(ids(trace(g, "B"))).toEqual(["A", "B", "C"]);
    expect(ids(trace(g, "A"))).toEqual(["A"]);
    expect(ids(trace(g, "C"))).toEqual(["B", "C", "A"].sort());
  });

  it("filters by kind", () => {
    const els = [...shape("A", "A"), ...shape("B", "B"), ...shape("C", "C"), arrow("ab", "A", "B", { customData: { mydrawKind: "data" } }), arrow("ac", "A", "C", { customData: { mydrawKind: "vpn" } })];
    const g = traceGraphOf(els);
    expect(g.kinds).toEqual(["data", "vpn"]);
    expect(ids(trace(g, "A", { kinds: ["vpn"] }))).toEqual(["A", "C"]);
  });

  it("enters zones and leaves through the zone's arrows", () => {
    const els: SceneEl[] = [
      { id: "z", type: "rectangle", customData: { mydrawZone: true } },
      { id: "zt", type: "text", text: "VPC", customData: { mydrawZoneTitle: "z" } },
      ...shape("lb", "LB"),
      ...shape("app", "App", { customData: { mydrawZoneId: "z" } }),
      ...shape("db", "DB"),
      arrow("toZone", "lb", "z"),
      arrow("fromZone", "z", "db"),
    ];
    const g = traceGraphOf(els);
    expect(ids(trace(g, "lb"))).toEqual(["app", "db", "lb", "z"]);
    expect(ids(trace(g, "lb", { enterZones: false }))).toEqual(["db", "lb", "z"]);
    // The member reaches out through its zone's arrow.
    expect(ids(trace(g, "app"))).toEqual(["app", "db"]);
    expect(ids(trace(g, "app", { enterZones: false }))).toEqual(["app"]);
    expect(pathsBetween(g, "lb", "app").map((p) => p.nodes)).toEqual([["lb", "z", "app"]]);
  });
});

describe("pathsBetween", () => {
  it("finds the paths shortest first", () => {
    const els = [...chain(), ...shape("E", "E"), arrow("ae", "A", "E"), arrow("ec", "E", "C"), arrow("ac", "A", "C")];
    const g = traceGraphOf(els);
    const paths = pathsBetween(g, "A", "C");
    expect(paths.map((p) => p.arrows)).toEqual([["ac"], ["ab", "bc"], ["ae", "ec"]]);
    expect(pathsBetween(g, "A", "C", { limit: 2 })).toHaveLength(2);
    expect(pathsBetween(g, "C", "A")).toEqual([]);
    const r = pathResult(g, paths, "A");
    expect(ids(r)).toEqual(["A", "B", "C", "E"]);
    expect(r.arrows.sort()).toEqual(["ab", "ac", "ae", "bc", "ec"]);
  });

  it("does not loop", () => {
    const els = [...shape("A", "A"), ...shape("B", "B"), ...shape("C", "C"), arrow("ab", "A", "B"), arrow("ba", "B", "A"), arrow("bc", "B", "C")];
    expect(pathsBetween(traceGraphOf(els), "A", "C").map((p) => p.nodes)).toEqual([["A", "B", "C"]]);
  });
});

describe("litIds", () => {
  it("lights labels, icon node parts, badges and zone titles", () => {
    const els: SceneEl[] = [
      { id: "n", type: "rectangle", groupIds: ["g1"], boundElements: [{ id: "n-t", type: "text" }], customData: { mydrawNode: "icon" } },
      { id: "n-t", type: "text", containerId: "n" },
      { id: "n-img", type: "image", groupIds: ["g1"] },
      { id: "n-sub", type: "text", customData: { mydrawSubtitleOf: "n" } },
      { id: "a", type: "arrow" },
      { id: "badge", type: "ellipse", customData: { mydrawStepOf: "a" } },
      { id: "end", type: "text", customData: { mydrawEndLabelOf: { arrow: "a", end: "start" } } },
      { id: "z", type: "rectangle", groupIds: ["gz"], customData: { mydrawZone: true } },
      { id: "zt", type: "text", groupIds: ["gz"], customData: { mydrawZoneTitle: "z" } },
      { id: "other", type: "rectangle" },
    ];
    expect([...litIds(els as never, ["n", "z"], ["a"])].sort()).toEqual(["a", "badge", "end", "n", "n-img", "n-sub", "n-t", "z", "zt"]);
  });

  it("counts a bare stencil image an arrow is bound to as a node", () => {
    const els: SceneEl[] = [
      { id: "img", type: "image", groupIds: ["g"], customData: { mydrawStencilName: "EC2" } },
      { id: "cap", type: "text", text: "web-1", groupIds: ["g"] },
      ...shape("B", "B"),
      arrow("a", "img", "B"),
    ];
    const r = trace(traceGraphOf(els), "img");
    expect(r.nodes.map((n) => n.label)).toEqual(["web-1", "B"]);
    expect(traceListText(r)).toBe("start\tweb-1\n↓ 1\tB");
  });
});
