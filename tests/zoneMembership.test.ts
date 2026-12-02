import { describe, expect, it } from "vitest";
import { HAND_ZONE_KINDS, membershipChanges, unitsInBox, unitsOf, zoneAt, zoneBoxAround, zoneFamily, zoneHolding, type MemberEl } from "../shared/zoneMembership";
import { ZONE_KINDS } from "../shared/zoneKinds";

const el = (id: string, x: number, y: number, w: number, h: number, more: Partial<MemberEl> = {}): MemberEl => ({ id, type: "rectangle", x, y, width: w, height: h, groupIds: [], ...more });
const zone = (id: string, x: number, y: number, w: number, h: number, parent?: string): MemberEl =>
  el(id, x, y, w, h, { groupIds: [`g-${id}`], customData: { mydrawZone: true, ...(parent ? { mydrawZoneId: parent } : {}) } });
const title = (id: string, z: MemberEl): MemberEl => el(id, z.x + 8, z.y + 6, 60, 20, { type: "text", groupIds: z.groupIds, customData: { mydrawZoneTitle: z.id } });

describe("zone membership by hand", () => {
  const outer = zone("vpc", 0, 0, 600, 400);
  const inner = zone("sub", 40, 60, 260, 200, "vpc");

  it("finds the innermost zone under a point", () => {
    expect(zoneAt([outer, inner], 100, 100)?.id).toBe("sub");
    expect(zoneAt([outer, inner], 500, 300)?.id).toBe("vpc");
    expect(zoneAt([outer, inner], 700, 300)).toBeNull();
    expect(zoneHolding([outer, inner], { x: 50, y: 70, width: 20, height: 20 })?.id).toBe("sub");
    expect([...zoneFamily([outer, inner], "vpc")].sort()).toEqual(["sub", "vpc"]);
  });

  it("a shape dropped into a zone joins it, dragged out leaves", () => {
    const a = el("a", 80, 100, 100, 60);
    expect(membershipChanges([outer, inner, title("t1", outer), a], new Set(["a"]))).toEqual([{ ids: ["a"], zone: "sub" }]);
    const out = el("a", 700, 100, 100, 60, { customData: { mydrawZoneId: "sub" } });
    expect(membershipChanges([outer, inner, out], new Set(["a"]))).toEqual([{ ids: ["a"], zone: null }]);
    // Still in its zone: nothing to do.
    const stay = el("a", 90, 110, 100, 60, { customData: { mydrawZoneId: "sub" } });
    expect(membershipChanges([outer, inner, stay], new Set(["a"]))).toEqual([]);
    // Unchanged shapes are left alone when no zone changed.
    const other = el("b", 80, 100, 100, 60);
    expect(membershipChanges([outer, inner, other], new Set(["zz"]))).toEqual([]);
  });

  it("groups move as one unit; arrows, bound text and zone titles never join", () => {
    const g1 = el("g1", 80, 100, 40, 40, { groupIds: ["G"] });
    const g2 = el("g2", 130, 100, 40, 40, { groupIds: ["G"] });
    const arrow = el("arr", 80, 100, 100, 10, { type: "arrow" });
    const label = el("lbl", 80, 100, 40, 20, { type: "text", containerId: "g1" });
    const units = unitsOf([outer, title("t1", outer), g1, g2, arrow, label]);
    expect(units.map((u) => u.key)).toEqual(["G"]);
    expect(membershipChanges([outer, inner, g1, g2, arrow, label], new Set(["g2"]))).toEqual([{ ids: ["g1", "g2"], zone: "sub" }]);
  });

  it("a zone moved or resized takes in or lets go of shapes; a zone inside another gets it as parent", () => {
    const a = el("a", 450, 300, 60, 40);
    expect(membershipChanges([outer, a], new Set(["vpc"]))).toEqual([{ ids: ["a"], zone: "vpc" }]);
    const moved = zone("sub2", 320, 60, 200, 150);
    expect(membershipChanges([outer, moved], new Set(["sub2"]))).toEqual([{ ids: ["sub2"], zone: "vpc" }]);
  });

  it("finds shapes inside a drawn box and boxes a zone around shapes", () => {
    const a = el("a", 80, 100, 100, 60);
    const b = el("b", 500, 100, 100, 60);
    expect(unitsInBox([a, b], { x: 0, y: 0, width: 300, height: 300 }).map((u) => u.key)).toEqual(["a"]);
    expect(zoneBoxAround([a.x !== undefined ? { x: 80, y: 100, width: 100, height: 60 } : a], 24, 30, 80)).toEqual({ x: 56, y: 46, width: 148, height: 138 });
  });

  it("offers only real zone kinds", () => {
    for (const k of HAND_ZONE_KINDS) expect(ZONE_KINDS as readonly string[]).toContain(k.kind);
  });
});
