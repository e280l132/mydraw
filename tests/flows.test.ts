import { describe, expect, it } from "vitest";
import type { SceneEl } from "../shared/sceneGraph";
import { boundsOf, findFlow, flowFromStepBadges, flowFromTrace, flowSequence, flowSummary, newFlowId, normalizeFlows, stepView, upsertFlow, type Flow } from "../shared/flows";
import { pathsBetween, pathResult, trace, traceGraphOf } from "../shared/trace";
import { dataBlockOf, dataFromFile, emptyMeta, readMeta, withMeta } from "../shared/drawingMeta";

const shape = (id: string, label: string, x = 0, extra: Partial<SceneEl> = {}): SceneEl[] => [
  { id, type: "rectangle", x, y: 0, width: 100, height: 50, boundElements: [{ id: `${id}-t`, type: "text" }], ...extra },
  { id: `${id}-t`, type: "text", text: label, containerId: id, x, y: 10, width: 50, height: 20 },
];
const arrow = (id: string, from: string, to: string, extra: Partial<SceneEl> = {}): SceneEl => ({
  id,
  type: "arrow",
  x: 0,
  y: 25,
  width: 100,
  height: 0,
  startBinding: { elementId: from },
  endBinding: { elementId: to },
  startArrowhead: null,
  endArrowhead: "arrow",
  ...extra,
});

/** A -> B -> C, plus a free note. */
function scene(): SceneEl[] {
  return [...shape("A", "Web", 0), ...shape("B", "API", 200), ...shape("C", "DB", 400), arrow("ab", "A", "B"), arrow("bc", "B", "C", { text: undefined }), { id: "note", type: "text", text: "note", x: 0, y: 300, width: 40, height: 20 }];
}

const flow = (steps: Flow["steps"]): Flow => ({ id: "f", name: "F", steps });

describe("normalizeFlows", () => {
  it("keeps valid flows, fixes ids and drops bad sub-flows", () => {
    const out = normalizeFlows([
      { name: "Login", steps: [{ caption: "one", ids: ["A", "A", 3], sub: "flow-detail" }, "junk"] },
      { id: "flow-detail", name: "Detail", steps: [{ ids: ["B"], camera: "keep", sub: "flow-detail" }] },
      { id: "flow-detail", name: "Dup id", steps: [] },
      null,
      { steps: [{ ids: [], sub: "nope" }] },
    ]);
    expect(out.map((f) => f.id)).toEqual(["flow-login", "flow-detail", "flow-dup-id", "flow-flow"]);
    expect(out[0].steps).toEqual([{ caption: "one", ids: ["A"], camera: "fit", sub: "flow-detail" }]);
    // A flow can't open itself; a missing sub-flow is dropped.
    expect(out[1].steps[0]).toEqual({ caption: "", ids: ["B"], camera: "keep" });
    expect(out[3].steps[0].sub).toBeUndefined();
    expect(out[3].name).toBe("Flow");
    expect(normalizeFlows("x")).toEqual([]);
  });

  it("finds, names and upserts flows", () => {
    expect(newFlowId("Log in!", ["flow-log-in"])).toBe("flow-log-in-2");
    const one = upsertFlow([], { name: "Checkout", steps: [{ caption: "a", ids: ["A"], camera: "fit" }] });
    expect(one.flow.id).toBe("flow-checkout");
    expect(findFlow(one.flows, "checkout")?.id).toBe("flow-checkout");
    const two = upsertFlow(one.flows, { name: "Checkout", steps: [] });
    expect(two.flows).toHaveLength(1);
    expect(two.flows[0].steps).toEqual([]);
    expect(upsertFlow(two.flows, { name: "Other", steps: [] }).flows).toHaveLength(2);
  });
});

describe("stepView", () => {
  it("lights the step, the arrows between its nodes and their labels; dims the rest", () => {
    const els = scene();
    const v = stepView(flow([{ caption: "", ids: ["A", "B", "gone"], camera: "fit" }]), 0, els);
    expect(v.highlighted).toEqual(["A", "B"]);
    expect(v.missing).toEqual(["gone"]);
    expect(v.arrows).toEqual(["ab"]);
    expect([...v.lit].sort()).toEqual(["A", "A-t", "B", "B-t", "ab"]);
    expect([...v.dim].sort()).toEqual(["C", "C-t", "bc", "note"]);
    expect(v.camera).toEqual({ x: 0, y: 0, width: 300, height: 50 });
  });

  it("keeps the camera and lights zone contents", () => {
    const els: SceneEl[] = [
      { id: "z", type: "rectangle", x: 0, y: 0, width: 500, height: 200, customData: { mydrawZone: true }, groupIds: ["gz"] },
      { id: "zt", type: "text", text: "VPC", groupIds: ["gz"], customData: { mydrawZoneTitle: "z" } },
      ...shape("A", "Web", 0, { customData: { mydrawZoneId: "z" } }),
      ...shape("B", "API", 200),
      arrow("ab", "A", "B"),
    ];
    const v = stepView(flow([{ caption: "", ids: ["z"], camera: "keep" }]), 0, els);
    expect(v.camera).toBeNull();
    expect(v.nodes).toEqual(["z"]);
    expect([...v.lit].sort()).toEqual(["A", "A-t", "z", "zt"]);
  });

  it("bounds arrows by their points", () => {
    expect(boundsOf([{ id: "a", type: "arrow", x: 10, y: 10, points: [[0, 0], [-10, 40]] } as never])).toEqual({ x: 0, y: 10, width: 10, height: 40 });
    expect(boundsOf([])).toBeNull();
  });
});

