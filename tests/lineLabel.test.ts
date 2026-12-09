import { describe, expect, it } from "vitest";
import { polylineMidpoint } from "../shared/lineLabel";

describe("polylineMidpoint", () => {
  it("is half way along a straight line", () => {
    expect(polylineMidpoint([[0, 0], [100, 0]])).toEqual({ x: 50, y: 0 });
  });
  it("goes by length along a bent line", () => {
    expect(polylineMidpoint([[0, 0], [0, 100], [300, 100]])).toEqual({ x: 100, y: 100 });
  });
  it("copes with no length or no points", () => {
    expect(polylineMidpoint([[5, 5], [5, 5]])).toEqual({ x: 5, y: 5 });
    expect(polylineMidpoint([])).toEqual({ x: 0, y: 0 });
  });
});
