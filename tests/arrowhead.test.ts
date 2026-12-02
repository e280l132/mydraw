import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS build script
import { patchArrowheadSize } from "../scripts/excalidrawPatch.mjs";
import { arrowheadScale } from "../shared/arrowhead";

describe("arrowhead scale", () => {
  it("keeps Excalidraw's size up to 2 px and grows after that", () => {
    expect(arrowheadScale({ strokeWidth: 1 })).toBe(1);
    expect(arrowheadScale({ strokeWidth: 2 })).toBe(1);
    expect(arrowheadScale({ strokeWidth: 4 })).toBeCloseTo(1.3);
    expect(arrowheadScale({ strokeWidth: 10 })).toBeCloseTo(2.2);
    expect(arrowheadScale({ strokeWidth: 100 })).toBe(3);
    expect(arrowheadScale({})).toBe(1);
    expect(arrowheadScale(null)).toBe(1);
  });
});

describe("arrowhead size patch", () => {
  const dir = new URL("../node_modules/@excalidraw/excalidraw/dist/", import.meta.url);
  for (const kind of ["dev", "prod"]) {
    it(`patches the real ${kind} chunk exactly once`, () => {
      const files = readdirSync(new URL(`${kind}/`, dir)).filter((f) => /^chunk-.*\.js$/.test(f));
      const hits = files.map((f) => patchArrowheadSize(readFileSync(new URL(`${kind}/${f}`, dir), "utf8"))).filter((x) => x !== null) as string[];
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatch(/\*\(globalThis\.__mydrawHeadScale\?\.\(\w+\)\?\?1\)/);
    });
  }
  it("returns null when the code is not found", () => {
    expect(patchArrowheadSize("var a = 1;")).toBeNull();
  });
});
