import { describe, expect, it } from "vitest";
import { activityUnits, contains, diffScene, liveIds, MAX_UNITS, mergeChanges, methodOfTool, stepForActivity, toolRuns, unionBox, versionsOf, type ActivityEl } from "../shared/agentActivity";

const el = (id: string, over: Partial<ActivityEl> = {}): ActivityEl => ({ id, version: 1, x: 0, y: 0, width: 10, height: 10, groupIds: [], ...over });

describe("diffScene", () => {
  it("added, changed and deleted; unchanged and already-deleted left out", () => {
    const before = versionsOf([el("a"), el("b"), el("c"), el("gone", { isDeleted: true })]);
    const after = [el("a"), el("b", { version: 2 }), el("c", { version: 3, isDeleted: true }), el("d"), el("gone", { isDeleted: true, version: 5 })];
    expect(diffScene(before, after)).toEqual([
      { id: "b", kind: "changed" },
      { id: "c", kind: "deleted" },
      { id: "d", kind: "added" },
    ]);
  });

  it("a label edit is its shape changing", () => {
    const before = versionsOf([el("box"), el("label", { containerId: "box" })]);
    expect(diffScene(before, [el("box"), el("label", { version: 2, containerId: "box" })])).toEqual([{ id: "box", kind: "changed" }]);
    // A new label on an old shape.
    expect(diffScene(versionsOf([el("box")]), [el("box"), el("label", { containerId: "box" })])).toEqual([{ id: "box", kind: "changed" }]);
  });

  it("a new or deleted shape speaks for its label", () => {
    expect(diffScene(new Map(), [el("box"), el("label", { containerId: "box" })])).toEqual([{ id: "box", kind: "added" }]);
    const before = versionsOf([el("box"), el("label", { containerId: "box" })]);
    expect(diffScene(before, [el("box", { version: 2, isDeleted: true }), el("label", { version: 2, isDeleted: true, containerId: "box" })])).toEqual([{ id: "box", kind: "deleted" }]);
  });

  it("leaves out what the user was working on", () => {
    expect(diffScene(versionsOf([el("a"), el("b")]), [el("a", { version: 2 }), el("b", { version: 2 })], new Set(["a"]))).toEqual([{ id: "b", kind: "changed" }]);
  });

  it("liveIds skips deletions", () => {
    expect(liveIds([{ id: "a", kind: "added" }, { id: "b", kind: "deleted" }, { id: "c", kind: "changed" }])).toEqual(["a", "c"]);
  });
});

describe("activityUnits", () => {
  it("one unit per outermost group, kind of the group", () => {
    const scene = [
      el("node", { x: 0, y: 0, width: 40, height: 40, groupIds: ["g"] }),
      el("img", { x: 10, y: 10, width: 20, height: 20, groupIds: ["g"] }),
      el("cap", { x: -5, y: 40, width: 50, height: 12, groupIds: ["g"] }),
      el("loose", { x: 100, y: 100, width: 30, height: 20 }),
    ];
    expect(
      activityUnits(
        [
          { id: "img", kind: "changed" },
          { id: "node", kind: "added" },
          { id: "loose", kind: "added" },
          { id: "missing", kind: "added" },
        ],
        scene,
      ),
    ).toEqual([
      { kind: "changed", box: { x: -5, y: 0, width: 50, height: 52 } },
      { kind: "added", box: { x: 100, y: 100, width: 30, height: 20 } },
    ]);
  });

  it("a deleted group is drawn around its deleted members", () => {
    const scene = [el("a", { groupIds: ["g"], isDeleted: true }), el("b", { x: 20, groupIds: ["g"], isDeleted: true }), el("c", { x: 500, groupIds: ["g2"] })];
    expect(activityUnits([{ id: "a", kind: "deleted" }, { id: "b", kind: "deleted" }], scene)).toEqual([{ kind: "deleted", box: { x: 0, y: 0, width: 30, height: 10 } }]);
  });

  it("traces a lone arrow or line along its points", () => {
    const arrow = el("ar", { type: "arrow", x: 10, y: 20, width: 100, height: 50, points: [[0, 0], [100, 0], [100, 50]] });
    const [u] = activityUnits([{ id: "ar", kind: "added" }], [arrow]);
    expect(u.path).toEqual([{ x: 10, y: 20 }, { x: 110, y: 20 }, { x: 110, y: 70 }]);
  });

  it("normalises negative sizes (old line elements)", () => {
    expect(activityUnits([{ id: "l", kind: "changed" }], [el("l", { x: 50, y: 50, width: -20, height: -10 })])[0].box).toEqual({ x: 30, y: 40, width: 20, height: 10 });
  });

  it("many units = one area outline with counts", () => {
    const scene = Array.from({ length: MAX_UNITS + 5 }, (_, i) => el(`e${i}`, { x: i * 20 }));
    const changes = scene.map((e, i) => ({ id: e.id, kind: i < 3 ? ("added" as const) : i < 5 ? ("deleted" as const) : ("changed" as const) }));
    const units = activityUnits(changes, scene);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({ kind: "area", box: { x: 0, y: 0, width: (MAX_UNITS + 4) * 20 + 10, height: 10 }, label: `${MAX_UNITS} changed · 3 added · 2 removed` });
  });
});

describe("mergeChanges", () => {
  it("net effect of several commands", () => {
    expect(
      mergeChanges([
        [{ id: "a", kind: "added" }, { id: "b", kind: "changed" }, { id: "c", kind: "deleted" }, { id: "d", kind: "added" }],
        [{ id: "a", kind: "changed" }, { id: "b", kind: "deleted" }, { id: "c", kind: "added" }, { id: "d", kind: "deleted" }],
      ]),
    ).toEqual([
      { id: "a", kind: "added" },
      { id: "b", kind: "deleted" },
      { id: "c", kind: "changed" },
    ]);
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
  it("tool names and the methods they run", () => {
    expect(methodOfTool("mcp__mydraw__add_elements")).toBe("add_elements");
    expect(methodOfTool("mcp__other__add_elements")).toBe("");
    expect(toolRuns("mcp__mydraw__import_diagram", "mermaid_to_scene")).toBe(true);
    expect(toolRuns("mcp__mydraw__import_infra", "build_diagram")).toBe(true);
    expect(toolRuns("mcp__mydraw__add_elements", "build_diagram")).toBe(false);
  });

  it("changes go to the oldest open step that runs the method; none = wait for it", () => {
    const steps = [
      { name: "mcp__mydraw__get_scene", done: true },
      { name: "mcp__mydraw__add_elements", failed: "x" },
      { name: "mcp__mydraw__connect" },
      { name: "mcp__mydraw__add_elements" },
      { name: "mcp__mydraw__import_diagram" },
    ];
    expect(stepForActivity(steps, "add_elements")).toBe(3);
    expect(stepForActivity(steps, "mermaid_to_scene")).toBe(4);
    // Not credited to some other open step (parallel calls).
    expect(stepForActivity(steps, "update_elements")).toBe(-1);
    expect(stepForActivity([{ name: "mcp__mydraw__add_elements", done: true }], "add_elements")).toBe(-1);
  });
});
