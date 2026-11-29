import { describe, expect, it } from "vitest";
import { normalizeGuides, normalizePageView, niceStep, pageTiles, rulerTicks } from "../shared/canvasGuides";
import { PAPER, PDF_MARGIN } from "../shared/pdfLayout";

describe("page view tiles", () => {
  it("one sheet centred on a small drawing, the same as the PDF export at actual size", () => {
    const [t, more] = pageTiles([{ x: 0, y: 0, width: 300, height: 200 }], "a4", "portrait", 0);
    expect(more).toBeUndefined();
    expect(t.n).toBe(1);
    expect(t.sheet.width).toBeCloseTo(PAPER.a4.width);
    expect(t.sheet.height).toBeCloseTo(PAPER.a4.height);
    // Centred: the drawing's centre is the printable area's centre.
    expect(t.printable.x + t.printable.width / 2).toBeCloseTo(150);
    expect(t.printable.y + t.printable.height / 2).toBeCloseTo(100);
    expect(t.printable.x - t.sheet.x).toBeCloseTo(PDF_MARGIN);
  });

  it("tiles a big drawing edge to edge from its top-left, and numbers the sheets", () => {
    const tiles = pageTiles([{ x: 100, y: 50, width: 2000, height: 600 }], "letter", "landscape", 0);
    // Letter landscape prints 980 x 740 px inside the margins: 3 sheets across, 1 down.
    expect(tiles.length).toBe(3);
    expect(tiles.map((t) => t.n)).toEqual([1, 2, 3]);
    expect(tiles[0].printable.x).toBeCloseTo(100);
    expect(tiles[0].printable.y).toBeCloseTo(50);
    expect(tiles[1].printable.x).toBeCloseTo(100 + tiles[0].printable.width);
    expect(tiles[0].sheet.width).toBeGreaterThan(tiles[0].sheet.height);
  });

  it("validates settings", () => {
    expect(normalizePageView({ enabled: true, size: "letter", orientation: "landscape" })).toEqual({ enabled: true, size: "letter", orientation: "landscape" });
    expect(normalizePageView({ size: "a3", orientation: "sideways" })).toEqual({ enabled: false, size: "a4", orientation: "auto" });
  });
});

describe("rulers", () => {
  it("picks nice steps", () => {
    expect(niceStep(70)).toBe(100);
    expect(niceStep(35)).toBe(50);
    expect(niceStep(0.7)).toBe(1);
  });

  it("labels majors at least 70 px apart, with minor ticks between", () => {
    const t = rulerTicks(-30, 500, 1);
    const majors = t.filter((x) => x.major);
    expect(majors.map((m) => m.value)).toEqual([0, 100, 200, 300, 400]);
    expect(majors[0].at).toBe(30);
    expect(t.filter((x) => !x.major).length).toBeGreaterThan(10);
    // Zoomed in 4x: majors every 20 scene px.
    expect(rulerTicks(0, 200, 4).filter((x) => x.major).map((m) => m.value)).toEqual([0, 20, 40]);
    // In drawing units (100 px = 1 m): majors at whole metres.
    expect(rulerTicks(0, 300, 1, 100).filter((x) => x.major).map((m) => m.value)).toEqual([0, 1, 2, 3]);
  });
});

describe("guides", () => {
  it("validates guides from a file", () => {
    expect(normalizeGuides([{ axis: "x", at: 10.123 }, { axis: "z", at: 1 }, { axis: "y", at: "5" }, null])).toEqual([{ axis: "x", at: 10.12 }]);
    expect(normalizeGuides("nope")).toEqual([]);
  });
});
