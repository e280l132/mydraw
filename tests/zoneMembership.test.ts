import { describe, expect, it } from "vitest";
import { HAND_ZONE_KINDS, membershipChanges, separateCopiedZones, unitsInBox, unitsOf, zoneAt, zoneBoxAround, zoneFamily, zoneHolding, zoneLinkFixes, type MemberEl } from "../shared/zoneMembership";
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

describe("copied zone titles (⌘D, Alt-drag, paste)", () => {
  const az = zone("az", 40, 60, 260, 200, "vpc");
  const azTitle = title("az.title", az);
  const unlocked = { mydrawZoneUnlocked: true };

  it("leaves a drawing without copies alone", () => {
    expect(zoneLinkFixes([az, azTitle])).toEqual([]);
  });

  it("points a copied zone's title at the copy", () => {
    const copy = el("c", 50, 70, 260, 200, { groupIds: ["g-c"], customData: { mydrawZone: true, mydrawZoneId: "vpc", ...unlocked } });
    const copyTitle = el("ct", 58, 76, 60, 20, { type: "text", groupIds: ["g-c"], customData: { mydrawZoneTitle: "az", ...unlocked } });
    expect(zoneLinkFixes([az, azTitle, copy, copyTitle])).toEqual([{ id: "ct", customData: { mydrawZoneTitle: "c", ...unlocked } }]);
    // the copy listed first in the scene changes nothing
    expect(zoneLinkFixes([copy, copyTitle, az, azTitle])).toEqual([{ id: "ct", customData: { mydrawZoneTitle: "c", ...unlocked } }]);
  });

  it("unlinks a title copied without its zone", () => {
    const lone = el("lt", 58, 76, 60, 20, { type: "text", groupIds: ["g-x"], customData: { mydrawZoneTitle: "az", ...unlocked, keep: 1 } });
    expect(zoneLinkFixes([az, azTitle, lone])).toEqual([{ id: "lt", customData: { keep: 1 } }]);
  });

  it("relinks a zone pasted without the original, keeps the title of a deleted zone for undo", () => {
    const pasted = el("p", 0, 0, 100, 100, { groupIds: ["g-p"], customData: { mydrawZone: true } });
    const pastedTitle = el("pt", 8, 6, 60, 20, { type: "text", groupIds: ["g-p"], customData: { mydrawZoneTitle: "gone" } });
    expect(zoneLinkFixes([pasted, pastedTitle])).toEqual([{ id: "pt", customData: { mydrawZoneTitle: "p" } }]);
    expect(zoneLinkFixes([azTitle])).toEqual([]);
    expect(zoneLinkFixes([{ ...az, isDeleted: true }, azTitle])).toEqual([]);
  });

  it("fixes header icons the same way", () => {
    const icon = el("i", 48, 66, 20, 20, { type: "image", groupIds: az.groupIds, customData: { mydrawZoneIcon: "az" } });
    const copy = el("c", 50, 70, 260, 200, { groupIds: ["g-c"], customData: { mydrawZone: true } });
    const copyIcon = el("ci", 58, 76, 20, 20, { type: "image", groupIds: ["g-c"], customData: { mydrawZoneIcon: "az" } });
    expect(zoneLinkFixes([az, icon, copy, copyIcon])).toEqual([{ id: "ci", customData: { mydrawZoneIcon: "c" } }]);
  });
});

describe("zones never end up inside each other", () => {
  const vpc = zone("vpc", 0, 0, 800, 600);
  const parentAfter = (els: MemberEl[], changed: string[]) => {
    const p = new Map(els.map((e) => [e.id, (e.customData?.mydrawZoneId as string | undefined) ?? null]));
    for (const c of membershipChanges(els, new Set(changed))) for (const id of c.ids) p.set(id, c.zone);
    return p;
  };

  it("two zones of one size on the same spot do not hold each other", () => {
    const a = zone("a", 40, 60, 260, 200, "vpc");
    const c = zone("c", 40, 60, 260, 200, "vpc");
    const p = parentAfter([vpc, a, c], ["a", "c"]);
    expect([p.get("a"), p.get("c")]).toEqual(["vpc", "vpc"]);
    expect(parentAfter([vpc, a, c], ["c"]).get("c")).toBe("vpc");
  });

  it("two zones changed together nest one way only", () => {
    const big = zone("big", 40, 60, 300, 250, "vpc");
    const small = zone("small", 60, 100, 200, 150, "vpc");
    const p = parentAfter([vpc, big, small], ["big", "small"]);
    expect([p.get("big"), p.get("small")]).toEqual(["vpc", "big"]);
  });

  it("a zone pair stored inside each other is untangled when one is moved", () => {
    const a = zone("a", 40, 60, 260, 200, "c");
    const c = zone("c", 40, 60, 260, 200, "a");
    const p = parentAfter([vpc, a, c], ["c"]);
    expect(p.get("c")).toBe("vpc");
  });
});

describe("a zone rectangle duplicated inside its own group", () => {
  const az = { ...zone("az", 40, 60, 260, 200, "vpc"), groupIds: ["g-az", "outer"] };
  const t = title("az.title", az);
  const copy = { ...az, id: "copy", x: 50, y: 70 };
  const ids = () => {
    let n = 0;
    return () => `new${++n}`;
  };

  it("gets its own group and a copy of the title; the original is untouched", () => {
    const out = separateCopiedZones([az, t, copy], ids(), (id) => id === "copy")!;
    expect(out.slice(0, 2)).toEqual([az, t]);
    expect(out[0]).toBe(az);
    expect(out[2].groupIds).toEqual(["new1", "outer"]);
    expect(out[3]).toMatchObject({ id: "new2", x: t.x + 10, y: t.y + 10, groupIds: ["new1", "outer"], customData: { mydrawZoneTitle: "copy" } });
    expect(separateCopiedZones(out, ids())).toBeNull();
  });

  it("keeps a title duplicated along with it", () => {
    const ct = { ...t, id: "ct", x: t.x + 10 };
    const out = separateCopiedZones([az, t, copy, ct], ids(), (id) => id === "copy" || id === "ct")!;
    expect(out).toHaveLength(4);
    expect(out[3]).toMatchObject({ id: "ct", groupIds: ["new1", "outer"], customData: { mydrawZoneTitle: "copy" } });
  });

  it("repairs a saved drawing: the zone with the title is the original", () => {
    const out = separateCopiedZones([copy, az, t], ids())!;
    expect(out.find((e) => e.id === "az")).toBe(az);
    expect(out.find((e) => e.id === "copy")!.groupIds[0]).toBe("new1");
    expect(separateCopiedZones([az, t], ids())).toBeNull();
  });
});
