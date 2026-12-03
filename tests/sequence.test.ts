import { describe, expect, it } from "vitest";
import type { Flow } from "../shared/flows";
import { activationsOf, flowToSequence, sequenceLayout, type Message } from "../shared/sequence";
import type { TraceGraph } from "../shared/trace";

const graph = (): TraceGraph => ({
  nodes: new Map(
    [
      ["web", "Web"],
      ["api", "API"],
      ["db", "Database"],
      ["cache", "Cache"],
    ].map(([id, label]) => [id, { id, label, zone: null, isZone: false }]),
  ),
  arrows: [
    { id: "a1", from: "web", to: "api", both: false, label: "GET /order" },
    { id: "a2", from: "api", to: "db", both: false },
    { id: "a3", from: "db", to: "api", both: false },
    { id: "a4", from: "api", to: "cache", both: false },
  ],
  kinds: [],
});

const flows: Flow[] = [
  {
    id: "flow-order",
    name: "Order",
    steps: [
      { caption: "", ids: ["a1"], camera: "fit" },
      { caption: "Look up", ids: ["api", "db"], camera: "fit", sub: "flow-db" },
      { caption: "Rows", ids: ["a3"], camera: "fit" },
      { caption: "Render", ids: ["web"], camera: "fit" },
      { caption: "Done", ids: [], camera: "keep" },
    ],
  },
  { id: "flow-db", name: "Query details", steps: [{ caption: "Check cache", ids: ["a4"], camera: "fit" }] },
];

describe("flowToSequence", () => {
  const seq = flowToSequence(flows, "flow-order", graph());

  it("makes a lifeline per participant in order of first appearance", () => {
    expect(seq.participants.map((p) => p.id)).toEqual(["web", "api", "db", "cache"]);
    expect(seq.participants[2].label).toBe("Database");
  });

  it("makes one message per step (sub-flow inline), direction from the arrow", () => {
    expect(seq.messages.map((m) => [m.from, m.to, m.label])).toEqual([
      ["web", "api", "GET /order"],
      ["api", "db", "Look up"],
      ["api", "cache", "Check cache"],
      ["db", "api", "Rows"],
      ["api", "web", "Render"],
      [null, null, "Done"],
    ]);
    expect(seq.messages[1].arrow).toBe("a2");
    expect(seq.messages[2]).toMatchObject({ flowId: "flow-db", depth: 1 });
  });

  it("boxes the sub-flow's messages", () => {
    expect(seq.groups).toEqual([{ flowId: "flow-db", name: "Query details", depth: 1, first: 2, last: 2 }]);
  });

  it("marks a message straight back as a reply", () => {
    const s = flowToSequence([{ id: "f", name: "f", steps: [{ caption: "", ids: ["a2"], camera: "fit" }, { caption: "", ids: ["a3"], camera: "fit" }] }], "f", graph());
    expect(s.messages[1].reply).toBe(true);
  });

  it("a one-node first step is a message to itself", () => {
    const s = flowToSequence([{ id: "f", name: "f", steps: [{ caption: "Start", ids: ["web"], camera: "fit" }] }], "f", graph());
    expect(s.messages[0]).toMatchObject({ from: "web", to: "web" });
  });

  it("throws for an unknown flow", () => {
    expect(() => flowToSequence(flows, "nope", graph())).toThrow(/no flow/);
  });
});

describe("activationsOf", () => {
  it("keeps a bar while the participant keeps taking part", () => {
    const m = (from: string, to: string): Message => ({ from, to, label: "", flowId: "f", step: 0, depth: 0 });
    expect(activationsOf([m("a", "b"), m("b", "c"), m("c", "b"), m("a", "d")])).toEqual([
      { participant: "b", first: 0, last: 2 },
      { participant: "c", first: 1, last: 2 },
      { participant: "d", first: 3, last: 3 },
    ]);
  });
});

describe("sequenceLayout", () => {
  const seq = flowToSequence(flows, "flow-order", graph());
  const L = sequenceLayout(seq, { head: (p) => ({ width: 20 + p.label.length * 8, height: 40 }), label: (t) => t.length * 8 });

  it("puts lifelines left to right, far enough apart for each label", () => {
    const xs = L.lifelines.map((l) => l.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    // "GET /order" = 80 px + 2 x 24 padding between web and api.
    expect(xs[1] - xs[0]).toBeGreaterThanOrEqual(128);
  });

  it("gives one row per message, top to bottom, inside the lifelines", () => {
    expect(L.rows).toHaveLength(seq.messages.length);
    for (let i = 1; i < L.rows.length; i++) expect(L.rows[i].y).toBeGreaterThan(L.rows[i - 1].y);
    expect(L.lifelines[0].y2).toBeGreaterThan(L.rows.at(-1)!.y);
    expect(L.rows.at(-1)!.note).toBe(true);
  });

  it("draws the sub-flow box around its row", () => {
    const g = L.groups[0];
    const r = L.rows[2];
    expect(g.y).toBeLessThan(r.y);
    expect(g.y + g.height).toBeGreaterThan(r.y);
    expect(g.x).toBeLessThan(Math.min(r.x1, r.x2));
    expect(g.x + g.width).toBeGreaterThan(Math.max(r.x1, r.x2));
  });

  it("fits everything in its size", () => {
    for (const h of L.heads) expect(h.x + h.width).toBeLessThanOrEqual(L.width);
    expect(L.height).toBeGreaterThan(L.lifelines[0].y2);
  });
});
