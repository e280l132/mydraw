import { describe, expect, it } from "vitest";
import { contrastRatio, designCheck, type DesignEl } from "../shared/designCheck";

/** n labelled white boxes in a row, plus `extra`. */
function scene(n: number, extra: DesignEl[] = [], fill = "#ffffff"): DesignEl[] {
  const out: DesignEl[] = [];
  for (let i = 0; i < n; i++) {
    out.push({ id: `n${i}`, type: "rectangle", x: i * 200, y: 100, width: 120, height: 60, backgroundColor: fill, strokeColor: "#1e1e1e", boundElements: [{ id: `t${i}`, type: "text" }] });
    out.push({ id: `t${i}`, type: "text", text: `Node ${i}`, containerId: `n${i}`, x: i * 200 + 10, y: 120, width: 60, height: 20, fontSize: 16, fontFamily: 1, strokeColor: "#1e1e1e" });
  }
  return [...out, ...extra];
}
const rules = (els: DesignEl[]) => designCheck(els).issues.map((i) => i.rule);

describe("designCheck", () => {
  it("flags a plain, untitled block diagram", () => {
    const r = rules(scene(5));
    expect(r).toContain("design-title");
    expect(r).toContain("design-plain");
  });
  it("is happy with a titled, coloured diagram", () => {
    const els = scene(5, [{ id: "title", type: "text", text: "My system", x: 0, y: 0, width: 200, height: 40, fontSize: 32, fontFamily: 2, strokeColor: "#1e1e1e" }]);
    els[0] = { ...els[0], backgroundColor: "#e7f5ff" };
    const r = designCheck(els);
    expect(r.issues).toEqual([]);
    expect(r.score).toBe(100);
  });
  it("leaves small sketches alone", () => {
    expect(rules(scene(2))).toEqual([]);
  });
  it("finds low contrast, tiny text and too many fonts", () => {
    const els = scene(4, [
      { id: "a", type: "text", text: "faint", x: 0, y: 300, width: 40, height: 20, fontSize: 9, fontFamily: 3, strokeColor: "#dddddd" },
      { id: "b", type: "text", text: "x", x: 0, y: 330, width: 40, height: 20, fontSize: 14, fontFamily: 4, strokeColor: "#000000" },
      { id: "c", type: "text", text: "y", x: 0, y: 360, width: 40, height: 20, fontSize: 14, fontFamily: 5, strokeColor: "#000000" },
    ]);
    const r = rules(els);
    expect(r).toContain("design-contrast");
    expect(r).toContain("design-tiny-text");
    expect(r).toContain("design-fonts");
  });
  it("wants a legend for arrow kinds and a hierarchy for many arrows", () => {
    const arrows: DesignEl[] = Array.from({ length: 7 }, (_, i) => ({ id: `a${i}`, type: "arrow", strokeWidth: 2, strokeColor: "#1e1e1e", customData: i < 2 ? { mydrawKind: i ? "Async" : "Traffic" } : null }));
    const r = rules(scene(4, arrows));
    expect(r).toContain("design-legend");
    expect(r).toContain("design-hierarchy");
  });
  it("computes WCAG contrast", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(contrastRatio("transparent", "#ffffff")).toBeNull();
  });
});

describe("readable", () => {
  it("keeps readable colours and swaps light ones for a nearby palette colour that reads", async () => {
    const { readable } = await import("../shared/designCheck");
    expect(readable("#000000", "#ffffff")).toBe("#000000");
    const fixed = readable("#7aa116", "#ffffff");
    expect(contrastRatio(fixed, "#ffffff")!).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(readable("#868e96", "#e7f5ff"), "#e7f5ff")!).toBeGreaterThanOrEqual(4.5);
  });
  it("counts weights of one typeface as one family", () => {
    const names: Record<number, string> = { 1: "Inter", 2: "Inter Bold", 3: "Inter SemiBold", 4: "Montserrat Bold", 5: "IBM Plex Mono" };
    const els = scene(4, [1, 2, 3, 4, 5].map((f, i) => ({ id: `f${i}`, type: "text", text: "t", x: 0, y: 400 + i * 30, width: 10, height: 20, fontSize: 14, fontFamily: f, strokeColor: "#000000" })));
    expect(designCheck(els, { familyOf: (id) => names[id] }).issues.map((i) => i.rule)).not.toContain("design-fonts");
  });
});
