import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS build script
import { patchSideCaption } from "../scripts/excalidrawPatch.mjs";
import { captionSideOf, SIDE_PAD, sideCaptionAt, sideIconAt, sideNodeSize } from "../shared/sideCaption";
import { normalizeSpec } from "../shared/diagram";

describe("side captions", () => {
  const dir = new URL("../node_modules/@excalidraw/excalidraw/dist/", import.meta.url);
  for (const kind of ["dev", "prod"]) {
    it(`patches computeBoundTextPosition in the real ${kind} chunk`, () => {
      const files = readdirSync(new URL(`${kind}/`, dir)).filter((f) => /^chunk-.*\.js$/.test(f));
      const hits = files.map((f) => patchSideCaption(readFileSync(new URL(`${kind}/${f}`, dir), "utf8"))).filter((x) => x !== null) as string[];
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatch(/\{const __s=globalThis\.__mydrawBoundTextAt\?\.\(\w+,\w+\);if\(__s\)return __s;\}/);
    });
  }
  it("returns null when the code is not found", () => {
    expect(patchSideCaption("var a = 1;")).toBeNull();
  });

  it("sizes a node with the caption beside the icon", () => {
    const s = sideNodeSize(48, 48, { width: 120, height: 20 });
    expect(s.inset).toBe(SIDE_PAD.x + 48 + SIDE_PAD.gap);
    expect(s.width).toBe(s.inset + 120 + SIDE_PAD.x);
    expect(s.height).toBe(48 + SIDE_PAD.y * 2);
    // A tall two-line caption sets the height.
    expect(sideNodeSize(32, 32, { width: 80, height: 60 }).height).toBe(60 + SIDE_PAD.y * 2);
    // No caption: just the padded icon.
    expect(sideNodeSize(40, 40, null).width).toBe(40 + SIDE_PAD.x * 2);
  });

  it("places the text right or left of the icon, vertically centred", () => {
    const box = { x: 100, y: 50, width: 200, height: 60 };
    const right = { ...box, customData: { mydrawCaptionSide: { side: "right", inset: 66 } } };
    expect(sideCaptionAt(right, { width: 100, height: 20 })).toEqual({ x: 166, y: 70 });
    const left = { ...box, customData: { mydrawCaptionSide: { side: "left", inset: 66 } } };
    expect(sideCaptionAt(left, { width: 100, height: 20 })).toEqual({ x: 100 + 200 - 66 - 100, y: 70 });
    expect(sideCaptionAt(box, { width: 100, height: 20 })).toBeNull();
    expect(captionSideOf({ mydrawCaptionSide: { side: "up", inset: 3 } })).toBeNull();
    expect(sideIconAt(box, 48, 48, "right")).toEqual({ x: 100 + SIDE_PAD.x, y: 56 });
    expect(sideIconAt(box, 48, 48, "left")).toEqual({ x: 300 - SIDE_PAD.x - 48, y: 56 });
  });

  it("normalizes labelPosition, with the spec's as the default", () => {
    const s = normalizeSpec({ labelPosition: "right", nodes: [{ id: "a" }, { id: "b", labelPosition: "below" }] });
    expect(s.nodes.map((n) => n.labelPosition)).toEqual(["right", "below"]);
    expect(() => normalizeSpec({ nodes: [{ id: "a", labelPosition: "top" }] })).toThrow(/labelPosition/);
  });
});
