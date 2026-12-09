import { describe, expect, it } from "vitest";
import { normalizeSpec } from "../shared/diagram";
import { applyTypePreset, cardinalityHeads, classifyFeel, classifyRequest, dateKey, depthsOf, DIAGRAM_TYPES, isInfraType, rootsOf, TYPE_PRESETS, typeGuideLines, withoutPreset } from "../shared/diagramTypes";
import { designCheck, type DesignEl } from "../shared/designCheck";
import { resolveColor } from "../shared/palettes";
import { ALGORITHMS } from "../shared/diagram";

describe("diagram types", () => {
  it("every preset names valid hues and algorithms", () => {
    for (const t of DIAGRAM_TYPES) {
      const p = TYPE_PRESETS[t];
      expect(resolveColor(`${p.accent}-500`), t).toBeTruthy();
      if (p.algorithm) expect(ALGORITHMS, t).toContain(p.algorithm);
      // Only architecture / network turn labels into product icons.
      expect(p.autoIcons !== false, t).toBe(!!p.infra);
    }
    expect(typeGuideLines()).toHaveLength(DIAGRAM_TYPES.length);
  });

  it("guesses the type from a request's words", () => {
    expect(classifyRequest("Draw an org chart: the CEO, two VPs and their teams")?.type).toBe("hierarchy");
    expect(classifyRequest("brainstorm ideas for our team offsite")?.type).toBe("mindmap");
    expect(classifyRequest("show the OAuth handshake between browser, app and IdP")?.type).toBe("sequence");
    expect(classifyRequest("state machine for a support ticket")?.type).toBe("state");
    expect(classifyRequest("ER diagram for a blog: users, posts, comments")?.type).toBe("erd");
    expect(classifyRequest("product roadmap with Q1-Q4 milestones")?.type).toBe("timeline");
    expect(classifyRequest("our AWS architecture with an ALB, ECS and RDS")?.type).toBe("architecture");
    expect(classifyRequest("homelab network with VLANs and a firewall")?.type).toBe("network");
    expect(classifyRequest("the swimlane process for onboarding: HR, IT and the manager")?.type).toBe("process");
    expect(classifyRequest("a decision tree for whether to approve a refund")?.type).toBe("flowchart");
    expect(classifyRequest("the DevOps feedback loop")?.type).toBe("cycle");
    expect(classifyRequest("our CRM and its integrations")?.type).toBe("hub");
    expect(classifyRequest("make it nicer")).toBeNull();
    // A specific type beats a passing architecture word.
    expect(classifyRequest("database schema with users and orders tables")?.type).toBe("erd");
  });

  it("fills in what the type decides and leaves explicit fields alone", () => {
    const spec = normalizeSpec({ type: "hierarchy", direction: "right", nodes: [{ id: "a" }, { id: "b" }, { id: "c", fill: "#ffffff" }], edges: [{ from: "a", to: "b" }, { from: "a", to: "c" }] });
    const { spec: out, trace } = applyTypePreset(spec);
    expect(out.algorithm).toBe("orgchart");
    expect(out.direction).toBe("right"); // the caller's
    expect(out.legend).toBe(false);
    expect(out.nodes.find((n) => n.id === "c")!.fill).toBe("#ffffff");
    expect(out.nodes.find((n) => n.id === "a")!.emphasis).toBe("primary");
    // Depth palette: the root darker than its reports.
    expect(out.nodes[0].fill).not.toBe(out.nodes[1].fill);
    const back = withoutPreset(out, trace);
    expect(back.algorithm).toBeUndefined();
    expect(back.direction).toBe("right");
    expect(back.nodes[0].fill).toBeUndefined();
    expect(back.nodes[2].fill).toBe("#ffffff");
  });

  it("leaves a spec without a type as it is", () => {
    const spec = normalizeSpec({ nodes: [{ id: "a" }] });
    expect(applyTypePreset(spec).spec).toBe(spec);
  });

  it("gives flowcharts decision diamonds and start/end ovals", () => {
    const spec = normalizeSpec({ type: "flowchart", nodes: [{ id: "s", label: "Start" }, { id: "q", label: "Valid input?" }, { id: "e", label: "End" }], edges: [{ from: "s", to: "q" }, { from: "q", to: "e", label: "yes" }] });
    const out = applyTypePreset(spec).spec;
    expect(out.nodes.map((n) => n.shape)).toEqual(["ellipse", "diamond", "ellipse"]);
  });

  it("gives state machines start / end markers", () => {
    const spec = normalizeSpec({ type: "state", nodes: [{ id: "i", label: "start" }, { id: "a", label: "Open" }, { id: "f", label: "end" }], edges: [{ from: "i", to: "a" }, { from: "a", to: "f" }, { from: "a", to: "a", label: "edit" }] });
    expect(applyTypePreset(spec).spec.nodes.map((n) => n.shape)).toEqual(["start", undefined, "end"]);
  });

  it("colours mind map branches apart, children like their branch, and lines too", () => {
    const spec = normalizeSpec({
      type: "mindmap",
      nodes: [{ id: "c" }, { id: "a" }, { id: "a1" }, { id: "b" }, { id: "b1" }],
      edges: [{ from: "c", to: "a" }, { from: "a", to: "a1" }, { from: "c", to: "b" }, { from: "b", to: "b1" }],
    });
    const out = applyTypePreset(spec).spec;
    const col = (id: string) => out.nodes.find((n) => n.id === id)!.color;
    expect(col("a")).not.toBe(col("b"));
    expect(out.edges!.find((e) => e.to === "a1")!.color).toBe(col("a1"));
    expect(out.edges!.every((e) => e.arrow === "none")).toBe(true);
    expect(out.nodes[0].fontSize).toBeGreaterThan(out.nodes[1].fontSize!);
  });

  it("turns cardinality into crow's feet", () => {
    expect(cardinalityHeads("1-n")).toEqual({ tail: "crowfoot_one", head: "crowfoot_many" });
    expect(cardinalityHeads("1..*:0..1")).toEqual({ tail: "crowfoot_one_or_many", head: "crowfoot_one" });
    expect(cardinalityHeads("lots")).toBeNull();
    const spec = normalizeSpec({ type: "erd", nodes: [{ id: "u", fields: ["id PK"] }, { id: "o", fields: [{ name: "user_id", key: "FK" }] }], edges: [{ from: "u", to: "o", cardinality: "1-n" }] });
    expect(spec.nodes[1].fields).toEqual(["user_id FK"]);
    const e = applyTypePreset(spec).spec.edges![0];
    expect([e.tail, e.head]).toEqual(["crowfoot_one", "crowfoot_many"]);
    expect(() => normalizeSpec({ nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b", cardinality: "many" }] })).toThrow(/cardinality/);
  });

  it("sorts timeline events by date", () => {
    expect(dateKey("Q3 2025")! < dateKey("2025-Q4")!).toBe(true);
    expect(dateKey(2024)! < dateKey("2025-01-01")!).toBe(true);
    expect(dateKey("soon")).toBeNull();
    const spec = normalizeSpec({ type: "timeline", nodes: [{ id: "b", data: { date: "2025-06" } }, { id: "a", data: { date: "2024" } }] });
    expect(applyTypePreset(spec).spec.nodes.map((n) => n.id)).toEqual(["a", "b"]);
  });

  it("finds roots and depths", () => {
    const spec = normalizeSpec({ nodes: [{ id: "r" }, { id: "x" }, { id: "y" }, { id: "z" }], edges: [{ from: "r", to: "x" }, { from: "x", to: "y" }, { from: "z", to: "r" }] });
    expect(rootsOf(spec)).toEqual(["z"]);
    expect(depthsOf(spec).depth.get("y")).toBe(3);
  });

  it("validates type, palette and accent", () => {
    expect(() => normalizeSpec({ type: "pie", nodes: [{ id: "a" }] })).toThrow(/type/);
    expect(() => normalizeSpec({ accent: "#ff0000", nodes: [{ id: "a" }] })).toThrow(/accent/);
    expect(normalizeSpec({ type: "mindmap", palette: "mono", accent: "teal", nodes: [{ id: "a" }] })).toMatchObject({ type: "mindmap", palette: "mono", accent: "teal" });
  });

  it("design rules that expect an architecture diagram skip other types", () => {
    expect(isInfraType(undefined)).toBe(true);
    expect(isInfraType("mindmap")).toBe(false);
    // Five plain nodes in one fill, many same arrows: "plain" and "hierarchy" for architecture only.
    const els: DesignEl[] = [];
    for (let i = 0; i < 8; i++) {
      els.push({ id: `n${i}`, type: "rectangle", x: i * 200, y: 0, width: 120, height: 60, backgroundColor: "#ffffff", boundElements: [{ id: `t${i}`, type: "text" }] } as DesignEl);
      els.push({ id: `t${i}`, type: "text", x: i * 200, y: 20, width: 50, height: 20, text: `n${i}`, fontSize: 16, containerId: `n${i}`, strokeColor: "#1e1e1e" } as DesignEl);
      els.push({ id: `a${i}`, type: "arrow", x: 0, y: 0, width: 1, height: 1, strokeWidth: 2, strokeColor: "#1e1e1e" } as DesignEl);
    }
    const rules = (type?: string) => designCheck(els, { type }).issues.map((i) => i.rule);
    expect(rules("architecture")).toEqual(expect.arrayContaining(["design-plain", "design-hierarchy"]));
    expect(rules("flowchart")).not.toContain("design-plain");
    expect(rules("flowchart")).not.toContain("design-hierarchy");
    expect(rules("mindmap")).not.toContain("design-title");
  });
});

describe("classifyFeel", () => {
  it("reads the style family from the words", () => {
    expect(classifyFeel("a whiteboard view on grid paper")?.feel).toBe("whiteboard");
    expect(classifyFeel("WAN topology with MPLS circuits")?.feel).toBe("netmap");
    expect(classifyFeel("hand-drawn explainer of the payloads")?.feel).toBe("handdrawn");
    expect(classifyFeel("formal reference architecture for the docs")?.feel).toBe("blueprint");
    expect(classifyFeel("a slide for the board")?.feel).toBe("showcase");
    expect(classifyFeel("our services")).toBeNull();
  });
});
