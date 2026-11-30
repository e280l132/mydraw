import { describe, expect, it } from "vitest";
import { DOC_IMAGE_TOKEN, buildDiagramDoc, docFromScene, docInputFromScene, hasProse, linkDocImage, mdText, parseDocProse, proseSection } from "../shared/docExport";
import type { SceneEl } from "../shared/sceneGraph";

const text = (id: string, container: string, t: string): SceneEl => ({ id, type: "text", text: t, containerId: container });
const shape = (id: string, label: string, extra: Partial<SceneEl> = {}): SceneEl[] => [
  { id, type: "rectangle", x: 0, y: 0, boundElements: [{ id: `${id}-t`, type: "text" }], ...extra },
  text(`${id}-t`, id, label),
];
const arrow = (id: string, from: string, to: string, extra: Partial<SceneEl> = {}): SceneEl => ({
  id,
  type: "arrow",
  y: 100,
  startBinding: { elementId: from },
  endBinding: { elementId: to },
  endArrowhead: "arrow",
  startArrowhead: null,
  ...extra,
});

/** Zone "VPC" holds web + db; lb outside; two kinds of arrows, two numbered; a steps list. */
function scene(): SceneEl[] {
  return [
    { id: "z", type: "rectangle", x: 0, y: 0, customData: { mydrawZone: true } },
    { id: "zt", type: "text", text: "VPC", customData: { mydrawZoneTitle: "z" } },
    ...shape("lb", "Load *balancer*", { x: 0, y: -200, customData: { mydrawKind: "LB", ip: "10.0.0.1" } }),
    ...shape("web", "Web [1]", { x: 20, y: 20, customData: { mydrawZoneId: "z", hostname: "web-1" } }),
    ...shape("db", "Postgres", { x: 20, y: 300, customData: { mydrawZoneId: "z" } }),
    arrow("a1", "lb", "web", { customData: { mydrawKind: "Traffic" }, boundElements: [{ id: "a1-t", type: "text" }] }),
    text("a1-t", "a1", "https"),
    arrow("a2", "web", "db", { customData: { mydrawKind: "Traffic" } }),
    arrow("a3", "web", "lb", { customData: { mydrawKind: "Management" }, strokeStyle: "dashed" }),
    { id: "b1", type: "ellipse", customData: { mydrawStep: 2, mydrawStepOf: "a2" } },
    { id: "b1t", type: "text", text: "2", customData: { mydrawStep: 2, mydrawStepOf: "a2" } },
    { id: "b0", type: "ellipse", customData: { mydrawStep: 1, mydrawStepOf: "a1" } },
    { id: "s2", type: "text", y: 900, text: "Web reads the database", customData: { mydrawSteps: true } },
    { id: "s1", type: "text", y: 860, text: "User calls the LB", customData: { mydrawSteps: true } },
    { id: "s1b", type: "ellipse", y: 860, customData: { mydrawSteps: true, mydrawStep: 1 } },
  ];
}

describe("docInputFromScene", () => {
  const input = docInputFromScene(scene(), "Shop");
  it("reads arrow kinds and step numbers", () => {
    expect(input.graph.edges.map((e) => [e.from, e.to, e.kind, e.step])).toEqual([
      ["lb", "web", "Traffic", 1],
      ["web", "db", "Traffic", 2],
      ["web", "lb", "Management", undefined],
    ]);
  });
  it("reads the steps list top to bottom, skipping its badges", () => {
    expect(input.steps).toEqual(["User calls the LB", "Web reads the database"]);
  });
});

describe("buildDiagramDoc (template)", () => {
  const md = docFromScene(scene(), "Shop");
  it("has title, image link and counts", () => {
    expect(md.startsWith(`# Shop\n\n![Shop](${DOC_IMAGE_TOKEN})\n\n## Overview\n\nThe diagram has 3 nodes, 1 zone, 3 connections, 2 numbered steps.`)).toBe(true);
  });
  it("lists zones with their nodes and the nodes outside", () => {
    expect(md).toContain("## Zones\n\n### VPC\n\n- Web \\[1\\]\n- Postgres\n\n### Outside any zone\n\n- Load \\*balancer\\* (LB)");
  });
  it("has the inventory table", () => {
    expect(md).toContain("| Name | Kind | Type | Zone | Ip |");
    expect(md).toContain("| Load \\*balancer\\* | LB | rectangle |  | 10.0.0.1 |");
  });
  it("groups connections by kind, numbered steps first", () => {
    expect(md).toContain("## Connections\n\n### Management\n\n- Web \\[1\\] → Load \\*balancer\\* _(dashed)_\n\n### Traffic\n\n- **1.** Load \\*balancer\\* → Web \\[1\\]: https\n- **2.** Web \\[1\\] → Postgres");
  });
  it("lists the steps", () => {
    expect(md).toContain("## Steps\n\n1. User calls the LB\n2. Web reads the database\n");
  });
  it("leaves out prose-only sections", () => {
    for (const h of ["Data flows", "Dependencies", "Single points of failure", "Open questions"]) expect(md).not.toContain(`## ${h}`);
  });
  it("is deterministic", () => {
    expect(docFromScene(scene(), "Shop")).toBe(md);
  });
  it("falls back to numbered arrows without a steps list; no zones section without zones", () => {
    const md2 = docFromScene(scene().filter((e) => !e.customData?.mydrawSteps && e.id !== "z" && e.id !== "zt"), "Shop");
    expect(md2).toContain("## Steps\n\n1. Load \\*balancer\\* → Web \\[1\\]: https\n2. Web \\[1\\] → Postgres");
    expect(md2).not.toContain("## Zones");
  });
  it("refuses a scope with no nodes", () => {
    expect(() => docFromScene([{ id: "r", type: "rectangle" }], "x")).toThrow(/no nodes/);
  });
  it("ungrouped connections when no arrow has a kind", () => {
    const md3 = docFromScene([...shape("a", "A"), ...shape("b", "B", { x: 300 }), arrow("e", "a", "b")], "T");
    expect(md3).toContain("## Connections\n\n- A → B\n");
    expect(md3).not.toContain("## Steps");
  });
});

