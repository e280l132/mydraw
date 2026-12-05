import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS build script
import { patchLabelPosition } from "../scripts/excalidrawPatch.mjs";
import { labelAtOf, placedLabelAt, pointAlong } from "../shared/labelGuard";

describe("placed arrow labels", () => {
  const dir = new URL("../node_modules/@excalidraw/excalidraw/dist/", import.meta.url);
  for (const kind of ["dev", "prod"]) {
    it(`patches getBoundTextElementPosition in the real ${kind} chunk`, () => {
      const files = readdirSync(new URL(`${kind}/`, dir)).filter((f) => /^chunk-.*\.js$/.test(f));
      const hits = files.map((f) => patchLabelPosition(readFileSync(new URL(`${kind}/${f}`, dir), "utf8"))).filter((x) => x !== null) as string[];
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatch(/\{const __at=globalThis\.__mydrawLabelAt\?\.\(\w+,\w+\);if\(__at\)return __at;\}/);
    });
  }
  it("returns null when the code is not found", () => {
    expect(patchLabelPosition("var a = 1;")).toBeNull();
  });
  it("keeps a spot along the route and follows the arrow", () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    expect(pointAlong(pts, 0.25)).toEqual({ x: 50, y: 0 });
    const at = labelAtOf(pts, { x: 112, y: 70 });
    expect(at).toEqual({ t: 0.85, dx: 12, dy: 0 });
    const arrow = { x: 10, y: 20, points: [[0, 0], [100, 0], [100, 100]] as [number, number][] };
    expect(placedLabelAt(arrow, { width: 20, height: 10, customData: { mydrawLabelAt: at } })).toEqual({ x: 112, y: 85 });
    expect(placedLabelAt(arrow, { width: 20, height: 10, customData: {} })).toBeNull();
  });
});
