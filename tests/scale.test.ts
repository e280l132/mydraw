import { describe, expect, it } from "vitest";
import { elementLength, formatLength, formatNumber, normalizeScale, polylineLength, scaleFrom, scaleToString } from "../shared/scale";

describe("drawing scale", () => {
  it("reads and writes scales, refusing bad ones", () => {
    expect(normalizeScale({ pxPerUnit: 100, unit: "m" })).toEqual({ pxPerUnit: 100, unit: "m" });
    expect(normalizeScale("37.795:cm")).toEqual({ pxPerUnit: 37.795, unit: "cm" });
    expect(scaleToString({ pxPerUnit: 100, unit: "m" })).toBe("100:m");
    expect(normalizeScale({ pxPerUnit: 0, unit: "m" })).toBeNull();
    expect(normalizeScale({ pxPerUnit: 10, unit: "furlong" })).toBeNull();
    expect(normalizeScale("garbage")).toBeNull();
    expect(scaleFrom(50, 2, "ft")).toEqual({ pxPerUnit: 25, unit: "ft" });
  });

  it("formats lengths in units, or px without a scale", () => {
    const s = { pxPerUnit: 100, unit: "m" as const };
    expect(formatLength(300, s)).toBe("3 m");
    expect(formatLength(250, s)).toBe("2.5 m");
    expect(formatLength(12345, s)).toBe("123 m");
    expect(formatLength(301.6, null)).toBe("302 px");
    expect(formatNumber(0.123)).toBe("0.12");
    expect(formatNumber(15.55)).toBe("15.6");
  });

  it("measures polylines", () => {
    expect(polylineLength([{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 14 }])).toBe(15);
    expect(elementLength({ points: [[0, 0], [300, 0]] })).toBe(300);
    expect(elementLength({})).toBe(0);
  });
});
