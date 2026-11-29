import { describe, expect, it } from "vitest";
import { colorOfSelection, selectWhere, type SelectEl } from "../shared/selectWhere";
import { sameSizeChanges, sizeReference } from "../shared/arrange";

const el = (id: string, type: string, extra: Partial<SelectEl> = {}): SelectEl => ({ id, type, groupIds: [], strokeColor: "#1e1e1e", backgroundColor: "transparent", ...extra });

const scene: SelectEl[] = [
  el("r1", "rectangle", { backgroundColor: "#a5d8ff", customData: { mydrawZoneId: "z1", mydrawKind: "Server" } }),
  el("r2", "ellipse", { customData: { mydrawPinned: true } }),
  el("r1-label", "text", { containerId: "r1" }),
  el("t1", "text"),
  el("a1", "arrow"),
  el("l1", "line"),
  el("z1", "rectangle", { groupIds: ["gz"], customData: { mydrawZone: true } }),
  el("z1-title", "text", { groupIds: ["gz"], customData: { mydrawZoneTitle: "z1" } }),
  el("z2", "rectangle", { groupIds: ["gz2"], customData: { mydrawZone: true, mydrawZoneId: "z1" } }),
  el("node", "rectangle", { groupIds: ["gn"], strokeColor: "transparent", customData: { mydrawNode: "icon", mydrawZoneId: "z2" } }),
  el("node-img", "image", { groupIds: ["gn"], customData: { mydrawIconColor: "#e03131", mydrawZoneId: "z2" } }),
  el("node-cap", "text", { groupIds: ["gn"], containerId: "node" }),
  el("stencil", "image"),
  el("gone", "rectangle", { isDeleted: true }),
];

describe("selectWhere", () => {
  it("picks things by type, never their parts", () => {
    expect(selectWhere(scene, { type: "shape" })).toEqual(["r1", "r2"]);
    expect(selectWhere(scene, { type: "text" })).toEqual(["t1"]);
    expect(selectWhere(scene, { type: "arrow" })).toEqual(["a1"]);
    expect(selectWhere(scene, { type: "line" })).toEqual(["l1"]);
    expect(selectWhere(scene, { type: "zone" })).toEqual(["z1", "z2"]);
    expect(selectWhere(scene, { type: "icon" })).toEqual(["node", "stencil"]);
  });

  it("filters by zone (any depth), kind, pinned and color", () => {
    expect(selectWhere(scene, { zone: "z1" })).toEqual(["r1", "z2", "node"]);
    expect(selectWhere(scene, { zone: "z1", type: "icon" })).toEqual(["node"]);
    expect(selectWhere(scene, { kind: "Server" })).toEqual(["r1"]);
    expect(selectWhere(scene, { pinned: true })).toEqual(["r2"]);
    expect(selectWhere(scene, { color: "#A5D8FF" })).toEqual(["r1"]);
    // An icon node matches its icon's color.
    expect(selectWhere(scene, { color: "#e03131" })).toEqual(["node"]);
  });

  it("goes by the fill for same color, else the stroke", () => {
    expect(colorOfSelection(scene[0])).toBe("#a5d8ff");
    expect(colorOfSelection(scene[1])).toBe("#1e1e1e");
  });
});

describe("same size", () => {
  const u = (key: string, x: number, y: number, width: number, height: number, pinned = false) => ({ key, box: { x, y, width, height }, pinned });

  it("takes the largest as the reference, or a pinned one, or `to`", () => {
    const units = [u("a", 0, 0, 100, 50), u("b", 200, 0, 140, 80), u("c", 400, 0, 60, 60)];
    expect(sizeReference(units)?.key).toBe("b");
    expect(sizeReference([...units.slice(0, 2), u("p", 0, 0, 10, 10, true)])?.key).toBe("p");
    expect(sizeReference(units, "c")?.key).toBe("c");
  });

  it("resizes around each centre and skips units already that size", () => {
    const units = [u("a", 0, 0, 100, 50), u("b", 200, 0, 140, 80)];
    expect(sameSizeChanges(units, "both", units[1].box)).toEqual([{ key: "a", x: -20, y: -15, width: 140, height: 80 }]);
    expect(sameSizeChanges(units, "width", units[1].box)).toEqual([{ key: "a", x: -20, y: 0, width: 140, height: 50 }]);
    expect(sameSizeChanges(units, "height", units[1].box)).toEqual([{ key: "a", x: 0, y: -15, width: 100, height: 80 }]);
  });

  it("refuses to resize a pinned unit", () => {
    expect(() => sameSizeChanges([u("p", 0, 0, 10, 10, true), u("b", 0, 0, 50, 50)], "both", { x: 0, y: 0, width: 50, height: 50 })).toThrow(/pinned/);
  });
});
