import { describe, expect, it } from "vitest";
import { normalizeSpec } from "../shared/diagram";
import { yamlToSpec } from "../shared/importers";
import { parseMermaidFlowchart } from "../shared/mermaid";
import { specToMermaid, specToYaml } from "../shared/specWriter";
import { specFromScene } from "../shared/specFromScene";
import { d2ToSpec } from "../shared/d2";
import { structurizrToSpec } from "../shared/structurizr";

const spec = normalizeSpec({
  direction: "right",
  title: "Shop",
  zones: [{ id: "net:back", label: "Back end" }, { id: "dmz", label: "DMZ", kind: "dmz" }],
  nodes: [
    { id: "web", label: "Web", zone: "dmz", data: { ip: "10.0.0.5" } },
    { id: "api_1", label: "API\nv2", zone: "net:back" },
    { id: "vm:101", label: "db", shape: "cylinder", zone: "net:back" },
  ],
  edges: [
    { from: "web", to: "api_1", label: "HTTPS" },
    { from: "api_1", to: "vm:101", label: "SQL" },
    { from: "web", to: "vm:101", weight: "secondary" },
  ],
});

const strip = (s: ReturnType<typeof normalizeSpec>) => ({
  nodes: s.nodes.map((n) => [n.id, n.label, n.zone ?? null, n.shape ?? null]),
  edges: (s.edges ?? []).map((e) => [e.from, e.to, e.label ?? null, e.weight ?? null]),
  zones: (s.zones ?? []).map((z) => [z.id, z.label, z.kind ?? null]),
  direction: s.direction,
  title: s.title,
});

describe("specToYaml", () => {
  it("round-trips through yamlToSpec with exact ids", () => {
    const yaml = specToYaml(spec);
    expect(yaml).toContain("web -> api_1: HTTPS");
    expect(yaml).toMatch(/from: api_1\s+to: vm:101/); // ":" in an id: the long form
    const back = normalizeSpec(yamlToSpec(yaml, { exactIds: true }).spec);
    expect(strip(back)).toEqual(strip(spec));
    expect(back.nodes[0].data).toEqual({ ip: "10.0.0.5" });
  });
});

describe("specToMermaid", () => {
  it("writes a flowchart Mermaid can read back", () => {
    const m = specToMermaid(spec);
    expect(m.startsWith("flowchart LR")).toBe(true);
    const back = parseMermaidFlowchart(m);
    expect(back.nodes).toHaveLength(3);
    expect(back.edges).toHaveLength(3);
    expect(back.zones?.map((z) => z.label).sort()).toEqual(["Back end", "DMZ"]);
  });
});

describe("specFromScene", () => {
  const d = "dgm-1";
  const tag = { mydrawDiagram: d };
  const scene = [
    { id: "dmz", type: "rectangle", customData: { ...tag, mydrawZone: true } },
    { id: "dmz.title", type: "text", text: "Edge", customData: { ...tag, mydrawZoneTitle: "dmz" } },
    { id: "net:back", type: "rectangle", customData: { ...tag, mydrawZone: true } },
    { id: "net:back.title", type: "text", text: "Back end", customData: { ...tag, mydrawZoneTitle: "net:back" } },
    { id: "web", type: "rectangle", customData: { ...tag, mydrawZoneId: "net:back" }, boundElements: [{ id: "web.t", type: "text" }] },
    { id: "web.t", type: "text", text: "Web 2", originalText: "Web 2", containerId: "web", customData: tag },
    { id: "api_1", type: "rectangle", customData: { ...tag, mydrawZoneId: "net:back" }, boundElements: [{ id: "api_1.t", type: "text" }] },
    { id: "api_1.t", type: "text", text: "API", containerId: "api_1", customData: { ...tag, mydrawTemplate: "API\n%ip%" } },
    // vm:101 was deleted by hand, so its arrows are gone too
    { id: e(0), type: "arrow", startBinding: { elementId: "web" }, endBinding: { elementId: "api_1" }, customData: tag },
    // a user-drawn shape connected to the diagram, and its arrow
    { id: "cache", type: "ellipse", customData: null, boundElements: [{ id: "cache.t", type: "text" }] },
    { id: "cache.t", type: "text", text: "Cache", containerId: "cache" },
    { id: "a9", type: "arrow", startBinding: { elementId: "api_1" }, endBinding: { elementId: "cache" } },
    // an unrelated shape elsewhere stays out
    { id: "note", type: "rectangle", boundElements: [{ id: "note.t", type: "text" }] },
    { id: "note.t", type: "text", text: "Note", containerId: "note" },
  ];
  function e(i: number) {
    return spec.edges![i].id!;
  }
  it("reads renames, moves between zones, deletions and additions back", () => {
    const s = specFromScene(scene as never, spec, d);
    expect(s.nodes.map((n) => [n.id, n.label, n.zone ?? null])).toEqual([
      ["web", "Web 2", "net:back"],
      ["api_1", "API\n%ip%", "net:back"],
      ["cache", "Cache", null],
    ]);
    expect(s.zones?.map((z) => [z.id, z.label])).toEqual([
      ["net:back", "Back end"],
      ["dmz", "Edge"],
    ]);
    expect(s.edges?.map((x) => [x.from, x.to])).toEqual([
      ["web", "api_1"],
      ["api_1", "cache"],
    ]);
    expect(() => normalizeSpec(s)).not.toThrow();
  });
});

