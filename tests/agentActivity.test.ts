import { describe, expect, it } from "vitest";
import { contains, methodOfTool, stepForActivity, touchedIds, unionBox, unitBoxes, versionsOf, type ActivityEl } from "../shared/agentActivity";

const el = (id: string, over: Partial<ActivityEl> = {}): ActivityEl => ({ id, version: 1, x: 0, y: 0, width: 10, height: 10, groupIds: [], ...over });

describe("touchedIds", () => {
  it("reports new and changed live elements, not unchanged or deleted ones", () => {
    const before = versionsOf([el("a"), el("b"), el("c")]);
    const after = [el("a"), el("b", { version: 2 }), el("c", { version: 3, isDeleted: true }), el("d")];
    expect(touchedIds(before, after)).toEqual(["b", "d"]);
  });

  it("folds a bound label into its container", () => {
    const before = versionsOf([el("box"), el("label", { containerId: "box" })]);
    const after = [el("box"), el("label", { version: 2, containerId: "box" })];
    expect(touchedIds(before, after)).toEqual(["box"]);
  });

  it("keeps a label whose container is gone", () => {
    expect(touchedIds(new Map(), [el("t", { containerId: "gone" })])).toEqual(["t"]);
  });

  it("nothing changed = nothing reported", () => {
    const els = [el("a"), el("b")];
    expect(touchedIds(versionsOf(els), els)).toEqual([]);
  });
});

describe("unitBoxes", () => {
  it("one box per outermost group, one per loose element", () => {
    const scene = [
      el("node", { x: 0, y: 0, width: 40, height: 40, groupIds: ["g"] }),
      el("img", { x: 10, y: 10, width: 20, height: 20, groupIds: ["g"] }),
      el("cap", { x: -5, y: 40, width: 50, height: 12, groupIds: ["g"] }),
      el("loose", { x: 100, y: 100, width: 30, height: 20 }),
    ];
    expect(unitBoxes(["img", "node", "loose", "missing"], scene)).toEqual([
      { x: -5, y: 0, width: 50, height: 52 },
      { x: 100, y: 100, width: 30, height: 20 },
    ]);
  });

  it("normalises negative sizes (old line elements)", () => {
    expect(unitBoxes(["l"], [el("l", { x: 50, y: 50, width: -20, height: -10 })])).toEqual([{ x: 30, y: 40, width: 20, height: 10 }]);
  });

  it("skips deleted elements", () => {
    expect(unitBoxes(["a"], [el("a", { isDeleted: true })])).toEqual([]);
  });
});

describe("boxes", () => {
  it("union and contains", () => {
    const u = unionBox([
      { x: 0, y: 0, width: 10, height: 10 },
      { x: 20, y: 5, width: 10, height: 20 },
    ]);
    expect(u).toEqual({ x: 0, y: 0, width: 30, height: 25 });
    expect(contains({ x: -10, y: -10, width: 100, height: 100 }, u, 5)).toBe(true);
    expect(contains({ x: 0, y: 0, width: 100, height: 100 }, u, 5)).toBe(false);
  });
});

describe("Ask steps", () => {
  it("method of a tool name", () => {
    expect(methodOfTool("mcp__mydraw__add_elements")).toBe("add_elements");
    expect(methodOfTool("mcp__other__add_elements")).toBe("");
  });

  it("changes go to the oldest open step of the same method, else the oldest open mydraw step", () => {
    const steps = [
      { name: "mcp__mydraw__get_scene", done: true },
      { name: "mcp__mydraw__add_elements", failed: "x" },
      { name: "mcp__mydraw__connect" },
      { name: "mcp__mydraw__add_elements" },
    ];
    expect(stepForActivity(steps, "add_elements")).toBe(3);
    expect(stepForActivity(steps, "mermaid_to_scene")).toBe(2);
    expect(stepForActivity([{ name: "mcp__mydraw__add_elements", done: true }], "add_elements")).toBe(-1);
    expect(stepForActivity([{ name: "WebSearch" }], "add_elements")).toBe(-1);
  });
});
