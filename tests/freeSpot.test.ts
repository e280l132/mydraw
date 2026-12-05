import { describe, expect, it } from "vitest";
import { freeSpot } from "../shared/freeSpot";

describe("freeSpot", () => {
  const bounds = { x: 0, y: 0, width: 1000, height: 600 };
  it("finds the empty bottom-right corner", () => {
    const boxes = [{ x: 0, y: 0, width: 1000, height: 200 }, { x: 0, y: 200, width: 300, height: 400 }];
    expect(freeSpot({ bounds, boxes, segments: [], width: 200, height: 150 })).toEqual({ x: 800, y: 450 });
  });
  it("keeps clear of arrows and returns null when nothing fits", () => {
    const boxes = [{ x: 0, y: 0, width: 1000, height: 380 }];
    const segments = [[{ x: 0, y: 500 }, { x: 1000, y: 500 }]] as const;
    expect(freeSpot({ bounds, boxes, segments, width: 200, height: 150 })).toBeNull();
  });
});