describe("d2ToSpec", () => {
  it("reads nodes, containers, chains, shapes and labels", () => {
    const { spec: s, warnings } = d2ToSpec(`
direction: right
# a comment
users: Users { shape: person }
cloud: AWS {
  lb: Load balancer
  web; api
  db: { shape: cylinder; label: Postgres }
  lb -> web -> api: REST
}
users -> cloud.lb: HTTPS
cloud.api <- cloud.db
x.style.fill: red
`);
    const n = normalizeSpec(s);
    expect(n.direction).toBe("right");
    expect(n.zones?.map((z) => [z.id, z.label])).toEqual([["cloud", "AWS"]]);
    expect(n.nodes.find((x) => x.id === "users")).toMatchObject({ label: "Users", shape: "actor" });
    expect(n.nodes.find((x) => x.id === "cloud.db")).toMatchObject({ label: "Postgres", shape: "cylinder", zone: "cloud" });
    expect(n.edges?.map((x) => [x.from, x.to, x.label ?? null])).toEqual([
      ["cloud.lb", "cloud.web", null],
      ["cloud.web", "cloud.api", "REST"],
      ["users", "cloud.lb", "HTTPS"],
      ["cloud.db", "cloud.api", null],
    ]);
    expect(warnings.length).toBeGreaterThan(0);
    expect(() => d2ToSpec("a { b")).toThrow(/unbalanced/);
  });
});

describe("structurizrToSpec", () => {
  it("reads people, systems with containers, relationships", () => {
    const { spec: s } = structurizrToSpec(`
workspace "Shop" {
  !identifiers flat
  model {
    u = person "Customer" "Buys things"
    shop = softwareSystem "Shop" {
      web = container "Web app" "Shows the shop" "React"
      db = container "Database" "Orders" "PostgreSQL" "Database"
      web -> db "Reads and writes" "SQL"
    }
    mail = softwareSystem "Mail" "Sends email"
    u -> web "Uses"
    shop -> mail "Sends email using"
  }
  views {
    systemContext shop { include * }
  }
}`);
    const n = normalizeSpec(s);
    expect(n.zones?.map((z) => [z.id, z.label])).toEqual([["shop", "Shop"]]);
    expect(n.nodes.map((x) => [x.id, x.label, x.zone ?? null, x.shape ?? null])).toEqual([
      ["u", "Customer", null, "actor"],
      ["web", "Web app", "shop", null],
      ["db", "Database", "shop", "cylinder"],
      ["mail", "Mail", null, null],
    ]);
    expect(n.edges?.map((x) => [x.from, x.to, x.label ?? null])).toEqual([
      ["web", "db", "Reads and writes"],
      ["u", "web", "Uses"],
      ["shop", "mail", "Sends email using"],
    ]);
  });
});
