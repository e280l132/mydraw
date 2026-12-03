import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module without types
import { patchArrangeLabel, patchHitTest, patchMarqueeFilter, patchOpacityDefault, patchPanelPin, patchPinDrag, patchPinNudge, patchRenderers, patchTextOutline } from "../scripts/excalidrawPatch.mjs";
import { hiddenSelected, idSetStage, isSkipped, opacityFactor, orderStages, visibleOf, withLabels, withoutStage, withStage, type PipelineEl, type StageBase } from "../shared/pipeline";

const el = (id: string, extra: Partial<PipelineEl> = {}): PipelineEl => ({ id, type: "rectangle", ...extra });

describe("orderStages", () => {
  it("sorts by order, ties by registration", () => {
    const s = orderStages([{ id: "a", order: 50 }, { id: "b" }, { id: "c", order: 10 }, { id: "d" }]);
    expect(s.map((x) => x.id)).toEqual(["c", "a", "b", "d"]);
  });
});

describe("withStage / withoutStage", () => {
  it("replaces in place, appends new, removes", () => {
    let s: StageBase[] = [{ id: "a" }, { id: "b" }];
    s = withStage(s, { id: "a", order: 5 });
    expect(s.map((x) => [x.id, x.order])).toEqual([["a", 5], ["b", undefined]]);
    s = withStage(s, { id: "c" });
    expect(s.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(withoutStage(s, "b").map((x) => x.id)).toEqual(["a", "c"]);
  });
});

describe("isSkipped", () => {
  it("is true when any stage skips; a throwing stage draws", () => {
    const stages: StageBase[] = [
      {
        id: "boom",
        skip: () => {
          throw new Error("x");
        },
      },
      { id: "x", skip: (e) => e.id === "x" },
    ];
    expect(isSkipped(stages, el("x"))).toBe(true);
    expect(isSkipped(stages, el("y"))).toBe(false);
    expect(isSkipped([], el("x"))).toBe(false);
  });
});

describe("opacityFactor", () => {
  it("multiplies, clamps, ignores bad values", () => {
    const stages: StageBase[] = [
      { id: "a", opacity: () => 0.5 },
      { id: "b", opacity: () => 2 },
      { id: "c", opacity: () => null },
      { id: "d", opacity: () => Number.NaN },
      { id: "e", opacity: (e) => (e.id === "dim" ? 0.4 : undefined) },
    ];
    expect(opacityFactor(stages, el("x"))).toBe(0.5);
    expect(opacityFactor(stages, el("dim"))).toBeCloseTo(0.2);
    expect(opacityFactor([{ id: "n", opacity: () => -1 }], el("x"))).toBe(0);
    expect(opacityFactor([], el("x"))).toBe(1);
  });
});

describe("withLabels / idSetStage", () => {
  const scene = [el("box"), el("lbl", { type: "text", containerId: "box" }), el("free", { type: "text" }), el("other")];
  it("a hidden container hides its label, not the other way", () => {
    expect([...withLabels(["box"], scene)].sort()).toEqual(["box", "lbl"]);
    expect([...withLabels(["lbl"], scene)]).toEqual(["lbl"]);
  });
  it("idSetStage skips the set", () => {
    const s = idSetStage("t", ["box"], scene);
    expect(scene.filter((e) => s.skip!(e)).map((e) => e.id)).toEqual(["box", "lbl"]);
  });
});

describe("visibleOf / hiddenSelected", () => {
  const scene = [el("a"), el("b"), el("c", { isDeleted: true })];
  const stages = [idSetStage("t", ["b", "c"])];
  it("drops skipped elements", () => {
    expect(visibleOf(stages, scene).map((e) => e.id)).toEqual(["a"]);
    expect(visibleOf([{ id: "o", opacity: () => 0.5 }], scene)).toHaveLength(3);
  });
  it("lists selected hidden ids (not deleted ones)", () => {
    expect(hiddenSelected(stages, scene, { a: true, b: true, c: true })).toEqual(["b"]);
    expect(hiddenSelected([], scene, { b: true })).toEqual([]);
  });
});

describe("Excalidraw hit filter patches", () => {
  const dist = path.join(__dirname, "../node_modules/@excalidraw/excalidraw/dist");
  for (const name of ["dev", "prod"] as const) {
    it(`filters getElementsAtPosition in the ${name} index`, () => {
      const code = readFileSync(path.join(dist, name, "index.js"), "utf8");
      const out: string | null = patchHitTest(code);
      expect(out).not.toBeNull();
      expect(out!.match(/!globalThis\.__mydrawHitFilter\?\.\(\w+\)&&this\.hitElement\(/g)).toHaveLength(1);
      expect(out!.replace(/!globalThis\.__mydrawHitFilter\?\.\(\w+\)&&/, "")).toBe(code);
    });
  }
  for (const [name, file] of [
    ["dev", "dev/chunk-4FTI6OG3.js"],
    ["prod", "prod/chunk-K2UTITRG.js"],
  ] as const) {
    it(`filters the marquee in the ${name} chunk (after the renderer patch)`, () => {
      const code = patchRenderers(patchTextOutline(patchPanelPin(readFileSync(path.join(dist, file), "utf8"))));
      const out: string | null = patchMarqueeFilter(code);
      expect(out).not.toBeNull();
      expect(out!.match(/return !globalThis\.__mydrawHitFilter\?\.\(\w+\)&&\s*\w+\.locked/g)).toHaveLength(1);
    });
  }
  it("returns null when the anchors are missing", () => {
    expect(patchHitTest("x")).toBeNull();
    expect(patchMarqueeFilter("x")).toBeNull();
  });
});

describe("Excalidraw pinned-drag patches", () => {
  const dist = path.join(__dirname, "../node_modules/@excalidraw/excalidraw/dist");
  for (const [name, file] of [
    ["dev", "dev/chunk-4FTI6OG3.js"],
    ["prod", "prod/chunk-K2UTITRG.js"],
  ] as const) {
    it(`filters dragSelectedElements in the ${name} chunk`, () => {
      const code = readFileSync(path.join(dist, file), "utf8");
      const out: string | null = patchPinDrag(code);
      expect(out).not.toBeNull();
      expect(out!.match(/(\w+)=globalThis\.__mydrawDragFilter\?\.\(\1\)\?\?\1;if\(!\1\.length\)return;\s*if\s*\(\s*\1\.length\s*===\s*1/g)).toHaveLength(1);
    });
  }
  for (const name of ["dev", "prod"] as const) {
    it(`filters the arrow-key nudge in the ${name} index (after the hit patch)`, () => {
      const code = patchHitTest(readFileSync(path.join(dist, name, "index.js"), "utf8"));
      const out: string | null = patchPinNudge(code);
      expect(out).not.toBeNull();
      expect(out!.match(/(\w+)=globalThis\.__mydrawDragFilter\?\.\(\1\)\?\?\1;\s*(?:let|const)\s+\w+\s*=\s*this\.getEffectiveGridSize\(\)/g)).toHaveLength(1);
    });
  }
  it("returns null when the anchors are missing", () => {
    expect(patchPinDrag("x")).toBeNull();
    expect(patchPinNudge("x")).toBeNull();
  });
});

describe("Excalidraw opacity default patch", () => {
  const dist = path.join(__dirname, "../node_modules/@excalidraw/excalidraw/dist");
  for (const name of ["dev", "prod"] as const) {
    it(`keeps currentItemOpacity while something is selected in the ${name} index`, () => {
      const code = patchPinNudge(patchHitTest(readFileSync(path.join(dist, name, "index.js"), "utf8")));
      const out: string | null = patchOpacityDefault(code);
      expect(out).not.toBeNull();
      expect(out!.match(/currentItemOpacity:\((\w+)\.editingTextElement\|\|Object\.keys\(\1\.selectedElementIds\|\|\{\}\)\.length\)\?\1\.currentItemOpacity:\w+\}/g)).toHaveLength(1);
    });
  }
  it("behaves as described", () => {
    const out = patchOpacityDefault("f=(o,t)=>({appState:{...o,currentItemOpacity:t}})")!;
    // eslint-disable-next-line no-new-func
    const f = new Function(`let f;${out};return f;`)();
    expect(f({ currentItemOpacity: 100, selectedElementIds: { a: true } }, 40).appState.currentItemOpacity).toBe(100);
    expect(f({ currentItemOpacity: 100, selectedElementIds: {}, editingTextElement: { id: "t" } }, 40).appState.currentItemOpacity).toBe(100);
    expect(f({ currentItemOpacity: 100, selectedElementIds: {} }, 40).appState.currentItemOpacity).toBe(40);
    expect(patchOpacityDefault("x")).toBeNull();
  });
});

describe("Excalidraw Arrange label patch", () => {
  const dist = path.join(__dirname, "../node_modules/@excalidraw/excalidraw/dist");
  for (const name of ["dev", "prod"] as const) {
    it(`titles the z-order section "Arrange" in the ${name} index`, () => {
      const out = patchArrangeLabel(readFileSync(path.join(dist, name, "index.js"), "utf8"));
      expect(out).not.toBeNull();
      expect(out!).not.toContain('"labels.layers"');
      expect(out!.match(/"legend",\s*\{\s*children:\s*"Arrange"/g)).toHaveLength(1);
    });
  }
  it("returns null when the legend is missing", () => {
    expect(patchArrangeLabel("x")).toBeNull();
  });
});
