import { describe, expect, it } from "vitest";
import { applyPatches, FOLD_BINDING_KEY, foldedOf, foldHidden, foldPlan, memberCount, refoldAll, unfoldAll, unfoldPlan, zoneMembers, type FoldEl } from "../shared/zoneFold";

const zone = (id: string, x: number, y: number, w: number, h: number, parent?: string): FoldEl => ({ id, type: "rectangle", x, y, width: w, height: h, groupIds: [`g-${id}`], customData: { mydrawZone: true, ...(parent ? { mydrawZoneId: parent } : {}) } });
const title = (zoneId: string, x: number, y: number, text: string): FoldEl => ({ id: `${zoneId}-t`, type: "text", x: x + 8, y: y + 6, width: 60, height: 20, text, groupIds: [`g-${zoneId}`], customData: { mydrawZoneTitle: zoneId } });
const box = (id: string, x: number, y: number, z?: string): FoldEl => ({ id, type: "rectangle", x, y, width: 80, height: 40, customData: z ? { mydrawZoneId: z } : {} });
const arrow = (id: string, from: FoldEl, to: FoldEl): FoldEl => {
  const sx = from.x + from.width;
  const sy = from.y + from.height / 2;
  return { id, type: "arrow", x: sx, y: sy, width: 0, height: 0, points: [[0, 0], [to.x - sx, to.y + to.height / 2 - sy]], startBinding: { elementId: from.id, focus: 0, gap: 4 }, endBinding: { elementId: to.id, focus: 0, gap: 4 } };
};

function scene() {
  const z = zone("z", 300, 0, 400, 300);
  const a = box("a", 340, 60, "z");
  const b = box("b", 340, 180, "z");
  const lbl: FoldEl = { id: "a-l", type: "text", x: 350, y: 70, width: 30, height: 20, text: "A", containerId: "a" };
  const out = box("out", 0, 100);
  return [z, title("z", 300, 0, "VPC"), a, lbl, b, out, arrow("in", out, a), arrow("ab", a, b)];
}

describe("zoneFold", () => {
  it("members: shapes, their labels; not the zone title", () => {
    expect([...zoneMembers(scene(), "z")].sort()).toEqual(["a", "a-l", "b"]);
    expect(memberCount(scene(), "z")).toBe(2);
  });

  it("fold shrinks the zone, hides members + inner arrows, re-binds outside arrows to the zone", () => {
    const p = foldPlan(scene(), "z")!;
    expect([...p.hidden].sort()).toEqual(["a", "a-l", "ab", "b"]);
    const els = applyPatches(scene(), p.patches);
    const z = els.find((e) => e.id === "z")!;
    expect(z.height).toBe(36);
    expect(foldedOf(z)).toEqual({ w: 400, h: 300, title: "VPC" });
    expect(els.find((e) => e.id === "z-t")!.text).toBe("▸ VPC (2)");
    const a = els.find((e) => e.id === "in")!;
    expect(a.endBinding?.elementId).toBe("z");
    expect(a.startBinding?.elementId).toBe("out");
    const end = [a.x + a.points![1][0], a.y + a.points![1][1]];
    expect(end).toEqual([300, 18]); // left side of the folded box
    expect([...foldHidden(els)].sort()).toEqual(["a", "a-l", "ab", "b"]);
    expect(foldPlan(els, "z")).toBeNull();
  });

  it("round trip: unfold restores the box, the title and the binding", () => {
    const orig = scene();
    const folded = applyPatches(orig, foldPlan(orig, "z")!.patches);
    const u = unfoldPlan(folded, "z")!;
    expect(u.rerouted).toEqual(["in"]);
    const back = applyPatches(folded, u.patches);
    const pick = (els: FoldEl[], id: string) => {
      const e = els.find((x) => x.id === id)!;
      return { x: e.x, y: e.y, w: e.width, h: e.height, text: e.text, points: e.points, s: e.startBinding?.elementId, t: e.endBinding?.elementId, fold: e.customData?.[FOLD_BINDING_KEY], folded: foldedOf(e) };
    };
    for (const id of ["z", "z-t", "in"]) expect(pick(back, id)).toEqual(pick(orig, id));
    expect(foldHidden(back).size).toBe(0);
  });

  it("unfold keeps an outside end that moved while folded", () => {
    const orig = scene();
    let els = applyPatches(orig, foldPlan(orig, "z")!.patches);
    els = els.map((e) => (e.id === "in" ? { ...e, x: e.x - 50, points: [[0, 0], [e.points![1][0] + 50, e.points![1][1]]] } : e));
    const back = applyPatches(els, unfoldPlan(els, "z")!.patches);
    const a = back.find((e) => e.id === "in")!;
    expect(a.x).toBe(30);
    expect(a.endBinding?.elementId).toBe("a");
  });

  it("nested: folding the parent hides the inner zone; unfoldAll / refoldAll round trip", () => {
    const outer = zone("o", 200, -50, 600, 500);
    const inner = zone("z", 300, 0, 400, 300, "o");
    const els0 = [outer, title("o", 200, -50, "Region"), ...scene().map((e) => (e.id === "z" ? inner : e))];
    expect(zoneMembers(els0, "o").has("z")).toBe(true);
    expect(zoneMembers(els0, "o").has("z-t")).toBe(true);
    let els = applyPatches(els0, foldPlan(els0, "z")!.patches);
    els = applyPatches(els, foldPlan(els, "o")!.patches);
    expect(els.find((e) => e.id === "in")!.endBinding?.elementId).toBe("o");
    expect(foldHidden(els).has("z")).toBe(true);
    const { elements: open, refold } = unfoldAll(els);
    expect(refold).toEqual(["z", "o"]);
    expect(open.find((e) => e.id === "in")!.endBinding?.elementId).toBe("a");
    expect(open.find((e) => e.id === "z")!.height).toBe(300);
    const again = refoldAll(open, refold);
    expect(again.find((e) => e.id === "in")!.endBinding?.elementId).toBe("o");
    expect(foldedOf(again.find((e) => e.id === "z"))).not.toBeNull();
  });
});
