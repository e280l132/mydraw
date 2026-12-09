import { describe, expect, it } from "vitest";
import { isPaper, paperBox, paperSvg, PAPER_MARGIN } from "../shared/paper";
import { normalizeSpec, zoneColors, PASTEL_ZONES } from "../shared/diagram";
import { edgeLook, kindStyles, lookOf, LOOKS_LIST } from "../shared/diagramLook";

describe("paper", () => {
  it("draws grid lines with stronger major lines, sized in numbers", () => {
    const svg = paperSvg({ width: 100, height: 60, kind: "grid", size: 10, majorEvery: 5 });
    expect(svg).toMatch(/^<svg[^>]* width="100" height="60"/);
    expect(svg).toContain("M50 0V60");
    expect((svg.match(/<path/g) ?? []).length).toBe(2);
  });
  it("draws dots", () => {
    const svg = paperSvg({ width: 40, height: 40, kind: "dots", size: 10 });
    expect(svg).toContain("M10 10h0");
    expect(svg).not.toContain("V40");
  });
  it("ignores unsafe colours", () => {
    expect(paperSvg({ width: 10, height: 10, kind: "grid", color: "red\"/><script>" })).not.toContain("script");
  });
  it("reaches beyond the content", () => {
    expect(paperBox({ x: 0, y: 0, width: 10, height: 10 })).toEqual({ x: -PAPER_MARGIN, y: -PAPER_MARGIN, width: 10 + PAPER_MARGIN * 2, height: 10 + PAPER_MARGIN * 2 });
    expect(isPaper({ mydrawPaper: "grid" })).toBe(true);
    expect(isPaper(null)).toBe(false);
  });
  it("is a spec field", () => {
    expect(normalizeSpec({ paper: "dots", nodes: [{ id: "a" }] }).paper).toBe("dots");
    expect(() => normalizeSpec({ paper: "lined", nodes: [{ id: "a" }] })).toThrow(/paper/);
  });
});

describe("blueprint and whiteboard looks", () => {
  it("are known by name", () => {
    expect(LOOKS_LIST).toContain("blueprint");
    expect(lookOf("whiteboard").paper).toBe("grid");
    expect(lookOf("blueprint").iconCards).toBe(false);
    expect(lookOf("nope").name).toBe("polished");
  });
  it("colours arrows with the look's ink unless the edge or kind says", () => {
    const wb = lookOf("whiteboard");
    expect(edgeLook({}, wb, new Map(), "#000000").color).toBe("#4c6ef5");
    expect(edgeLook({ color: "#ff0000" }, wb, new Map(), "#000000").color).toBe("#ff0000");
    expect(edgeLook({ kind: "Auth" }, wb, kindStyles(["Auth"], { Auth: { color: "#e03131" } }), "#000").color).toBe("#e03131");
    expect(edgeLook({ weight: "secondary" }, wb, new Map(), "#000").style).toBe("dotted");
    expect(edgeLook({}, lookOf("polished"), new Map(), "#123456").color).toBe("#123456");
  });
  it("pastel zones: each group its own hue, kinds and colours kept", () => {
    const zones = [
      { id: "a", label: "Storage" },
      { id: "b", label: "Public subnet" },
      { id: "c", label: "VPC", kind: "vpc" as const },
      { id: "d", label: "Mine", color: "#ff0000" },
    ];
    const c = zoneColors(zones, "pastel");
    expect(c.get("a")!.fill).toBe(PASTEL_ZONES[0].fill);
    // A kind guessed from the label is not used in pastel.
    expect(c.get("b")!.fill).toBe(PASTEL_ZONES[1].fill);
    expect(c.get("c")!.kind).toBe("vpc");
    expect(c.get("d")!.stroke).toBe("#ff0000");
    expect(zoneColors(zones).get("b")!.kind).toBe("subnet-public");
  });
});