describe("flowSequence", () => {
  it("plays sub-flows after their step, without cycles", () => {
    const flows = normalizeFlows([
      { id: "main", name: "Main", steps: [{ caption: "1", ids: [], sub: "sub" }, { caption: "2", ids: [] }] },
      { id: "sub", name: "Sub", steps: [{ caption: "1a", ids: [], sub: "main" }, { caption: "1b", ids: [] }] },
    ]);
    expect(flowSequence(flows, "main").map((s) => `${s.step.caption}@${s.depth}`)).toEqual(["1@0", "1a@1", "1b@1", "2@0"]);
    expect(flowSequence(flows, "nope")).toEqual([]);
  });
});

describe("flowFromTrace", () => {
  it("makes one step per depth of a dependency trace", () => {
    const g = traceGraphOf(scene());
    const f = flowFromTrace("Trace", g, trace(g, "A"));
    expect(f.steps.map((s) => s.caption)).toEqual(["Start: Web", "Downstream 1: API", "Downstream 2: DB"]);
    expect(f.steps[1].ids).toEqual(["A", "B", "ab"]);
  });

  it("makes one step per hop of a path", () => {
    const g = traceGraphOf(scene());
    const paths = pathsBetween(g, "A", "C");
    const f = flowFromTrace("Path", g, pathResult(g, paths, "A"), paths);
    expect(f.steps.map((s) => s.caption)).toEqual(["Start: Web", "Web → API", "API → DB"]);
    expect(f.steps[2].ids).toEqual(["B", "C", "bc"]);
  });
});

describe("flowFromStepBadges", () => {
  it("turns numbered steps into a flow", () => {
    const els = [
      ...scene(),
      { id: "s2", type: "ellipse", customData: { mydrawStep: 2, mydrawStepOf: "bc" } },
      { id: "s1", type: "ellipse", customData: { mydrawStep: 1, mydrawStepOf: "ab" } },
    ];
    const f = flowFromStepBadges(els, "Steps", ["User opens the page"])!;
    expect(f.steps.map((s) => s.caption)).toEqual(["1. User opens the page", "2. API → DB"]);
    expect(f.steps[0].ids).toEqual(["A", "B", "ab"]);
    expect(flowFromStepBadges(scene())).toBeNull();
  });
});

describe("flows in the file", () => {
  it("round-trips through the mydrawData block", () => {
    const meta = { ...emptyMeta(), flows: normalizeFlows([{ name: "Login", steps: [{ caption: "go", ids: ["A"] }] }]) };
    expect(dataBlockOf(meta)).toEqual({ flows: meta.flows });
    const text = withMeta('{"type":"excalidraw","elements":[]}', meta);
    expect(readMeta(text).flows).toEqual(meta.flows);
    expect(dataFromFile({})).toEqual({});
  });

  it("summarises a flow for the MCP", () => {
    const s = flowSummary(flow([{ caption: "x", ids: ["A", "gone"], camera: "keep" }]), scene());
    expect(s.steps[0]).toEqual({ caption: "x", ids: ["A", "gone"], labels: ["Web", ""], camera: "keep", missing: ["gone"] });
  });
});

describe("flows in the HTML export", () => {
  it("adds a player with one picture per step, escaped and sanitized", async () => {
    const { buildHtml, flowsHtml } = await import("../shared/htmlExport");
    const svg = '<svg viewBox="0 0 10 10"><script>x()</script><rect/></svg>';
    expect(flowsHtml([])).toBe("");
    const html = buildHtml({ title: "T", svg, flows: [{ name: "Log <in>", steps: [{ caption: "a & b", flow: "Log <in>", depth: 0, svg }, { caption: "detail", flow: "Sub", depth: 1, svg }] }] });
    expect(html).toContain('data-play="0"');
    expect(html).toContain("▶ Log &lt;in&gt;");
    expect((html.match(/class="md-step"/g) ?? []).length).toBe(2);
    expect(html).toContain("a &amp; b");
    expect(html).toContain("Log &lt;in&gt; › Sub");
    expect(html).not.toContain("x()");
    expect(html).toContain('id="player-next"');
    // Without flows the page has no player.
    expect(buildHtml({ title: "T", svg })).not.toContain('id="player"');
  });
});