describe("escaping and links", () => {
  it("escapes Markdown in labels and folds line breaks", () => {
    expect(mdText("a*b_c [x](y) | <b>\nnext")).toBe("a\\*b\\_c \\[x\\](y) \\| &lt;b> next");
  });
  it("links the picture by its real file name", () => {
    expect(linkDocImage(`![x](${DOC_IMAGE_TOKEN})`, "net.svg")).toBe("![x](net.svg)");
    expect(linkDocImage(`![x](${DOC_IMAGE_TOKEN})`, "my net.svg")).toBe("![x](<my net.svg>)");
  });
  it("title is escaped and defaults", () => {
    const input = docInputFromScene(shape("a", "A"), "  ");
    expect(buildDiagramDoc(input)).toMatch(/^# Diagram\n/);
  });
});

describe("Claude's prose", () => {
  const answer = [
    "# Shop architecture",
    "Intro line before any heading.",
    "",
    "## Overview",
    "A small web shop.",
    "## Zones",
    "The VPC holds the app.",
    "## Data flows",
    "Users reach the LB, then web, then **Postgres**.",
    "## Dependencies",
    "- web needs db",
    "## Single points of failure",
    "- Postgres is alone.",
    "## Open questions",
    "- What does the dashed arrow carry?",
    "## Costs",
    "Unknown.",
  ].join("\n");
  const prose = parseDocProse(answer);
  it("sorts sections by heading, keeps unknown ones and the text before the first heading", () => {
    expect(prose.overview).toBe("Intro line before any heading.\n\nA small web shop.");
    expect(prose.zones).toBe("The VPC holds the app.");
    expect(prose.flows).toContain("**Postgres**");
    expect(prose.dependencies).toBe("- web needs db");
    expect(prose.spof).toBe("- Postgres is alone.");
    expect(prose.questions).toBe("- What does the dashed arrow carry?");
    expect(prose.other).toEqual([{ heading: "Costs", body: "Unknown." }]);
  });
  it("maps headings forgivingly", () => {
    expect(proseSection("SPOFs and risks")).toBe("spof");
    expect(proseSection("Questions to clarify")).toBe("questions");
    expect(proseSection("Request path")).toBe("flows");
    expect(proseSection("Components and roles")).toBe("nodes");
    expect(proseSection("Whatever")).toBeNull();
  });
  it("copes with no headings, a fenced answer and empty text", () => {
    expect(parseDocProse("Just a paragraph.").overview).toBe("Just a paragraph.");
    expect(parseDocProse("```markdown\n## Overview\nHi\n```").overview).toBe("Hi");
    expect(hasProse(parseDocProse(""))).toBe(false);
  });
  it("merges prose into the document as written, template counts kept", () => {
    const md = docFromScene(scene(), "Shop", prose);
    expect(md).toContain("## Overview\n\nIntro line before any heading.\n\nA small web shop.\n\nIn numbers: 3 nodes");
    expect(md).toContain("## Zones\n\nThe VPC holds the app.\n\n### VPC");
    expect(md).toContain("## Data flows\n\nUsers reach the LB, then web, then **Postgres**.\n\n## Connections");
    expect(md).toContain("## Single points of failure\n\n- Postgres is alone.");
    expect(md).toContain("## Open questions\n\n- What does the dashed arrow carry?");
    expect(md.trimEnd().endsWith("## Costs\n\nUnknown.")).toBe(true);
    const order = ["## Overview", "## Zones", "## Nodes", "## Data flows", "## Connections", "## Steps", "## Dependencies", "## Single points of failure", "## Open questions", "## Costs"].map((h) => md.indexOf(h));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
