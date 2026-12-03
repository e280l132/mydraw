import { describe, expect, it } from "vitest";
import { actionOf, describeAction, drawioLinkOf, linkProblem, nextState, normalizeAction, parseAction, resolveTarget, ruleSetsOf, withRuleSet } from "../shared/actions";

describe("normalizeAction", () => {
  it("keeps valid actions, defaults the mode of layer / rules", () => {
    expect(normalizeAction({ kind: "page", target: " f1 " })).toEqual({ kind: "page", target: "f1" });
    expect(normalizeAction({ kind: "layer", target: "L1" })).toEqual({ kind: "layer", target: "L1", mode: "toggle" });
    expect(normalizeAction({ kind: "rules", target: "status", mode: "show" })).toEqual({ kind: "rules", target: "status", mode: "show" });
    expect(normalizeAction({ kind: "flow", target: "f", mode: "hide" })).toEqual({ kind: "flow", target: "f" });
    expect(normalizeAction('{"kind":"link","target":"https://example.com"}')).toEqual({ kind: "link", target: "https://example.com" });
  });

  it("drops anything else", () => {
    expect(normalizeAction(null)).toBeNull();
    expect(normalizeAction("nope")).toBeNull();
    expect(normalizeAction({ kind: "jump", target: "x" })).toBeNull();
    expect(normalizeAction({ kind: "page", target: "  " })).toBeNull();
    expect(normalizeAction({ kind: "link", target: "javascript:alert(1)" })).toBeNull();
    expect(actionOf({ mydrawAction: { kind: "flow", target: "a" } })).toEqual({ kind: "flow", target: "a" });
    expect(actionOf(null)).toBeNull();
  });
});

describe("parseAction", () => {
  it("reads kind:target[:mode] text and objects", () => {
    expect(parseAction("page:Overview")).toEqual({ kind: "page", target: "Overview" });
    expect(parseAction("layer: Physical : hide")).toEqual({ kind: "layer", target: "Physical", mode: "hide" });
    expect(parseAction("link:https://a.b/c?d=1:2")).toEqual({ kind: "link", target: "https://a.b/c?d=1:2" });
    expect(parseAction({ kind: "rules", target: "status view" })).toEqual({ kind: "rules", target: "status view", mode: "toggle" });
    expect(parseAction(null)).toBeNull();
    expect(parseAction("none")).toBeNull();
  });

  it("explains bad input", () => {
    expect(() => parseAction("go:somewhere")).toThrow(/kind:target/);
    expect(() => parseAction({ kind: "page" })).toThrow(/target/);
    expect(() => parseAction({ kind: "layer", target: "x", mode: "flip" })).toThrow(/mode/);
    expect(() => parseAction({ kind: "link", target: "ftp://x" })).toThrow(/http/);
  });
});

describe("helpers", () => {
  it("checks links", () => {
    expect(linkProblem("https://example.com")).toBeNull();
    expect(linkProblem("../net/core.excalidraw")).toBeNull();
    expect(linkProblem("notes.txt")).toMatch(/excalidraw/);
  });

  it("resolves targets by id, then name", () => {
    const list = [
      { id: "a", name: "Overview" },
      { id: "b", name: "a" },
    ];
    expect(resolveTarget(list, "a")?.id).toBe("a");
    expect(resolveTarget(list, "overview")?.id).toBe("a");
    expect(resolveTarget(list, "zzz")).toBeUndefined();
  });

  it("switches states and rule sets", () => {
    expect(nextState(true, "toggle")).toBe(false);
    expect(nextState(true, undefined)).toBe(false);
    expect(nextState(false, "show")).toBe(true);
    expect(nextState(true, "hide")).toBe(false);
    const rules = [
      { id: "1", set: "Status", enabled: false },
      { id: "2", set: "Status", enabled: true },
      { id: "3", set: "Owners", enabled: false },
      { id: "4", enabled: true },
    ];
    expect(ruleSetsOf(rules)).toEqual([
      { name: "Status", on: true },
      { name: "Owners", on: false },
    ]);
    expect(withRuleSet(rules, "status", false).map((r) => r.enabled)).toEqual([false, false, false, true]);
  });

  it("describes actions", () => {
    expect(describeAction({ kind: "page", target: "f1" }, "Overview")).toBe("Go to page “Overview”");
    expect(describeAction({ kind: "layer", target: "L", mode: "hide" }, "Physical")).toBe("Hide layer “Physical”");
    expect(describeAction({ kind: "link", target: "https://x.y" })).toBe("Open https://x.y");
  });

  it("writes draw.io links where draw.io has them", () => {
    const page = (t: string) => (t === "f1" ? "page-2" : null);
    const layer = (t: string) => (t === "L1" ? "mydraw-layer-L1" : null);
    expect(drawioLinkOf({ kind: "page", target: "f1" }, page, layer)).toBe("data:page/id,page-2");
    expect(drawioLinkOf({ kind: "layer", target: "L1", mode: "hide" }, page, layer)).toBe('data:action/json,{"actions":[{"hide":{"cells":["mydraw-layer-L1"]}}]}');
    expect(drawioLinkOf({ kind: "link", target: "https://x.y" }, page, layer)).toBe("https://x.y");
    expect(drawioLinkOf({ kind: "link", target: "a.excalidraw" }, page, layer)).toBeNull();
    expect(drawioLinkOf({ kind: "flow", target: "x" }, page, layer)).toBeNull();
  });
});

describe("draw.io round trip", () => {
  it("writes page / layer links and keeps every action as an attribute", async () => {
    const { toDrawio } = await import("../shared/drawioWriter");
    const { readDrawio } = await import("../shared/drawioReader");
    const rect = (id: string, action: unknown, extra: Record<string, unknown> = {}) => ({
      id, type: "rectangle", x: 0, y: 0, width: 100, height: 60, strokeColor: "#000000", backgroundColor: "transparent", strokeWidth: 2, strokeStyle: "solid", customData: { mydrawAction: action }, ...extra,
    });
    const frame = { id: "f2", type: "frame", x: 0, y: 200, width: 300, height: 200, name: "Detail", customData: null };
    const { xml } = toDrawio(
      [
        { name: "Overview", elements: [rect("a", { kind: "page", target: "f2" }), rect("b", { kind: "layer", target: "net", mode: "hide" }), rect("c", { kind: "flow", target: "fl1" }), rect("d", { kind: "link", target: "https://example.com" })] as never },
        { name: "Detail", elements: [frame] as never },
      ],
      {},
      { layers: [{ id: "default", name: "Layer 1", visible: true, locked: false }, { id: "net", name: "Network", visible: true, locked: false }] as never },
    );
    expect(xml).toContain('link="data:page/id,page-2"');
    expect(xml).toContain("data:action/json,{&quot;actions&quot;:[{&quot;hide&quot;:{&quot;cells&quot;:[&quot;mydraw-layer-net&quot;]}}]}");
    expect(xml).toContain('link="https://example.com"');
    const shapes = new Map((await readDrawio(xml)).pages[0].shapes.map((s) => [s.id, s]));
    expect(normalizeAction(shapes.get("a")!.data.mydrawAction)).toEqual({ kind: "page", target: "f2" });
    expect(normalizeAction(shapes.get("c")!.data.mydrawAction)).toEqual({ kind: "flow", target: "fl1" });
    expect(shapes.get("a")!.link).toBeUndefined();
    expect(shapes.get("d")!.link).toBeUndefined();
  });
});
